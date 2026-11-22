import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BaseEdge, Handle, Panel, Position, ReactFlow, useViewport } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import definition from '../map.json';
import { createSemanticMap, GROUP_RADIUS, projectMap, zoomTarget } from './semantic-map.js';
import './styles.css';

function Topic({ data }) {
  return (
    <div className="topic" style={{ '--topic-scale': data.scale }}>
      <Handle className="topic-handle" type="target" position={Position.Left} />
      <span className="topic-number">{data.number}</span>
      {data.choose ? (
        <button type="button" className="topic-select nodrag nopan" disabled={data.sourceSelected}
          aria-label={`Выбрать «${data.text}»`} onClick={data.choose}>
          {data.text}
        </button>
      ) : (
        <textarea
          className="topic-text nodrag nopan"
          aria-label={`Тема «${data.text}»`}
          rows={1}
          value={data.text}
          onChange={(event) => data.rename(event.target.value)}
        />
      )}
      {data.hiddenCount > 0 && (
        <button type="button" className="topic-count nodrag nopan"
          aria-label={`Раскрыть «${data.text}» · скрыто узлов: ${data.hiddenCount}`}
          style={{
            left: `calc(50% + ${data.offset.x}px)`,
            top: `calc(50% + ${data.offset.y}px)`,
            width: 2 * GROUP_RADIUS,
            height: 2 * GROUP_RADIUS,
          }}
          onClick={data.expand}>
          {data.hiddenCount}
        </button>
      )}
      {data.internalCount > 0 && (
        <span className="topic-internal" aria-label={`Внутренних связей: ${data.internalCount}`}>
          ↔{data.internalCount}
        </span>
      )}
      <Handle className="topic-handle" type="source" position={Position.Right} />
    </div>
  );
}

function facingPort(origin, other) {
  const dx = other.x - origin.x;
  const dy = other.y - origin.y;
  const horizontal = Math.abs(dy) < (origin.height + other.height) / 2 ||
    (Math.abs(dx) >= (origin.width + other.width) / 2 && Math.abs(dx) >= Math.abs(dy));
  return horizontal
    ? { x: origin.x + Math.sign(dx) * origin.width / 2, y: origin.y }
    : { x: origin.x, y: origin.y + Math.sign(dy) * origin.height / 2 };
}

function HierarchyEdge({ id, data }) {
  const { source, target, direction } = data;
  const diagonal = direction?.x && direction?.y;
  const start = direction && (!diagonal || data.fromRoot)
    ? { x: source.x + Math.sign(direction.x) * source.width / 2, y: source.y + Math.sign(direction.y) * source.height / 2 }
    : facingPort(source, target);
  const end = direction && !diagonal
    ? { x: target.x - direction.x * target.width / 2, y: target.y - direction.y * target.height / 2 }
    : facingPort(target, source);
  return <BaseEdge id={id} path={`M ${start.x} ${start.y} L ${end.x} ${end.y}`} />;
}

function splitCubic(start, first, second, end, t) {
  const mix = (a, b) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const left = mix(start, first);
  const middle = mix(first, second);
  const right = mix(second, end);
  const before = mix(left, middle);
  const after = mix(middle, right);
  const split = mix(before, after);
  const point = ({ x, y }) => `${x} ${y}`;
  return `M ${point(start)} C ${point(left)} ${point(before)} ${point(split)} C ${point(after)} ${point(right)} ${point(end)}`;
}

function CrossLink({ id, data, label, markerEnd, source, target }) {
  const sourceX = data.source.x + (data.fromGroup?.x ?? 0);
  const sourceY = data.source.y + (data.fromGroup?.y ?? 0);
  const targetX = data.target.x + (data.toGroup?.x ?? 0);
  const targetY = data.target.y + (data.toGroup?.y ?? 0);
  const sourceAngle = Math.atan2(sourceY, sourceX);
  const targetAngle = Math.atan2(targetY, targetX);
  const angleDifference = targetAngle - sourceAngle;
  const turn = Math.atan2(Math.sin(angleDifference), Math.cos(angleDifference));
  const side = Math.sin(sourceAngle + turn / 2) > 0 ? 1 : -1;
  const sourcePortY = sourceY + side * (data.fromGroup ? GROUP_RADIUS : data.source.height / 2);
  const targetPortY = targetY + side * (data.toGroup ? GROUP_RADIUS : data.target.height / 2);

  const horizontalSpan = Math.abs(targetX - sourceX);
  const rise = side * Math.max(80, horizontalSpan * 0.6);
  const bend = Math.max(0, 120 - horizontalSpan);
  const inward = (targetX - sourceX) * 0.2;
  // The label sits at t = 0.5, so place the arrow just after it.
  const arrowPosition = 0.58;
  const path = splitCubic(
    { x: sourceX, y: sourcePortY },
    { x: sourceX + bend + inward, y: sourcePortY + rise },
    { x: targetX + bend - inward, y: targetPortY + rise },
    { x: targetX, y: targetPortY },
    arrowPosition,
  );

  // At t = 0.5 the cubic endpoints have weight 1/8 and the control points 3/8.
  const labelX = (sourceX + targetX) / 2 + 0.75 * bend;
  const labelY = (sourcePortY + targetPortY) / 2 + 0.75 * rise;

  return (
    <g data-link-from={data.actualFrom} data-link-to={data.actualTo}
      data-visible-from={source} data-visible-to={target}>
      <BaseEdge
        id={id}
        path={path}
        markerMid={markerEnd}
        strokeDasharray="5 4"
        label={label}
        labelX={labelX}
        labelY={labelY}
        labelBgStyle={{ fill: '#fff' }}
        labelStyle={{ fill: '#000', fontSize: 14 }}
      />
    </g>
  );
}

const nodeTypes = { topic: Topic };
const edgeTypes = { hierarchy: HierarchyEdge, crossLink: CrossLink };
const nodeOrigin = [0.5, 0.5];
const sectorRevealZoom = 0.95;

function ZoomReadout() {
  const { zoom } = useViewport();
  return (
    <Panel position="top-right" className="zoom-readout" aria-label="Масштаб">
      {zoom.toFixed(2)}×
    </Panel>
  );
}

function GalaxyMap({ model }) {
  const [levels, setLevels] = useState([]);
  const [links, setLinks] = useState([]);
  const [titles, setTitles] = useState({});
  const [draft, setDraft] = useState(null);
  const flowRef = useRef(null);
  const lastViewport = useRef(null);
  const zoomIntent = useRef(null);
  const anchor = useRef(null);
  const graph = useMemo(() => projectMap(model, levels, links), [model, levels, links]);

  function changeLevels(next, node, viewport) {
    if (node && viewport) anchor.current = { id: node.id, position: node.position, viewport };
    setLevels(next);
  }

  useLayoutEffect(() => {
    const previous = anchor.current;
    anchor.current = null;
    if (!previous || !flowRef.current) return;
    const node = graph.nodes.find(({ id }) => id === previous.id);
    if (!node) return;
    const { position, viewport } = previous;
    const next = {
      x: viewport.x + (position.x - node.position.x) * viewport.zoom,
      y: viewport.y + (position.y - node.position.y) * viewport.zoom,
      zoom: viewport.zoom,
    };
    void flowRef.current.setViewport(next);
  }, [graph]);

  function expand(node, viewport) {
    const ancestors = model.topics.get(node.id).ancestors.slice(1);
    const parentLevels = levels.filter(({ id }) => ancestors.includes(id));
    const zoom = node.data.depth === 1 ? Math.min(viewport.zoom, sectorRevealZoom) : viewport.zoom;
    changeLevels([...parentLevels, { id: node.id, zoom }], node, viewport);
  }

  function onMoveEnd(event, viewport) {
    const previous = lastViewport.current;
    lastViewport.current = viewport;
    if (!event || !previous || Math.abs(viewport.zoom - previous.zoom) < 0.00001) return;

    const closer = viewport.zoom > previous.zoom;
    if (zoomIntent.current?.closer !== closer) {
      zoomIntent.current = { closer, zoom: previous.zoom };
    }
    if (closer) {
      const target = zoomTarget(graph.nodes, previous, viewport);
      if (!target) return;
      const threshold = target.data.depth === 1 ? sectorRevealZoom : zoomIntent.current.zoom * 1.15;
      if (viewport.zoom < threshold) return;
      zoomIntent.current = null;
      expand(target, viewport);
      return;
    }
    if (viewport.zoom > zoomIntent.current.zoom * 0.88) return;
    const firstClosed = levels.findIndex(({ zoom }) => viewport.zoom <= zoom * 0.88);
    if (firstClosed === -1) return;
    const node = graph.nodes.find(({ id }) => id === levels[firstClosed].id);
    zoomIntent.current = null;
    changeLevels(levels.slice(0, firstClosed), node, viewport);
  }

  function onInit(flow) {
    flowRef.current = flow;
    void flow.fitView({ maxZoom: 1, padding: '56px' }).then(() => {
      lastViewport.current = flow.getViewport();
    });
  }

  const title = (id) => Object.hasOwn(titles, id) ? titles[id] : model.topics.get(id).text;
  const selecting = draft && !draft.to;
  const nodes = graph.nodes.map((node) => ({
    ...node,
    data: {
      ...node.data,
      text: title(node.id),
      rename: (text) => setTitles((current) => ({ ...current, [node.id]: text })),
      expand: () => {
        if (flowRef.current) expand(node, flowRef.current.getViewport());
      },
      choose: selecting ? () => setDraft((current) => current.from
        ? { ...current, to: node.id }
        : { ...current, from: node.id }) : null,
      sourceSelected: draft?.from === node.id,
    },
  }));

  return (
    <main aria-label="Майнд-карта">
      <div className="map-tools" aria-label="Связи">
        {!draft ? (
          <button type="button" onClick={() => setDraft({ from: null, to: null, label: '' })}>
            Создать связь
          </button>
        ) : (
          <form onSubmit={(event) => {
            event.preventDefault();
            if (!draft.to) return;
            setLinks((current) => [...current, { ...draft, label: draft.label.trim() }]);
            setDraft(null);
          }}>
            <span aria-live="polite">
              {draft.to ? `${title(draft.from)} → ${title(draft.to)}`
                : draft.from ? `От «${title(draft.from)}». Выберите второй узел.`
                  : 'Выберите первый узел.'}
            </span>
            {draft.to && (
              <>
                <input aria-label="Подпись связи" placeholder="Подпись связи" value={draft.label}
                  onChange={(event) => setDraft({ ...draft, label: event.target.value })} />
                <button type="submit">Подтвердить</button>
              </>
            )}
            <button type="button" onClick={() => setDraft(null)}>Отмена</button>
          </form>
        )}
      </div>
      <ReactFlow
        nodes={nodes}
        edges={graph.edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        nodeOrigin={nodeOrigin}
        onInit={onInit}
        onMoveEnd={onMoveEnd}
        minZoom={0.02}
        maxZoom={32}
        panOnDrag
        zoomOnScroll
        zoomOnPinch
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        edgesFocusable={false}
        nodesFocusable={false}
      >
        <ZoomReadout />
      </ReactFlow>
    </main>
  );
}

const app = createRoot(document.getElementById('app'));
try {
  app.render(<GalaxyMap model={createSemanticMap(definition)} />);
} catch (error) {
  app.render(<p className="map-error" role="alert">{error.message}</p>);
}
