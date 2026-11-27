export const relationshipGroups = [
  {
    label: 'Ассоциативные',
    color: '#4982b7',
    options: [
      { key: 'uses', value: 'uses' },
      { key: 'depends on', value: 'depends_on' },
      { key: 'stored in', value: 'stored_in' },
      { key: 'relates to', value: 'relates_to' },
      { key: 'implements', value: 'implements' },
    ],
  },
  {
    label: 'Процессные',
    color: '#408f6f',
    options: [
      { key: 'precedes', value: 'precedes' },
      { key: 'follows', value: 'follows' },
      { key: 'triggers', value: 'triggers' },
      { key: 'transitions to', value: 'transitions_to' },
    ],
  },
];

const relationships = new Map(relationshipGroups.flatMap(({ color, options }) =>
  options.map(({ key, value }) => [value, { key, value, color }]),
));

export function relationshipType(value) {
  return relationships.get(value);
}

function storageKey(mapId) {
  return `mind-mapper:relationship-types:${mapId}`;
}

export function readRelationshipEdits(mapId) {
  try {
    return new Map(JSON.parse(localStorage.getItem(storageKey(mapId)) ?? '[]'));
  } catch {
    return new Map();
  }
}

export function saveRelationshipEdit(mapId, key, value, modelLinkCount) {
  try {
    if (JSON.parse(key)[0] >= modelLinkCount) return;
    const saved = readRelationshipEdits(mapId);
    if (value === undefined) saved.delete(key);
    else saved.set(key, value);
    localStorage.setItem(storageKey(mapId), JSON.stringify([...saved]));
  } catch {
    // The edit remains available in the current session.
  }
}
