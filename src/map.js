import { hierarchy, tree } from 'd3-hierarchy';

export const NODE_WIDTH = 188;
export const NODE_HEIGHT = 64;

const fullTurn = 2 * Math.PI;
const nodeSpacing = Math.hypot(NODE_WIDTH, NODE_HEIGHT) + 32;

function getRingRadii(root) {
  const anglesByDepth = Array.from({ length: Math.min(root.height, 2) + 1 }, () => []);
  root.each(({ depth, x }) => {
    anglesByDepth[depth]?.push(x);
  });

  const radii = [0];
  for (const angles of anglesByDepth.slice(1)) {
    let radius = radii.at(-1) + nodeSpacing;
    if (angles.length > 1) {
      angles.sort((a, b) => a - b);
      // The nearest neighbors on a ring must fit two node halves and a gap.
      let previousAngle = angles.at(-1) - fullTurn;
      for (const angle of angles) {
        const chord = 2 * Math.sin((angle - previousAngle) / 2);
        radius = Math.max(radius, nodeSpacing / chord);
        previousAngle = angle;
      }
    }
    radii.push(radius);
  }
  return radii;
}

function intersectsNode(start, end, node) {
  const halfWidth = NODE_WIDTH / 2 + 10;
  const halfHeight = NODE_HEIGHT / 2 + 10;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  // Project the segment and the padded rectangle onto the separating axes.
  return Math.min(start.x, end.x) < node.x + halfWidth &&
    Math.max(start.x, end.x) > node.x - halfWidth &&
    Math.min(start.y, end.y) < node.y + halfHeight &&
    Math.max(start.y, end.y) > node.y - halfHeight &&
    Math.abs(dx * (node.y - start.y) - dy * (node.x - start.x)) <
      Math.abs(dx) * halfHeight + Math.abs(dy) * halfWidth;
}

function placeFans(root, radii) {
  const positions = new Map();
  root.each((node) => {
    if (node.depth > 2) return;
    const angle = node.x + Math.PI / 2;
    positions.set(node, { x: radii[node.depth] * Math.cos(angle), y: radii[node.depth] * Math.sin(angle) });
  });

  root.each((node) => {
    if (node.depth < 2 || !node.children) return;
    const origin = positions.get(node);
    const radius = Math.hypot(origin.x, origin.y);
    const outward = { x: origin.x / radius, y: origin.y / radius };
    const across = { x: -outward.y, y: outward.x };
    const spacing = Math.min(
      (NODE_WIDTH + 24) / Math.abs(across.x),
      (NODE_HEIGHT + 24) / Math.abs(across.y),
    );
    const halfSpan = (node.children.length - 1) * spacing / 2;
    const fanDepth = Math.max(nodeSpacing, halfSpan / Math.tan(Math.PI / 6));
    let shift = (fanDepth - nodeSpacing) / 2;
    const neighbors = [...positions.entries()]
      .filter(([other]) => other !== node)
      .map(([, position]) => position);
    let parent;
    let children;
    do {
      parent = { x: origin.x + shift * outward.x, y: origin.y + shift * outward.y };
      children = node.children.map((_, index) => {
        const offset = index * spacing - halfSpan;
        return {
          x: parent.x + fanDepth * outward.x + offset * across.x,
          y: parent.y + fanDepth * outward.y + offset * across.y,
        };
      });
      shift += 24;
    } while (neighbors.some((neighbor) =>
      (Math.abs(parent.x - neighbor.x) < NODE_WIDTH + 20 &&
        Math.abs(parent.y - neighbor.y) < NODE_HEIGHT + 20) ||
      children.some((child) =>
        (Math.abs(child.x - neighbor.x) < NODE_WIDTH + 20 &&
          Math.abs(child.y - neighbor.y) < NODE_HEIGHT + 20) ||
        intersectsNode(parent, child, neighbor),
      ),
    ));

    positions.set(node, parent);
    node.children.forEach((child, index) => positions.set(child, children[index]));
  });
  return positions;
}

const diagonal = Math.SQRT1_2;
const branchDirections = [
  { x: 0, y: -1 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 1, y: 0 },
  { x: -diagonal, y: -diagonal },
  { x: -diagonal, y: diagonal },
  { x: diagonal, y: diagonal },
  { x: diagonal, y: -diagonal },
];
const branchGap = 24;
const baseRun = 160;

export function acrossBranch({ x, y }) {
  return { x: Math.abs(y), y: x * y > 0 ? -Math.abs(x) : Math.abs(x) };
}

function measureFan(node, acrossSize, alongSize, compact = false) {
  const children = (node.children ?? []).map((child) => measureFan(child, acrossSize, alongSize));
  const halfSize = acrossSize / 2;
  if (children.length < 2) {
    return {
      node, children, offsets: [0], distance: alongSize + baseRun,
      min: children[0]?.min ?? -halfSize,
      max: children[0]?.max ?? halfSize,
    };
  }

  const middle = (children.length - 1) / 2;
  const gaps = children.slice(1).map((child, index) =>
    children[index].max - child.min + branchGap,
  );
  function requiredRun(step) {
    return Math.max(...gaps.map((gap, index) => {
      const angle = (index - middle) * step;
      return gap / (Math.tan(angle + step) - Math.tan(angle));
    }));
  }

  let low = 0;
  let step = Math.PI / 6 / middle;
  const run = Math.max(baseRun, requiredRun(step));
  const distance = compact ? (alongSize + run) / 2 : alongSize + run;
  const offsetRun = compact ? distance : run;
  if (compact) step *= 2;
  // Find the narrowest evenly spaced fan that fits the children's subtrees.
  for (let iteration = 0; iteration < 32; iteration += 1) {
    const candidate = (low + step) / 2;
    if (requiredRun(candidate) > offsetRun) low = candidate;
    else step = candidate;
  }
  const offsets = children.map((_, index) => offsetRun * Math.tan((index - middle) * step));
  return {
    node, children, offsets, distance,
    min: Math.min(-halfSize, offsets[0] + children[0].min),
    max: Math.max(halfSize, offsets.at(-1) + children.at(-1).max),
  };
}

function placeDirectionalBranches(root, focusDirection) {
  const positions = new Map(focusDirection ? [] : [[root, { x: 0, y: 0 }]]);
  const directions = new Map();
  const branches = focusDirection ? [root] : (root.children ?? []);
  branches.forEach((branch, index) => {
    const direction = focusDirection ?? branchDirections[index];
    const acrossAxis = acrossBranch(direction);
    const alongSize = Math.abs(direction.x) * NODE_WIDTH + Math.abs(direction.y) * NODE_HEIGHT;
    const acrossSize = Math.abs(direction.y) * NODE_WIDTH + Math.abs(direction.x) * NODE_HEIGHT;
    const entries = [];
    function collect(fan, along, across) {
      entries.push({
        node: fan.node,
        x: along * direction.x + across * acrossAxis.x,
        y: along * direction.y + across * acrossAxis.y,
      });
      fan.children.forEach((child, childIndex) =>
        collect(child, along + fan.distance, across + fan.offsets[childIndex]),
      );
    }
    const compact = focusDirection?.x === 0;
    collect(measureFan(branch, acrossSize, alongSize, compact), focusDirection ? 0 : alongSize + baseRun, 0);

    // Move the whole branch along its axis until its boxes clear earlier branches.
    let shift = 0;
    for (const entry of entries) {
      for (const other of positions.values()) {
        const dx = other.x - entry.x;
        const dy = other.y - entry.y;
        const across = dx * acrossAxis.x + dy * acrossAxis.y;
        if (Math.abs(across) >= acrossSize + branchGap) continue;
        const along = dx * direction.x + dy * direction.y;
        if (along + alongSize + branchGap > 0) {
          shift = Math.max(shift, along + alongSize + branchGap);
        }
      }
    }
    for (const { node, x, y } of entries) {
      positions.set(node, { x: x + shift * direction.x, y: y + shift * direction.y });
      directions.set(node, direction);
    }
  });
  return { positions, directions };
}

export function crossLinkEdge({ id, from, to, label }) {
  return {
    id,
    source: from,
    target: to,
    type: 'crossLink',
    markerEnd: { type: 'arrowclosed', color: '#000', width: 18, height: 18 },
    label,
  };
}

export function buildMap(definition, focusDirection) {
  if (!definition?.root || !Array.isArray(definition.links ?? [])) {
    throw new Error('В map.json нужен корневой узел и массив дополнительных связей.');
  }

  const ids = new Set();
  const root = hierarchy(definition.root, (node) => {
    if (typeof node?.id !== 'string' || !node.id.trim() || typeof node.text !== 'string') {
      throw new Error('У каждого узла должны быть строковые поля id и text.');
    }
    if (ids.has(node.id)) {
      throw new Error(`Повторяется идентификатор узла «${node.id}».`);
    }
    if (node.children !== undefined && !Array.isArray(node.children)) {
      throw new Error(`Поле children узла «${node.id}» должно быть массивом.`);
    }
    ids.add(node.id);
    return node.children;
  });

  let layout;
  if (focusDirection || (root.children?.length ?? 0) <= branchDirections.length) {
    layout = placeDirectionalBranches(root, focusDirection);
  } else {
    tree()
      .size([fullTurn, 1])
      .separation((a, b) => (a.parent === b.parent ? 1 : 2) / a.depth)(root);
    layout = { positions: placeFans(root, getRingRadii(root)), directions: new Map() };
  }

  const countsByDepth = Array(root.height + 1).fill(0);
  const nodes = root.descendants().map((node) => {
    const { data, depth } = node;
    const index = ++countsByDepth[depth];
    return {
      id: data.id,
      type: 'topic',
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      position: layout.positions.get(node),
      data: { text: data.text, number: `${depth}.${index}` },
    };
  });

  const hierarchyEdges = root.links().map(({ source, target }) => ({
    id: `hierarchy:${target.data.id}`,
    source: source.data.id,
    target: target.data.id,
    type: 'hierarchy',
    data: {
      source: layout.positions.get(source),
      target: layout.positions.get(target),
      direction: layout.directions.get(target),
      fromRoot: source === root && !focusDirection,
    },
  }));

  const positions = new Map(nodes.map(({ id, position }) => [id, position]));
  const extraEdges = (definition.links ?? []).map((link, index) => {
    const from = link?.from ?? link?.source;
    const to = link?.to ?? link?.target;
    if (!ids.has(from) || !ids.has(to) || from === to) {
      throw new Error(`Связь №${index + 1} должна указывать на два разных существующих узла.`);
    }
    if (link.label !== undefined && typeof link.label !== 'string') {
      throw new Error(`Подпись связи №${index + 1} должна быть строкой.`);
    }
    return {
      ...crossLinkEdge({ id: `extra:${index}`, from, to, label: link.label }),
      data: { source: positions.get(from), target: positions.get(to), relationship: link.relationship },
    };
  });

  return { nodes, edges: [...hierarchyEdges, ...extraEdges] };
}
