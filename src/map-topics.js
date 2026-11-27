import { createSemanticMap } from './semantic-map.js';

const storagePrefix = 'mind-mapper:added-topic:';

function topicPrefix(mapId) {
  return `${storagePrefix}[${JSON.stringify(mapId)},`;
}

export function restoreMap(definition) {
  const base = createSemanticMap(definition);
  const prefix = topicPrefix(base.root.id);
  const addedByParent = new Map();

  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      try {
        const [, id] = JSON.parse(key.slice(storagePrefix.length));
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

  if (!addedByParent.size) return base;

  function restoreChildren(node) {
    const added = addedByParent.get(node.id) ?? [];
    added.sort((a, b) => a.addedAt - b.addedAt || a.id.localeCompare(b.id));
    return {
      ...node,
      children: [...(node.children ?? []), ...added.map(({ id, text }) => ({ id, text }))].map(restoreChildren),
    };
  }

  try {
    return createSemanticMap({ ...definition, root: restoreChildren(definition.root) });
  } catch {
    return base;
  }
}

export function addTopic(model, parentId) {
  const parent = model.topics.get(parentId);
  const topic = { id: `topic-${crypto.randomUUID()}`, text: 'Новый узел' };
  let root = { ...parent.node, children: [...(parent.node.children ?? []), topic] };
  for (const ancestorId of parent.ancestors.toReversed()) {
    const ancestor = model.topics.get(ancestorId).node;
    const updated = root;
    root = { ...ancestor, children: ancestor.children.map((child) => child.id === updated.id ? updated : child) };
  }

  return { model: createSemanticMap({ root, links: model.links }), topic };
}

export function saveTopic(mapId, parentId, { id, text }) {
  try {
    const key = `${topicPrefix(mapId)}${JSON.stringify(id)}]`;
    const addedAt = performance.timeOrigin + performance.now();
    localStorage.setItem(key, JSON.stringify({ parentId, text, addedAt }));
    return true;
  } catch {
    return false;
  }
}
