const physicalDirections = {
  KeyW: 'ArrowUp',
  KeyA: 'ArrowLeft',
  KeyS: 'ArrowDown',
  KeyD: 'ArrowRight',
  KeyH: 'ArrowLeft',
  KeyJ: 'ArrowDown',
  KeyK: 'ArrowUp',
  KeyL: 'ArrowRight',
};

export function navigationKey(event) {
  return physicalDirections[event.code] ?? event.key;
}
