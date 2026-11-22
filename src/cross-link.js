const horizontal = [{ x: -1, y: 0 }, { x: 1, y: 0 }];
const vertical = [{ x: 0, y: -1 }, { x: 0, y: 1 }];
const bendDirections = [...vertical, ...horizontal];
const labelHeight = 20;

function ports(node, badge, badgeRadius) {
  const { direction } = node;
  // Diagonal branches and the root may offer either axis.
  let normals = bendDirections;
  if (direction?.x && !direction.y) normals = vertical;
  if (direction?.y && !direction.x) normals = horizontal;

  const center = { x: node.x + (badge?.x ?? 0), y: node.y + (badge?.y ?? 0) };
  const halfWidth = badge ? badgeRadius : node.width / 2;
  const halfHeight = badge ? badgeRadius : node.height / 2;
  return normals.map((normal) => ({
    normal,
    x: center.x + normal.x * halfWidth,
    y: center.y + normal.y * halfHeight,
  }));
}

function mix(a, b, t) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function splitCurve([start, first, second, end], t) {
  const left = mix(start, first, t);
  const middle = mix(first, second, t);
  const right = mix(second, end, t);
  const before = mix(left, middle, t);
  const after = mix(middle, right, t);
  return [start, left, before, mix(before, after, t), after, right, end];
}

function pointOnCurve([start, first, second, end], t) {
  const u = 1 - t;
  const a = u ** 3;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t ** 3;
  return {
    x: a * start.x + b * first.x + c * second.x + d * end.x,
    y: a * start.y + b * first.y + c * second.y + d * end.y,
  };
}

function intersects(point, box, halfWidth = 0, halfHeight = 0) {
  return Math.abs(point.x - box.x) < box.width / 2 + halfWidth - 0.001 &&
    Math.abs(point.y - box.y) < box.height / 2 + halfHeight - 0.001;
}

function scoreCurve(curve, boxes, labelWidth) {
  const label = pointOnCurve(curve, 0.5);
  let score = labelWidth
    ? boxes.filter((box) => intersects(label, box, labelWidth / 2 + 4, labelHeight / 2 + 3)).length * 100_000
    : 0;
  let previous = curve[0];
  for (let step = 1; step <= 24; step += 1) {
    const point = pointOnCurve(curve, step / 24);
    score += Math.hypot(point.x - previous.x, point.y - previous.y);
    if (step < 24 && boxes.some((box) => intersects(point, box))) score += 10_000;
    previous = point;
  }
  return score;
}

function control(port, lead, bend, lift) {
  // The bend is perpendicular to the outward normal at each endpoint.
  return {
    x: port.x + port.normal.x * lead + Math.abs(port.normal.y) * bend.x * lift,
    y: port.y + port.normal.y * lead + Math.abs(port.normal.x) * bend.y * lift,
  };
}

export function routeCrossLink(data, labelWidth, badgeRadius) {
  const { source, target, fromGroup, toGroup, boxes } = data;
  const distance = Math.hypot(target.x - source.x, target.y - source.y);
  const lifts = [Math.max(54, distance * 0.22), Math.max(100, distance * 0.45)];
  const midpoint = { x: (source.x + target.x) / 2, y: (source.y + target.y) / 2 };
  let best = null;

  function consider(curve, preference = 0) {
    const score = scoreCurve(curve, boxes, labelWidth) + preference;
    if (!best || score < best.score) best = { curve, score };
  }

  for (const start of ports(source, fromGroup, badgeRadius)) {
    for (const end of ports(target, toGroup, badgeRadius)) {
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const gap = Math.hypot(dx, dy);
      const along = dx * start.normal.x + dy * start.normal.y;
      const facing = along > 0 && start.normal.x === -end.normal.x && start.normal.y === -end.normal.y;
      const straight = facing && Math.abs(gap - along) < 0.001;
      const tight = straight && labelWidth && gap < (start.normal.x ? labelWidth : labelHeight) + 28;
      if (straight && !tight) {
        consider([start, mix(start, end, 1 / 3), mix(start, end, 2 / 3), end]);
      }

      const lead = Math.max(16, Math.min(160, gap * 0.38));
      if (!tight && !straight) {
        consider([start, control(start, lead, horizontal[0], 0), control(end, lead, horizontal[0], 0), end], 2);
      }
      for (const bend of bendDirections) {
        if (tight && (bend.x * start.normal.x || bend.y * start.normal.y)) continue;
        const pointsInward = bend.x * midpoint.x + bend.y * midpoint.y < 0;
        for (const lift of lifts) {
          consider([start, control(start, lead, bend, lift), control(end, lead, bend, lift), end],
            2 + (pointsInward ? 3 : 0));
        }
      }
    }
  }

  const { curve } = best;
  const label = pointOnCurve(curve, 0.5);
  let arrowPosition = 0.6;
  while (labelWidth && arrowPosition < 0.88 &&
    intersects(pointOnCurve(curve, arrowPosition), { ...label, width: labelWidth, height: labelHeight }, 9, 5)) {
    arrowPosition += 0.04;
  }
  const [start, left, before, arrow, after, right, end] = splitCurve(curve, arrowPosition);
  const point = ({ x, y }) => `${x} ${y}`;
  return {
    path: `M ${point(start)} C ${point(left)} ${point(before)} ${point(arrow)} C ${point(after)} ${point(right)} ${point(end)}`,
    label,
    start,
    end,
  };
}
