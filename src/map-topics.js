import { createSemanticMap } from './semantic-map.js';

const addedTopicPrefix = 'mind-mapper:added-topic:';
const hiddenTopicPrefix = 'mind-mapper:hidden-topic:';

function topicPrefix(prefix, mapId) {
  return `${prefix}[${JSON.stringify(mapId)},`;
}

function withTopicTree(model, root) {
  // Keep the original link indices even when a local change hides an endpoint.
  return { ...createSemanticMap({ root }), links: model.links };
}

export function restoreMap(definition) {
  const base = createSemanticMap(definition);
  const addedPrefix = topicPrefix(addedTopicPrefix, base.root.id);
  const hiddenPrefix = topicPrefix(hiddenTopicPrefix, base.root.id);
  const addedByParent = new Map();
  const hidden = new Set();

  try {
    for (const key of Object.keys(localStorage)) {
      try {
        if (key.startsWith(hiddenPrefix)) {
          const [, id] = JSON.parse(key.slice(hiddenTopicPrefix.length));
          hidden.add(id);
          continue;
        }
        if (!key.startsWith(addedPrefix)) continue;
        const [, id] = JSON.parse(key.slice(addedTopicPrefix.length));
        const { parentId, text, addedAt } = JSON.parse(localStorage.getItem(key));
        if (typeof id !== 'string' || !id.trim() || base.topics.has(id) ||
          typeof parentId !== 'string' || typeof text !== 'string' || !Number.isFinite(addedAt)) continue;

        const children = addedByParent.get(parentId) ?? [];
        children.push({ id, text, addedAt });
        addedByParent.set(parentId, children);
      } catch {
        // A malformed record does not prevent other nodes from loading.
      }
    }
  } catch {
    return base;
  }

  if (!addedByParent.size && !hidden.size) return base;

  function restoreChildren(node) {
    const added = addedByParent.get(node.id) ?? [];
    added.sort((a, b) => a.addedAt - b.addedAt || a.id.localeCompare(b.id));
    return {
      ...node,
      children: [...(node.children ?? []), ...added.map(({ id, text }) => ({ id, text }))]
        .filter(({ id }) => !hidden.has(id))
        .map(restoreChildren),
    };
  }

  try {
    return withTopicTree(base, restoreChildren(definition.root));
  } catch {
    return base;
  }
}

function replaceTopic(model, id, replacement) {
  let root = replacement;
  for (const ancestorId of model.topics.get(id).ancestors.toReversed()) {
    const ancestor = model.topics.get(ancestorId).node;
    const updated = root;
    root = { ...ancestor, children: ancestor.children.map((child) => child.id === updated.id ? updated : child) };
  }
  return withTopicTree(model, root);
}

export function addTopic(model, parentId) {
  const { node: parent } = model.topics.get(parentId);
  const topic = { id: `topic-${crypto.randomUUID()}`, text: 'Новый узел' };
  const updated = { ...parent, children: [...(parent.children ?? []), topic] };
  return { model: replaceTopic(model, parentId, updated), topic };
}

export function removeTopic(model, id) {
  const parentId = model.topics.get(id).ancestors.at(-1);
  if (parentId === undefined) return model;
  const { node: parent } = model.topics.get(parentId);
  return replaceTopic(model, parentId, { ...parent, children: parent.children.filter((child) => child.id !== id) });
}

export function saveTopic(mapId, parentId, { id, text }) {
  try {
    const key = `${topicPrefix(addedTopicPrefix, mapId)}${JSON.stringify(id)}]`;
    const addedAt = performance.timeOrigin + performance.now();
    localStorage.setItem(key, JSON.stringify({ parentId, text, addedAt }));
    return true;
  } catch {
    return false;
  }
}

export function saveTopicVisibility(mapId, id, visible) {
  const key = `${topicPrefix(hiddenTopicPrefix, mapId)}${JSON.stringify(id)}]`;
  try {
    if (visible) localStorage.removeItem(key);
    else localStorage.setItem(key, '1');
    return true;
  } catch {
    return false;
  }
}
