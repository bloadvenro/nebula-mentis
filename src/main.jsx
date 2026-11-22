import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BaseEdge, Handle, Panel, Position, ReactFlow, useViewport, ViewportPortal } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import definition from '../map.json';
import { routeCrossLink } from './cross-link.js';
import {
  branchKeyAction, branchNavigation, createSemanticMap, GROUP_RADIUS, projectMap,
} from './semantic-map.js';
import { createStressDefinition } from './stress-map.js';
import './styles.css';

function Topic({ data }) {
  return (
    <div className={data.keyboardSelected ? 'topic topic-keyboard-selected' : 'topic'}
      style={{ '--topic-scale': data.scale }}>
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
          aria-label={`Открыть ветвь «${data.text}» · скрыто узлов: ${data.hiddenCount}`}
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

function ExternalEndpoint({ data }) {
  return (
    <div className="external-endpoint">
      <Handle className="topic-handle" type="target" position={Position.Left} />
      <button type="button" className="external-name nodrag nopan"
        aria-label={`Перейти по связи к узлу «${data.text}»`}
        title={data.path ? `${data.path} › ${data.text}` : data.text} onClick={data.open}>
        <span>{data.text}</span>
        {data.path && <small>{data.path}</small>}
      </button>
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
  return (
    <g className="hierarchy-link">
      <title>Переход к родителю или потомку</title>
      <BaseEdge id={id} path={`M ${start.x} ${start.y} L ${end.x} ${end.y}`} />
    </g>
  );
}

const relationshipLabelStyle = { fill: '#000', fontSize: 14, fontFamily: 'system-ui, sans-serif' };
const labelContext = document.createElement('canvas').getContext('2d');
if (labelContext) labelContext.font = `14px ${relationshipLabelStyle.fontFamily}`;

function CrossLink({ id, data, label, markerEnd, source, target }) {
  const labelWidth = label ? (labelContext?.measureText(label).width ?? label.length * 8) : 0;
  const route = useMemo(() => routeCrossLink(data, labelWidth, GROUP_RADIUS), [data, labelWidth]);

  return (
    <g data-link-from={data.actualFrom} data-link-to={data.actualTo}
      data-visible-from={source} data-visible-to={target}>
      <BaseEdge
        id={id}
        path={route.path}
        markerMid={markerEnd}
        strokeDasharray="5 4"
        label={label}
        labelX={route.label.x}
        labelY={route.label.y}
        labelBgStyle={{ fill: '#fff' }}
        labelStyle={relationshipLabelStyle}
      />
    </g>
  );
}

const nodeTypes = { topic: Topic, external: ExternalEndpoint };
const edgeTypes = { hierarchy: HierarchyEdge, crossLink: CrossLink };
const nodeOrigin = [0.5, 0.5];
const arrowSymbols = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };

function BranchArrow({ root, direction: { x, y }, shortcut, title, onNavigate }) {
  const distanceToBorder = Math.min(root.width / 2 / Math.abs(x), root.height / 2 / Math.abs(y));
  const startX = root.position.x + x * distanceToBorder;
  const startY = root.position.y + y * distanceToBorder;
  const angle = Math.atan2(y, x) * 180 / Math.PI;
  const horizontal = Math.abs(x) >= Math.abs(y);

  return (
    <>
      <svg className="branch-arrow" width="1" height="1" aria-hidden="true">
        <path transform={`translate(${startX} ${startY}) rotate(${angle})`}
          d="M 0 0 H 64 M 57 -4 L 64 0 L 57 4" />
      </svg>
      <button type="button" className="branch-name nodrag nopan" onClick={onNavigate}
        aria-keyshortcuts={shortcut} title={`${title || 'Без названия'} · ${arrowSymbols[shortcut]}`}
        style={{
          left: startX + x * 76,
          top: startY + y * 76,
          translate: `${horizontal ? (x < 0 ? '-100%' : '0') : '-50%'} ${horizontal ? '-50%' : (y < 0 ? '-100%' : '0')}`,
        }}>
        {title || 'Без названия'}
      </button>
    </>
  );
}

function ZoomControls({ onCenter, onParent, onLinkBack }) {
  const { zoom } = useViewport();
  return (
    <Panel position="top-right" className="zoom-controls" aria-label="Навигация по карте">
      {onLinkBack && <button type="button" onClick={onLinkBack}>Назад по связи</button>}
      {onParent && <button type="button" onClick={onParent}>На уровень выше</button>}
      <button type="button" onClick={onCenter}>К корню</button>
      <span className="zoom-readout" aria-label="Масштаб">{zoom.toFixed(2)}×</span>
    </Panel>
  );
}

function GalaxyMap({ model }) {
  const [view, setView] = useState({ id: model.root.id });
  const [linkHistory, setLinkHistory] = useState([]);
  const focusId = view.id;
  const [selectedChildId, setSelectedChildId] = useState(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState(null);
  const [links, setLinks] = useState([]);
  const [titles, setTitles] = useState({});
  const [draft, setDraft] = useState(null);
  const flowRef = useRef(null);
  const canvasRef = useRef(null);
  const keyboardSelectedId = selectedChildId ?? focusId;
  const focusDirection = model.topics.get(focusId).direction;
  const navigation = useMemo(() => branchNavigation(model, focusId), [model, focusId]);
  const { parentId } = navigation;
  const graph = useMemo(() => projectMap(model, focusId, links), [model, focusId, links]);

  useLayoutEffect(() => {
    const flow = flowRef.current;
    const canvas = canvasRef.current;
    if (!flow || !canvas) return;
    if (view.viewport) {
      void flow.setViewport(view.viewport);
      return;
    }
    const x = (focusDirection?.x ?? 0) * Math.min(canvas.clientWidth * 0.18, 240);
    const y = (focusDirection?.y ?? 0) * Math.min(canvas.clientHeight * 0.18, 160);
    void flow.setCenter(x, y, { zoom: 1 });
  }, [view, focusDirection]);

  function onInit(flow) {
    flowRef.current = flow;
    void flow.setCenter(0, 0, { zoom: 1 });
  }

  function centerAt({ x, y }) {
    const flow = flowRef.current;
    if (!flow) return;
    setSelectedEdgeId(null);
    void flow.setCenter(x, y, { zoom: flow.getViewport().zoom });
  }

  const openBranch = useCallback((id) => {
    setSelectedEdgeId(null);
    setSelectedChildId(null);
    setView((current) => current.id === id ? current : { id });
  }, []);

  function followLink(id) {
    const previousView = { id: focusId, viewport: flowRef.current?.getViewport(), selectedChildId };
    setLinkHistory((history) => [...history, previousView]);
    openBranch(id);
  }

  function goBackByLink() {
    const previousView = linkHistory.at(-1);
    if (!previousView) return;
    setLinkHistory((history) => history.slice(0, -1));
    setSelectedEdgeId(null);
    setSelectedChildId(previousView.selectedChildId);
    setView({ id: previousView.id, viewport: previousView.viewport });
  }

  useEffect(() => {
    function onKeyDown(event) {
      if (event.defaultPrevented || event.isComposing || event.repeat ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target;
      if (target instanceof HTMLElement &&
        (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"]'))) return;
      const action = branchKeyAction(navigation, keyboardSelectedId, event.key);
      if (!action) return;
      event.preventDefault();
      if (action.open) {
        openBranch(action.id);
        return;
      }

      setSelectedChildId(action.id === focusId ? null : action.id);
      const node = graph.nodes.find(({ id }) => id === action.id);
      const flow = flowRef.current;
      const canvas = canvasRef.current;
      if (!node || !flow || !canvas) return;

      const { x, y, zoom } = flow.getViewport();
      const centerX = node.position.x * zoom + x;
      const centerY = node.position.y * zoom + y;
      const halfWidth = node.width * zoom / 2 + 4;
      const halfHeight = node.height * zoom / 2 + 4;
      if (centerX - halfWidth < 0 || centerY - halfHeight < 0 ||
        centerX + halfWidth > canvas.clientWidth || centerY + halfHeight > canvas.clientHeight) {
        void flow.setCenter(node.position.x, node.position.y, { zoom });
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navigation, keyboardSelectedId, focusId, graph.nodes, openBranch]);

  const title = (id) => Object.hasOwn(titles, id) ? titles[id] : model.topics.get(id).node.text;
  const goToParent = parentId === undefined ? undefined : () => openBranch(parentId);
  const selectedEdge = graph.edges.find((edge) => edge.id === selectedEdgeId);
  const selecting = draft && !draft.to;
  const nodes = graph.nodes.map((node) => ({
    ...node,
    // Edges can enter the viewport before either endpoint's hidden handles mount.
    handles: [
      { type: 'source', position: Position.Right, x: node.width / 2, y: node.height / 2 },
      { type: 'target', position: Position.Left, x: node.width / 2, y: node.height / 2 },
    ],
    data: node.type === 'external' ? {
      text: title(node.data.topicId) || 'Без названия',
      path: model.topics.get(node.data.topicId).ancestors.map(title).join(' › '),
      open: () => followLink(node.data.topicId),
    } : {
      ...node.data,
      text: title(node.id),
      keyboardSelected: node.id === keyboardSelectedId,
      rename: (text) => setTitles((current) => ({ ...current, [node.id]: text })),
      expand: () => openBranch(node.id),
      choose: selecting ? () => setDraft((current) => current.from
        ? { ...current, to: node.id }
        : { ...current, from: node.id }) : null,
      sourceSelected: draft?.from === node.id,
    },
  }));

  return (
    <main ref={canvasRef} aria-label="Майнд-карта">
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
        onEdgeClick={(_, edge) => {
          if (edge.type === 'hierarchy') setSelectedEdgeId(edge.id);
        }}
        onPaneClick={() => setSelectedEdgeId(null)}
        minZoom={0.5}
        maxZoom={32}
        panOnDrag
        zoomOnScroll
        zoomOnPinch
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        edgesFocusable={false}
        nodesFocusable={false}
        onlyRenderVisibleElements
      >
        <ZoomControls
          onCenter={() => focusId === model.root.id ? centerAt({ x: 0, y: 0 }) : openBranch(model.root.id)}
          onParent={goToParent}
          onLinkBack={linkHistory.length ? goBackByLink : undefined}
        />
        <ViewportPortal>
          {navigation.arrows.map(({ id, direction, key }) => (
            <BranchArrow key={id} root={graph.nodes[0]} direction={direction} shortcut={key}
              title={title(id)} onNavigate={() => openBranch(id)} />
          ))}
        </ViewportPortal>
        {selectedEdge && (
          <Panel position="bottom-center" className="edge-navigation" aria-label="Переход по связи">
            <button type="button" title={title(selectedEdge.source)}
              onClick={() => centerAt(selectedEdge.data.source)}>К родителю</button>
            <button type="button" title={title(selectedEdge.target)}
              onClick={() => centerAt(selectedEdge.data.target)}>К потомку</button>
            <button type="button" onClick={() => setSelectedEdgeId(null)}>Закрыть</button>
          </Panel>
        )}
      </ReactFlow>
    </main>
  );
}

const app = createRoot(document.getElementById('app'));
try {
  const isStressMap = new URLSearchParams(window.location.search).get('map') === 'stress';
  app.render(<GalaxyMap model={createSemanticMap(isStressMap ? createStressDefinition() : definition)} />);
} catch (error) {
  app.render(<p className="map-error" role="alert">{error.message}</p>);
}
