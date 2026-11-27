import { acrossBranch, buildMap, crossLinkEdge, NODE_HEIGHT, NODE_WIDTH } from './map.js';
import { relationshipType } from './relationships.js';

const badgeSize = 30;
const childSizeRatio = 0.90;
export const GROUP_RADIUS = badgeSize / 2;

function groupOffset(direction, width, height) {
  const axis = Math.abs(direction.x) >= Math.abs(direction.y) ? 'x' : 'y';
  const distance = (axis === 'x' ? width : height) / 2 + GROUP_RADIUS + 8;
  return { x: 0, y: 0, [axis]: Math.sign(direction[axis]) * distance };
}

export function createSemanticMap(definition) {
  const { nodes, edges } = buildMap(definition);
  const numbers = new Map(nodes.map(({ id, data }) => [id, data.number]));
  const overview = buildMap({ root: withDirectChildren(definition.root) });
  const directions = new Map(overview.edges.map(({ target, data }) => {
    const { x, y } = data.target;
    const radius = Math.hypot(x, y);
    return [target, data.direction ?? { x: x / radius, y: y / radius }];
  }));
  const topics = new Map();

  function index(node, ancestors) {
    const descendants = (node.children ?? []).reduce(
      (total, child) => total + 1 + index(child, [...ancestors, node.id]), 0,
    );
    topics.set(node.id, {
      node,
      ancestors,
      descendants,
      direction: directions.get(ancestors[1] ?? node.id),
      number: numbers.get(node.id),
    });
    return descendants;
  }
  index(definition.root, []);
  return {
    root: definition.root,
    topics,
    links: edges.filter((edge) => edge.type === 'crossLink').map((edge) => ({
      from: edge.source, to: edge.target, label: edge.label, relationship: edge.data.relationship,
    })),
  };
}

function withDirectChildren(node) {
  return { ...node, children: (node.children ?? []).map((child) => ({ ...child, children: [] })) };
}

const arrowDirections = new Map([
  ['ArrowRight', { x: 1, y: 0 }],
  ['ArrowDown', { x: 0, y: 1 }],
  ['ArrowLeft', { x: -1, y: 0 }],
  ['ArrowUp', { x: 0, y: -1 }],
]);
const arrowKeys = [...arrowDirections.keys()];

function arrowKey({ x, y }) {
  const quarterTurns = Math.round(Math.atan2(y, x) / (Math.PI / 2));
  return arrowKeys[(quarterTurns + arrowKeys.length) % arrowKeys.length];
}

function opposite({ x, y }) {
  return { x: -x, y: -y };
}

export function branchNavigation(model, focusId) {
  const { node, ancestors, direction } = model.topics.get(focusId);
  const children = node.children ?? [];
  const byKey = new Map();
  const arrows = [];

  const parentId = ancestors.at(-1);
  if (parentId === undefined) {
    const alignmentByKey = new Map();
    for (const child of children) {
      const bearing = model.topics.get(child.id).direction;
      const key = arrowKey(bearing);
      const alignment = Math.max(Math.abs(bearing.x), Math.abs(bearing.y));
      if (alignment <= (alignmentByKey.get(key) ?? 0)) continue;
      alignmentByKey.set(key, alignment);
      byKey.set(key, child.id);
    }
    return { focusId, children, arrows, byKey, parentId };
  }

  const siblings = model.topics.get(parentId).node.children;
  const index = siblings.findIndex(({ id }) => id === focusId);
  const across = acrossBranch(direction);
  const forward = arrowKey(direction);
  const forwardIndex = arrowKeys.indexOf(forward);
  const acrossTurn = direction.x * across.y - direction.y * across.x > 0 ? 1 : -1;
  // Rotate the chosen forward key so a diagonal never assigns one key to two arrows.
  const keyAt = (turn) => arrowKeys[(forwardIndex + turn + arrowKeys.length) % arrowKeys.length];
  const backward = keyAt(2);
  const previous = keyAt(-acrossTurn);
  const next = keyAt(acrossTurn);
  function addArrow(id, bearing, key) {
    if (id === undefined) return;
    byKey.set(key, id);
    arrows.push({ id, direction: bearing, key });
  }
  addArrow(parentId, opposite(direction), backward);
  addArrow(siblings[index - 1]?.id, opposite(across), previous);
  addArrow(siblings[index + 1]?.id, across, next);
  return { focusId, children, arrows, byKey, parentId, forward, backward, previous, next };
}

export function branchKeyAction(navigation, selectedId, key) {
  const { focusId, children, byKey, parentId, forward, backward, previous, next } = navigation;
  const target = byKey.get(key);
  if (parentId === undefined) {
    const reverseKey = arrowKeys[(arrowKeys.indexOf(key) + 2) % arrowKeys.length];
    if (selectedId !== focusId && arrowKeys.includes(key) && byKey.get(reverseKey) === selectedId) {
      return { id: focusId, open: false };
    }
    if (target !== undefined) return { id: target, open: target === selectedId };
    return null;
  }

  if (selectedId === focusId) {
    if (key === forward && children.length) return { id: children[0].id, open: false };
    return target === undefined ? null : { id: target, open: true };
  }

  if (key === forward) return { id: selectedId, open: true };
  if (key === backward) return { id: focusId, open: false };
  if (key !== previous && key !== next) return null;
  const index = children.findIndex(({ id }) => id === selectedId);
  const child = children[index + (key === previous ? -1 : 1)];
  return child ? { id: child.id, open: false } : null;
}

export function incidentCrossLinks(edges, topicId) {
  return edges.flatMap((edge) => {
    if (edge.type !== 'crossLink' || (edge.source !== topicId && edge.target !== topicId)) return [];
    const outgoing = edge.source === topicId;
    const { source, target, fromGroup, toGroup, actualFrom, actualTo } = edge.data;
    const sourceToTarget = {
      x: target.x + (toGroup?.x ?? 0) - source.x - (fromGroup?.x ?? 0),
      y: target.y + (toGroup?.y ?? 0) - source.y - (fromGroup?.y ?? 0),
    };
    return [{
      edge,
      destinationId: outgoing ? actualTo : actualFrom,
      bearing: outgoing ? sourceToTarget : opposite(sourceToTarget),
    }];
  });
}

export function linkKeyAction(links, selected, key, shift) {
  const direction = arrowDirections.get(key);
  if (shift) {
    if (selected && key === 'Enter') return { type: 'open', id: selected.destinationId };
    if (!direction || !links.length) return null;
    let closest = links[0];
    let bestAlignment = -Infinity;
    let bestDistance = Infinity;
    for (const link of links) {
      const { x, y } = link.bearing;
      const distance = Math.hypot(x, y);
      const alignment = distance ? (direction.x * x + direction.y * y) / distance : -Infinity;
      if (alignment > bestAlignment || (alignment === bestAlignment && distance < bestDistance)) {
        closest = link;
        bestAlignment = alignment;
        bestDistance = distance;
      }
    }
    return { type: 'select', link: closest };
  }
  if (!selected) return null;
  if (key === 'Escape') return { type: 'exit' };
  if (key === 'Enter') return { type: 'edit', edge: selected.edge };
  if (!direction) return null;

  const index = links.indexOf(selected);
  const step = key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 1;
  const link = links[(index + step + links.length) % links.length];
  return { type: 'select', link };
}

function placeExternalEndpoints(nodes, model, focus, visibleNodes) {
  const parentId = focus.ancestors.at(-1);
  const siblings = model.topics.get(parentId).node.children;
  const siblingPositions = new Map(siblings.map(({ id }, index) => [id, index]));
  const focusIndex = siblingPositions.get(focus.node.id);
  const across = acrossBranch(focus.direction);
  const directions = {
    previous: opposite(across),
    next: across,
    parent: opposite(focus.direction),
  };
  const bounds = { left: 0, right: 0, top: 0, bottom: 0 };
  for (const { position, width, height, data } of visibleNodes.values()) {
    const halfWidth = Math.max(width / 2, data.offset ? Math.abs(data.offset.x) + GROUP_RADIUS : 0);
    const halfHeight = Math.max(height / 2, data.offset ? Math.abs(data.offset.y) + GROUP_RADIUS : 0);
    bounds.left = Math.min(bounds.left, position.x - halfWidth);
    bounds.right = Math.max(bounds.right, position.x + halfWidth);
    bounds.top = Math.min(bounds.top, position.y - halfHeight);
    bounds.bottom = Math.max(bounds.bottom, position.y + halfHeight);
  }
  const placed = [];
  const width = 224;
  const height = 52;
  const gap = 96;
  for (const node of nodes) {
    const remote = model.topics.get(node.data.topicId);
    const siblingId = remote.ancestors[focus.ancestors.length] ?? remote.node.id;
    const siblingIndex = siblingPositions.get(siblingId);
    let side = 'parent';
    if (siblingIndex !== undefined) side = siblingIndex < focusIndex ? 'previous' : 'next';

    const direction = directions[side];
    const horizontal = Math.abs(direction.x) >= Math.abs(direction.y);
    const local = visibleNodes.get(node.localId);
    const above = direction.y ? direction.y < 0 : local.position.y <= (bounds.top + bounds.bottom) / 2;
    const verticalSide = above ? -1 : 1;
    const position = {
      x: horizontal
        ? (direction.x < 0 ? bounds.left - width / 2 - 32 : bounds.right + width / 2 + 32)
        : local.position.x + (local.data.offset?.x ?? 0) + (Math.sign(focus.direction.x) || 1) * 48,
      y: (above ? bounds.top : bounds.bottom) + verticalSide * (gap + height / 2),
    };
    while (placed.some(({ position: other }) =>
      Math.abs(position.x - other.x) < width + 12 && Math.abs(position.y - other.y) < height + 12,
    )) {
      position.y += verticalSide * (height + 16);
    }
    placed.push({ id: node.id, type: 'external', data: node.data, position, width, height });
  }
  return placed;
}

export function projectMap(model, focusId, extraLinks, relationshipEdits = new Map()) {
  const focus = model.topics.get(focusId);
  const root = withDirectChildren(focus.node);
  const visible = new Set([root.id, ...root.children.map(({ id }) => id)]);
  const internalLinks = new Map();
  const external = new Map();
  let nextExternalId = 0;
  function externalEndpoint(topicId, localId) {
    if (!external.has(topicId)) {
      let id;
      do id = `external:${nextExternalId++}`;
      while (model.topics.has(id));
      external.set(topicId, { id, data: { topicId }, localId });
    }
    return external.get(topicId).id;
  }
  const endpoint = (id) => visible.has(id)
    ? id
    : model.topics.get(id).ancestors.findLast((ancestor) => visible.has(ancestor));

  const projected = [...model.links, ...extraLinks].flatMap(({ from, to, label, relationship }, index) => {
    const relationshipKey = JSON.stringify([index, from, to]);
    const edit = relationshipEdits.get(relationshipKey);
    if (edit === null || !model.topics.has(from) || !model.topics.has(to)) return [];
    const source = endpoint(from);
    const target = endpoint(to);
    if (source === target) {
      if (source !== undefined) internalLinks.set(source, (internalLinks.get(source) ?? 0) + 1);
      return [];
    }
    const type = relationshipType(edit) ?? relationshipType(relationship);
    return [{
      from: source ?? externalEndpoint(from, target),
      to: target ?? externalEndpoint(to, source),
      label: type?.key ?? label,
      relationshipKey,
      relationship: type,
      id: `semantic:${index}`,
      actualFrom: from,
      actualTo: to,
    }];
  });

  const graph = buildMap({ root }, focus.direction);
  const hierarchyByTarget = new Map(graph.edges.map((edge) => [edge.target, edge]));
  const visibleNodes = new Map();
  graph.nodes = graph.nodes.map((node) => {
    const topic = model.topics.get(node.id);
    const hiddenCount = node.id === focusId ? 0 : topic.descendants;
    const incoming = hierarchyByTarget.get(node.id);
    const depth = topic.ancestors.length - focus.ancestors.length;
    const scale = childSizeRatio ** depth;
    const width = NODE_WIDTH * scale;
    const height = NODE_HEIGHT * scale;
    const offset = hiddenCount ? groupOffset(incoming?.data.direction ?? node.position, width, height) : null;
    const sizedNode = {
      ...node,
      width,
      height,
      data: {
        ...node.data,
        number: topic.number,
        hiddenCount,
        offset,
        scale,
        internalCount: internalLinks.get(node.id) ?? 0,
      },
    };
    visibleNodes.set(node.id, sizedNode);
    return sizedNode;
  });
  if (external.size) graph.nodes.push(...placeExternalEndpoints([...external.values()], model, focus, visibleNodes));
  const boxesById = new Map(graph.nodes.map((node) => [
    node.id,
    {
      ...node.position,
      width: node.width,
      height: node.height,
      direction: node.type === 'topic' ? (hierarchyByTarget.get(node.id)?.data.direction ?? focus.direction) : undefined,
    },
  ]));
  const boxes = [...boxesById.values()];
  graph.edges = graph.edges.map((edge) => {
    const data = {
      ...edge.data,
      source: boxesById.get(edge.source),
      target: boxesById.get(edge.target),
    };
    return { ...edge, data };
  });
  graph.edges.push(...projected.map((link) => ({
    ...crossLinkEdge(link),
    data: {
      source: boxesById.get(link.from),
      target: boxesById.get(link.to),
      boxes,
      actualFrom: link.actualFrom,
      actualTo: link.actualTo,
      relationshipKey: link.relationshipKey,
      relationship: link.relationship,
      fromGroup: link.from !== link.actualFrom ? visibleNodes.get(link.from)?.data.offset : null,
      toGroup: link.to !== link.actualTo ? visibleNodes.get(link.to)?.data.offset : null,
    },
  })));
  return graph;
}
