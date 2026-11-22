import { acrossBranch, buildMap, crossLinkEdge, NODE_HEIGHT, NODE_WIDTH } from './map.js';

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
      from: edge.source, to: edge.target, label: edge.label,
    })),
  };
}

function withDirectChildren(node) {
  return { ...node, children: (node.children ?? []).map((child) => ({ ...child, children: [] })) };
}

const arrowKeys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'];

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

function placeExternalEndpoints(nodes, direction) {
  const horizontal = Math.abs(direction.x) >= Math.abs(direction.y);
  const side = -Math.sign(horizontal ? direction.x : direction.y);
  const width = 224;
  const height = 44;
  return nodes.map((node, index) => {
    let position;
    if (horizontal) {
      const level = Math.floor(index / 2);
      position = { x: side * 340, y: (index % 2 ? -1 : 1) * (92 + level * 60) };
    } else {
      const row = Math.floor(index / 3);
      const rowSize = Math.min(3, nodes.length - row * 3);
      position = { x: (index % 3 - (rowSize - 1) / 2) * 240, y: side * (176 + row * 60) };
    }
    return { ...node, position, width, height };
  });
}

export function projectMap(model, focusId, extraLinks) {
  const focus = model.topics.get(focusId);
  const root = withDirectChildren(focus.node);
  const visible = new Set([root.id, ...root.children.map(({ id }) => id)]);
  const internalLinks = new Map();
  const external = new Map();
  let nextExternalId = 0;
  function externalEndpoint(topicId) {
    if (!external.has(topicId)) {
      let id;
      do id = `external:${nextExternalId++}`;
      while (model.topics.has(id));
      external.set(topicId, { id, type: 'external', data: { topicId } });
    }
    return external.get(topicId).id;
  }
  const endpoint = (id) => visible.has(id)
    ? id
    : model.topics.get(id).ancestors.findLast((ancestor) => visible.has(ancestor));

  const projected = [...model.links, ...extraLinks].flatMap(({ from, to, label }, index) => {
    const source = endpoint(from);
    const target = endpoint(to);
    if (source === target) {
      if (source !== undefined) internalLinks.set(source, (internalLinks.get(source) ?? 0) + 1);
      return [];
    }
    return [{
      from: source ?? externalEndpoint(from),
      to: target ?? externalEndpoint(to),
      label,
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
  if (external.size) graph.nodes.push(...placeExternalEndpoints([...external.values()], focus.direction));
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
      fromGroup: link.from !== link.actualFrom ? visibleNodes.get(link.from)?.data.offset : null,
      toGroup: link.to !== link.actualTo ? visibleNodes.get(link.to)?.data.offset : null,
    },
  })));
  return graph;
}
