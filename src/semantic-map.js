import { buildMap, NODE_HEIGHT, NODE_WIDTH } from './map.js';

const badgeSize = 30;
export const GROUP_RADIUS = badgeSize / 2;

function groupOffset(direction, width, height) {
  const axis = Math.abs(direction.x) >= Math.abs(direction.y) ? 'x' : 'y';
  const distance = (axis === 'x' ? width : height) / 2 + GROUP_RADIUS + 8;
  return { x: 0, y: 0, [axis]: Math.sign(direction[axis]) * distance };
}

export function createSemanticMap(definition) {
  const { nodes, edges } = buildMap(definition);
  const numbers = new Map(nodes.map(({ id, data }) => [id, data.number]));
  const topics = new Map();

  function index(node, ancestors) {
    const descendants = (node.children ?? []).reduce(
      (total, child) => total + 1 + index(child, [...ancestors, node.id]), 0,
    );
    topics.set(node.id, { text: node.text, ancestors, descendants, number: numbers.get(node.id) });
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

export function projectMap(model, levels, extraLinks) {
  const expanded = new Set([model.root.id, ...levels.map(({ id }) => id)]);
  const visible = new Set();

  function prune(node) {
    visible.add(node.id);
    const children = expanded.has(node.id) ? (node.children ?? []).map(prune) : [];
    return { ...node, children };
  }
  const root = prune(model.root);
  const internalLinks = new Map();
  const endpoints = (id) => visible.has(id)
    ? id
    : model.topics.get(id).ancestors.findLast((ancestor) => visible.has(ancestor));

  const projected = [...model.links, ...extraLinks].flatMap(({ from, to, label }, index) => {
    const source = endpoints(from);
    const target = endpoints(to);
    if (source === target) {
      internalLinks.set(source, (internalLinks.get(source) ?? 0) + 1);
      return [];
    }
    return [{ from: source, to: target, label, id: `semantic:${index}`, actualFrom: from, actualTo: to }];
  });

  const graph = buildMap({ root, links: projected });
  const hierarchyByTarget = new Map(
    graph.edges.filter((edge) => edge.type === 'hierarchy').map((edge) => [edge.target, edge]),
  );
  const visibleNodes = new Map();
  graph.nodes = graph.nodes.map((node) => {
    const topic = model.topics.get(node.id);
    const hiddenCount = expanded.has(node.id) ? 0 : topic.descendants;
    const incoming = hierarchyByTarget.get(node.id);
    const depth = topic.ancestors.length;
    const scale = Math.max(0.62, 0.82 ** Math.max(0, depth - 1));
    const width = Math.round(NODE_WIDTH * scale);
    const height = Math.round(NODE_HEIGHT * scale);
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
        depth,
        internalCount: internalLinks.get(node.id) ?? 0,
      },
    };
    visibleNodes.set(node.id, sizedNode);
    return sizedNode;
  });
  let index = 0;
  graph.edges = graph.edges.map((edge) => {
    const source = visibleNodes.get(edge.source);
    const target = visibleNodes.get(edge.target);
    const geometry = {
      ...edge.data,
      source: { ...source.position, width: source.width, height: source.height },
      target: { ...target.position, width: target.width, height: target.height },
    };
    if (edge.type !== 'crossLink') return { ...edge, data: geometry };
    const link = projected[index++];
    return {
      ...edge,
      id: link.id,
      data: {
        ...geometry,
        actualFrom: link.actualFrom,
        actualTo: link.actualTo,
        fromGroup: link.from !== link.actualFrom ? source.data.offset : null,
        toGroup: link.to !== link.actualTo ? target.data.offset : null,
      },
    };
  });
  return graph;
}

export function zoomTarget(nodes, previous, viewport) {
  const ratio = viewport.zoom / previous.zoom;
  // A zoom transforms around a fixed point in screen coordinates.
  const x = (viewport.x - ratio * previous.x) / (1 - ratio);
  const y = (viewport.y - ratio * previous.y) / (1 - ratio);
  let closest = null;
  let distance = Infinity;
  for (const node of nodes) {
    if (!node.data.hiddenCount) continue;
    const dx = Math.abs(node.position.x * viewport.zoom + viewport.x - x);
    const dy = Math.abs(node.position.y * viewport.zoom + viewport.y - y);
    const offset = node.data.offset;
    const badgeDistance = Math.hypot(
      (node.position.x + offset.x) * viewport.zoom + viewport.x - x,
      (node.position.y + offset.y) * viewport.zoom + viewport.y - y,
    );
    if (badgeDistance > GROUP_RADIUS * viewport.zoom + 24 &&
      (dx > node.width / 2 * viewport.zoom + 28 || dy > node.height / 2 * viewport.zoom + 28)) continue;
    const radius = Math.min(Math.hypot(dx, dy), badgeDistance);
    if (radius < distance) {
      closest = node;
      distance = radius;
    }
  }
  return closest;
}
