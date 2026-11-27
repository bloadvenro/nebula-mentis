import React, { Activity, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BaseEdge, Handle, Panel, Position, ReactFlow, useViewport, ViewportPortal } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import definition from '../map.json';
import { routeCrossLink } from './cross-link.js';
import MapCatalog, { readMapCatalog, saveMapProject } from './map-catalog.jsx';
import { addTopic, removeTopic, restoreMap, saveTopic, saveTopicVisibility } from './map-topics.js';
import NodeNote, { noteStorageKey, restoreNoteTitles } from './node-note.jsx';
import RelationshipPicker from './relationship-picker.jsx';
import { readRelationshipEdits, saveRelationshipEdit } from './relationships.js';
import { navigationKey } from './navigation-keys.js';
import {
  branchKeyAction, branchNavigation, GROUP_RADIUS, incidentCrossLinks, linkKeyAction, projectMap,
} from './semantic-map.js';
import { createStressDefinition } from './stress-map.js';
import './styles.css';

function Topic({ data }) {
  return (
    <div className={`topic${data.keyboardSelected ? ' topic-keyboard-selected' : ''}${data.sourceSelected ? ' topic-link-source' : ''}`}
      style={{ '--topic-scale': data.scale }}>
      <Handle className="topic-handle" type="target" position={Position.Left} />
      <span className="topic-number">{data.number}</span>
      <button type="button" className="topic-title nodrag nopan" aria-pressed={data.keyboardSelected}
        onFocus={data.select} onClick={data.select}>
        {data.text}
      </button>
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
const selectionColor = '#2563eb';
const labelContext = document.createElement('canvas').getContext('2d');
if (labelContext) labelContext.font = `14px ${relationshipLabelStyle.fontFamily}`;

function crossLinkGeometry(data, label) {
  const labelWidth = label ? (labelContext?.measureText(label).width ?? label.length * 8) : 0;
  return routeCrossLink(data, labelWidth, GROUP_RADIUS);
}

function CrossLink({ id, data, label, markerEnd, source, target }) {
  const { keyboardSelected, geometry } = data;
  const color = geometry.relationship?.color ?? (keyboardSelected ? selectionColor : '#000');
  const route = useMemo(() => crossLinkGeometry(geometry, label), [geometry, label]);

  return (
    <g className={keyboardSelected ? 'cross-link-keyboard-selected' : undefined}
      data-link-from={geometry.actualFrom} data-link-to={geometry.actualTo}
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
        style={{ stroke: color, strokeWidth: keyboardSelected ? 2.5 : 1 }}
        labelStyle={{ ...relationshipLabelStyle, fill: color }}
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

function ZoomControls({ onParent, onLinkBack }) {
  const { zoom } = useViewport();
  return (
    <Panel position="top-right" className="zoom-controls" aria-label="Навигация по карте">
      {onLinkBack && <button type="button" onClick={onLinkBack}>Назад по связи</button>}
      {onParent && <button type="button" onClick={onParent}>На уровень выше</button>}
      <span className="zoom-readout" aria-label="Масштаб">{zoom.toFixed(2)}×</span>
    </Panel>
  );
}

function GalaxyMap({ initialModel, onOpenCatalog, onRootTitleChange }) {
  const [map, setMap] = useState(() => ({
    model: initialModel,
    links: [],
    relationshipEdits: readRelationshipEdits(initialModel.root.id),
  }));
  const { model, links, relationshipEdits } = map;
  const mapHistory = useRef({ past: [], future: [] });
  const [view, setView] = useState({ id: model.root.id });
  const [linkHistory, setLinkHistory] = useState([]);
  const focusId = view.id;
  const [selectedChildId, setSelectedChildId] = useState(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState(null);
  const [keyboardLinkId, setKeyboardLinkId] = useState(null);
  const [editingLink, setEditingLink] = useState(null);
  const [noteTitles, setNoteTitles] = useState(() => new Map());
  const titlesLoaded = useRef(false);
  const editedTitles = useRef(new Set());
  const [draft, setDraft] = useState(null);
  const [noteId, setNoteId] = useState(null);
  const [topicStorageFailed, setTopicStorageFailed] = useState(false);
  const noteDrafts = useRef(new Map());
  const topicToReveal = useRef(null);
  const savedViewport = useRef(null);
  const flowRef = useRef(null);
  const canvasRef = useRef(null);
  const keyboardSelectedId = selectedChildId ?? focusId;
  const { x: focusX = 0, y: focusY = 0 } = model.topics.get(focusId).direction ?? {};
  const navigation = useMemo(() => branchNavigation(model, focusId), [model, focusId]);
  const { parentId } = navigation;
  const graph = useMemo(() => projectMap(model, focusId, links, relationshipEdits),
    [model, focusId, links, relationshipEdits]);
  const incidentLinks = useMemo(
    () => incidentCrossLinks(graph.edges, keyboardSelectedId), [graph.edges, keyboardSelectedId],
  );
  const activeLink = incidentLinks.find(({ edge }) => edge.id === keyboardLinkId);

  useLayoutEffect(() => {
    canvasRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (titlesLoaded.current) return;
    let mounted = true;
    Promise.resolve(restoreNoteTitles(initialModel.root.id)).then((titles) => {
      if (!mounted) return;
      titlesLoaded.current = true;
      setNoteTitles((current) => {
        const next = new Map(titles);
        for (const id of editedTitles.current) {
          if (current.has(id)) next.set(id, current.get(id));
          else next.delete(id);
        }
        return next;
      });
    });
    return () => { mounted = false; };
  }, [initialModel.root.id]);

  useLayoutEffect(() => {
    const flow = flowRef.current;
    const canvas = canvasRef.current;
    if (!flow || !canvas || savedViewport.current) return;
    if (view.viewport) {
      void flow.setViewport(view.viewport);
      return;
    }
    const x = focusX * Math.min(canvas.clientWidth * 0.18, 240);
    const y = focusY * Math.min(canvas.clientHeight * 0.18, 160);
    void flow.setCenter(x, y, { zoom: 1 });
  }, [view, focusX, focusY]);

  useEffect(() => {
    if (!savedViewport.current || !flowRef.current) return;
    // React Flow reattaches pan and zoom before this effect when the map is shown again.
    void flowRef.current.setViewport(savedViewport.current);
    savedViewport.current = null;
  }, []);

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
    setKeyboardLinkId(null);
    setSelectedChildId(null);
    setView((current) => current.id === id ? current : { id });
  }, []);

  function followLink(id) {
    const previousView = { id: focusId, viewport: flowRef.current?.getViewport(), selectedChildId, keyboardLinkId };
    setLinkHistory((history) => [...history, previousView]);
    openBranch(id);
    if (id === focusId) setView({ id });
  }

  function goBackByLink() {
    const previousView = linkHistory.at(-1);
    if (!previousView) return;
    setLinkHistory((history) => history.slice(0, -1));
    setSelectedEdgeId(null);
    setSelectedChildId(previousView.selectedChildId);
    setKeyboardLinkId(previousView.keyboardLinkId);
    setView({ id: previousView.id, viewport: previousView.viewport });
  }

  function revealOnCanvas(position, width, height) {
    const flow = flowRef.current;
    const canvas = canvasRef.current;
    if (!flow || !canvas) return;

    const { x, y, zoom } = flow.getViewport();
    const centerX = position.x * zoom + x;
    const centerY = position.y * zoom + y;
    const halfWidth = width * zoom / 2 + 4;
    const halfHeight = height * zoom / 2 + 4;
    if (centerX - halfWidth < 0 || centerY - halfHeight < 0 ||
      centerX + halfWidth > canvas.clientWidth || centerY + halfHeight > canvas.clientHeight) {
      void flow.setCenter(position.x, position.y, { zoom });
    }
  }

  function revealTopic(id) {
    const node = graph.nodes.find(({ id: nodeId }) => nodeId === id);
    if (node) revealOnCanvas(node.position, node.width, node.height);
  }

  useLayoutEffect(() => {
    const id = topicToReveal.current;
    if (id === null) return;
    topicToReveal.current = null;
    revealTopic(id);
  }, [graph]);

  function selectTopic(id) {
    setSelectedChildId(id === focusId ? null : id);
    setKeyboardLinkId(null);
    setSelectedEdgeId(null);
  }

  function applyMapEdit(edit, side) {
    const { data, focus, child, link } = edit[side];
    if (edit.topicId !== undefined &&
      !saveTopicVisibility(model.root.id, edit.topicId, data.model.topics.has(edit.topicId))) {
      setTopicStorageFailed(true);
    }
    if (edit.relationshipKey !== undefined) {
      const key = edit.relationshipKey;
      saveRelationshipEdit(model.root.id, key, data.relationshipEdits.get(key), model.links.length);
    }
    if (data.model !== model || data.links.length < links.length) {
      const linkLimit = data.model.links.length + data.links.length;
      setLinkHistory((history) => history.filter(({ id }) => data.model.topics.has(id)).map((entry) => {
        const selectedChildId = data.model.topics.has(entry.selectedChildId) ? entry.selectedChildId : null;
        const linkIndex = Number(entry.keyboardLinkId?.slice('semantic:'.length));
        const keyboardLinkId = linkIndex >= linkLimit ? null : entry.keyboardLinkId;
        return { ...entry, selectedChildId, keyboardLinkId };
      }));
    }

    topicToReveal.current = child ?? focus;
    canvasRef.current?.focus({ preventScroll: true });
    setMap(data);
    setView((current) => current.id === focus ? current : { id: focus });
    setSelectedChildId(child);
    setSelectedEdgeId(null);
    setKeyboardLinkId(link);
    setDraft(null);
    setEditingLink(null);
  }

  function editMap(data, { focus = focusId, child = selectedChildId, link = null, topicId, relationshipKey } = {}) {
    const edit = {
      before: { data: map, focus: focusId, child: selectedChildId, link: keyboardLinkId },
      after: { data, focus, child, link },
      topicId,
      relationshipKey,
    };
    mapHistory.current.past.push(edit);
    mapHistory.current.future = [];
    applyMapEdit(edit, 'after');
  }

  function replayMapEdit(redo) {
    const { past, future } = mapHistory.current;
    const edit = (redo ? future : past).pop();
    if (!edit) return;
    (redo ? past : future).push(edit);
    applyMapEdit(edit, redo ? 'after' : 'before');
  }

  function createTopic(parentId) {
    const { model: nextModel, topic } = addTopic(model, parentId);
    if (!saveTopic(model.root.id, parentId, topic)) setTopicStorageFailed(true);
    editMap({ ...map, model: nextModel }, { focus: parentId, child: topic.id, topicId: topic.id });
  }

  function deleteSelection() {
    if (activeLink) {
      const key = activeLink.edge.data.relationshipKey;
      editMap({ ...map, relationshipEdits: new Map(relationshipEdits).set(key, null) }, { relationshipKey: key });
      return;
    }
    if (selectedEdgeId !== null || keyboardSelectedId === model.root.id) return;
    const nextFocus = keyboardSelectedId === focusId ? parentId : focusId;
    const nextModel = removeTopic(model, keyboardSelectedId);
    editMap({ ...map, model: nextModel }, { focus: nextFocus, child: null, topicId: keyboardSelectedId });
  }

  function chooseRelationship(value) {
    if (draft?.to !== undefined) {
      editMap({ ...map, links: [...links, { ...draft, relationship: value }] });
      return;
    }
    if (editingLink.data.relationship?.value === value) {
      setEditingLink(null);
      return;
    }
    const key = editingLink.data.relationshipKey;
    const next = new Map(relationshipEdits).set(key, value);
    editMap({ ...map, relationshipEdits: next }, { link: keyboardLinkId, relationshipKey: key });
  }

  const handleKeyDown = useEffectEvent((event) => {
    if (noteId !== null || editingLink || draft?.to !== undefined || event.defaultPrevented || event.isComposing ||
      event.altKey) return;
    const target = event.target;
    if (target instanceof HTMLElement &&
      (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"]'))) return;
    const key = navigationKey(event);
    const onMap = !target?.closest?.('button:not(.topic-title), a[href]');
    const onTopic = target === document.body || target === canvasRef.current || target?.closest?.('.topic-title');

    if (event.ctrlKey || event.metaKey) {
      const undoKey = event.code === 'KeyZ' || key.toLowerCase() === 'z';
      const redoKey = event.code === 'KeyR' || key.toLowerCase() === 'r';
      if (!onTopic || (!undoKey && (!redoKey || event.shiftKey))) return;
      event.preventDefault();
      if (!event.repeat) replayMapEdit(redoKey || event.shiftKey);
      return;
    }

    if (key === 'Tab') {
      if (!onTopic || draft || activeLink) return;
      const parentId = event.shiftKey ? model.topics.get(keyboardSelectedId).ancestors.at(-1) : keyboardSelectedId;
      if (parentId === undefined) return;
      event.preventDefault();
      if (!event.repeat) createTopic(parentId);
      return;
    }
    if (key === 'Delete' && onTopic && !draft && !event.shiftKey) {
      event.preventDefault();
      if (!event.repeat) deleteSelection();
      return;
    }
    if (event.repeat) return;

    if (draft && key === 'Escape') {
      event.preventDefault();
      setDraft(null);
      return;
    }
    if (key === 'Escape' && !event.shiftKey && !activeLink && onOpenCatalog) {
      event.preventDefault();
      savedViewport.current = flowRef.current?.getViewport() ?? null;
      onOpenCatalog();
      return;
    }
    if (key === ' ' && onMap && !activeLink && !event.shiftKey) {
      event.preventDefault();
      setSelectedEdgeId(null);
      if (!draft) setDraft({ from: keyboardSelectedId });
      else if (draft.from !== keyboardSelectedId) {
        canvasRef.current?.focus({ preventScroll: true });
        setDraft({ ...draft, to: keyboardSelectedId });
      }
      return;
    }
    if (draft && (event.shiftKey || key === 'Enter')) return;

    if (activeLink || event.shiftKey) {
      const action = linkKeyAction(incidentLinks, activeLink, key, event.shiftKey);
      if (!action) return;
      event.preventDefault();
      if (action.type === 'exit') {
        setKeyboardLinkId(null);
        revealTopic(keyboardSelectedId);
      } else if (action.type === 'open') {
        followLink(action.id);
      } else if (action.type === 'edit') {
        canvasRef.current?.focus({ preventScroll: true });
        setEditingLink(action.edge);
      } else {
        const { edge } = action.link;
        setSelectedEdgeId(null);
        setKeyboardLinkId(edge.id);
        const route = crossLinkGeometry(edge.data, edge.label);
        revealOnCanvas(route.label, 120, 24);
      }
      return;
    }

    if (key === 'Enter' && onMap) {
      event.preventDefault();
      setNoteId(keyboardSelectedId);
      return;
    }

    const action = branchKeyAction(navigation, keyboardSelectedId, key);
    if (!action) return;
    event.preventDefault();
    if (action.open) {
      openBranch(action.id);
      return;
    }
    canvasRef.current?.focus({ preventScroll: true });
    selectTopic(action.id);
    revealTopic(action.id);
  });

  useLayoutEffect(() => {
    const onKeyDown = (event) => handleKeyDown(event);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const title = (id) => noteTitles.get(id) ?? model.topics.get(id).node.text;

  function updateNoteTitle(id, heading) {
    if (!titlesLoaded.current) editedTitles.current.add(id);
    if (id === model.root.id) onRootTitleChange?.(id, heading);
    if ((noteTitles.get(id) ?? '') === heading) return;
    setNoteTitles((current) => {
      const next = new Map(current);
      if (heading) next.set(id, heading);
      else next.delete(id);
      return next;
    });
  }
  const goToParent = parentId === undefined ? undefined : () => openBranch(parentId);
  const selectedEdge = graph.edges.find((edge) => edge.id === selectedEdgeId);
  const nodes = graph.nodes.map((node) => ({
    ...node,
    // Edges can enter the viewport before either endpoint's hidden handles mount.
    handles: [
      { type: 'source', position: Position.Right, x: node.width / 2, y: node.height / 2 },
      { type: 'target', position: Position.Left, x: node.width / 2, y: node.height / 2 },
    ],
    data: node.type === 'external' ? {
      text: title(node.data.topicId) || 'Без названия',
      path: model.topics.get(node.data.topicId).ancestors.slice(1).map(title).join(' › '),
      open: () => followLink(node.data.topicId),
    } : {
      ...node.data,
      text: title(node.id),
      keyboardSelected: !activeLink && node.id === keyboardSelectedId,
      select: () => selectTopic(node.id),
      expand: () => openBranch(node.id),
      sourceSelected: draft?.from === node.id,
    },
  }));
  const edges = graph.edges.map((edge) => {
    if (edge.type !== 'crossLink') return edge;
    const keyboardSelected = edge === activeLink?.edge;
    const color = edge.data.relationship?.color ?? (keyboardSelected ? selectionColor : '#000');
    return {
      ...edge,
      markerEnd: { ...edge.markerEnd, color },
      data: { geometry: edge.data, keyboardSelected },
    };
  });

  return (
    <main ref={canvasRef} aria-label="Майнд-карта" tabIndex={-1}>
      <ReactFlow
        id={model.root.id}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        nodeOrigin={nodeOrigin}
        onInit={onInit}
        onEdgeClick={(_, edge) => {
          if (edge.type === 'hierarchy') {
            setKeyboardLinkId(null);
            setSelectedEdgeId(edge.id);
          }
          if (edge.type === 'crossLink' && !draft) {
            const anchorId = edge.source === keyboardSelectedId || edge.target === keyboardSelectedId
              ? keyboardSelectedId : (model.topics.has(edge.source) ? edge.source : edge.target);
            canvasRef.current?.focus({ preventScroll: true });
            selectTopic(anchorId);
            setKeyboardLinkId(edge.id);
          }
        }}
        onPaneClick={() => setSelectedEdgeId(null)}
        minZoom={0.5}
        maxZoom={32}
        panOnDrag
        panActivationKeyCode={null}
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
          onParent={goToParent}
          onLinkBack={linkHistory.length ? goBackByLink : undefined}
        />
        <ViewportPortal>
          {navigation.arrows.map(({ id, direction, key }) => (
            <BranchArrow key={id} root={graph.nodes[0]} direction={direction} shortcut={key}
              title={title(id)} onNavigate={() => openBranch(id)} />
          ))}
        </ViewportPortal>
        <Panel position="bottom-right" className="controls-legend" aria-label="Управление картой">
          {draft && <span role="status">От «{title(draft.from)}» · выберите целевой узел и нажмите пробел</span>}
          {topicStorageFailed && <span role="status">Некоторые изменения карты сохранены только до закрытия страницы</span>}
          <span><strong>Навигация</strong> <kbd>↑↓←→</kbd> / <kbd>WASD</kbd> / <kbd>HJKL</kbd></span>
          <span><strong>Добавить дочерний узел</strong> <kbd>&lt;Tab&gt;</kbd></span>
          <span><strong>Добавить соседний узел</strong> <kbd>&lt;Shift&gt;</kbd> + <kbd>&lt;Tab&gt;</kbd></span>
          <span><strong>Удалить узел или пунктирную связь</strong> <kbd>&lt;Del&gt;</kbd></span>
          <span><strong>Отменить / повторить</strong> <kbd>Ctrl/Cmd+Z</kbd> / <kbd>Ctrl/Cmd+R</kbd></span>
          <span><strong>Навигация по связям</strong> <kbd>&lt;Shift&gt;</kbd> + <kbd>&lt;Навигация&gt;</kbd></span>
          <span><strong>Начать связь</strong> <kbd>&lt;Space&gt;</kbd></span>
          {onOpenCatalog && <span><strong>Список карт</strong> <kbd>Esc</kbd></span>}
          {selectedEdge && (
            <div className="edge-navigation" aria-label="Переход по связи">
              <button type="button" title={title(selectedEdge.source)}
                onClick={() => centerAt(selectedEdge.data.source)}>К родителю</button>
              <button type="button" title={title(selectedEdge.target)}
                onClick={() => centerAt(selectedEdge.data.target)}>К потомку</button>
              <button type="button" onClick={() => setSelectedEdgeId(null)}>Закрыть</button>
            </div>
          )}
        </Panel>
      </ReactFlow>
      {(editingLink || draft?.to !== undefined) && (
        <RelationshipPicker value={editingLink?.data.relationship?.value} chooseGroupFirst={!editingLink}
          onChoose={chooseRelationship} onClose={() => { setEditingLink(null); setDraft(null); }} />
      )}
      {noteId !== null && (
        <NodeNote storageKey={noteStorageKey(model.root.id, noteId)} drafts={noteDrafts.current}
          title={title(noteId)} onTitleChange={(heading) => updateNoteTitle(noteId, heading)}
          onClose={() => setNoteId(null)} />
      )}
    </main>
  );
}

const seedProject = { id: definition.root.id, createdAt: 0 };
const defaultMapTitle = definition.root.text;

function loadProject(id) {
  return restoreMap(id === seedProject.id ? definition : { root: { id, text: defaultMapTitle, children: [] } });
}

function MapWorkspace() {
  const [initialCatalog] = useState(() => {
    const stored = readMapCatalog();
    const needsSeed = !stored.some(({ id }) => id === seedProject.id);
    return { projects: needsSeed ? [seedProject, ...stored] : stored, needsSeed, openSeed: !stored.length };
  });
  const [projects, setProjects] = useState(initialCatalog.projects);
  const [activeId, setActiveId] = useState(() => initialCatalog.openSeed ? seedProject.id : null);
  const [selectedId, setSelectedId] = useState(() => projects[0].id);
  const [visited, setVisited] = useState(() => activeId ? new Map([[activeId, loadProject(activeId)]]) : new Map());
  const [titles, setTitles] = useState(() => new Map());
  const [storageFailed, setStorageFailed] = useState(false);

  useEffect(() => {
    if (initialCatalog.needsSeed && !saveMapProject(seedProject)) setStorageFailed(true);
  }, [initialCatalog]);

  useEffect(() => {
    let mounted = true;
    for (const { id } of initialCatalog.projects) {
      Promise.resolve(restoreNoteTitles(id, id)).then((savedTitles) => {
        if (!mounted) return;
        setTitles((current) => current.has(id) ? current : new Map(current).set(id, savedTitles.get(id) ?? ''));
      });
    }
    return () => { mounted = false; };
  }, [initialCatalog]);

  function openProject(id) {
    if (!visited.has(id)) setVisited(new Map(visited).set(id, loadProject(id)));
    setSelectedId(id);
    setActiveId(id);
  }

  function createProject() {
    const project = { id: `map-${crypto.randomUUID()}`, createdAt: Date.now() };
    if (!saveMapProject(project)) setStorageFailed(true);
    setProjects((current) => [...current, project]);
    openProject(project.id);
  }

  function updateProjectTitle(id, title) {
    setTitles((current) => current.get(id) === title ? current : new Map(current).set(id, title));
  }

  return (
    <>
      {activeId === null && (
        <MapCatalog projects={projects.map((project) => ({ ...project, title: titles.get(project.id) || defaultMapTitle }))}
          selectedId={selectedId} onSelect={setSelectedId} onOpen={openProject} onCreate={createProject}
          storageFailed={storageFailed} />
      )}
      {[...visited].map(([id, initialModel]) => (
        <Activity key={id} mode={id === activeId ? 'visible' : 'hidden'}>
          <GalaxyMap initialModel={initialModel} onOpenCatalog={() => setActiveId(null)} onRootTitleChange={updateProjectTitle} />
        </Activity>
      ))}
    </>
  );
}

const app = createRoot(document.getElementById('app'));
try {
  const isStressMap = new URLSearchParams(window.location.search).get('map') === 'stress';
  app.render(isStressMap ? <GalaxyMap initialModel={restoreMap(createStressDefinition())} /> : <MapWorkspace />);
} catch (error) {
  app.render(<p className="map-error" role="alert">{error.message}</p>);
}
