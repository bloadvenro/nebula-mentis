import React, { useLayoutEffect, useRef } from 'react';
import { navigationKey } from './navigation-keys.js';

const mapPrefix = 'mind-mapper:project:';

export function readMapCatalog() {
  const projects = [];
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(mapPrefix)) continue;
      const id = key.slice(mapPrefix.length);
      const value = localStorage.getItem(key);
      const createdAt = Number(value);
      if (id && value !== null && value !== '' && Number.isFinite(createdAt)) projects.push({ id, createdAt });
    }
  } catch {
    // Keep any readable projects when browser storage is unavailable.
  }
  return projects.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

export function saveMapProject({ id, createdAt }) {
  try {
    localStorage.setItem(`${mapPrefix}${id}`, String(createdAt));
    return true;
  } catch {
    return false;
  }
}

export default function MapCatalog({ projects, selectedId, onSelect, onOpen, onCreate, storageFailed }) {
  const buttons = useRef(new Map());
  const createButton = useRef(null);

  useLayoutEffect(() => {
    (buttons.current.get(selectedId) ?? createButton.current)?.focus();
  }, [selectedId]);

  function handleKeyDown(event) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    const key = navigationKey(event);
    if (key === 'Enter' && event.shiftKey) {
      event.preventDefault();
      if (!event.repeat) onCreate();
      return;
    }
    if (event.shiftKey || !projects.length) return;
    const previous = key === 'ArrowUp' || key === 'ArrowLeft';
    const next = key === 'ArrowDown' || key === 'ArrowRight';
    if (!previous && !next) return;

    event.preventDefault();
    const index = projects.findIndex(({ id }) => id === selectedId);
    const fromCreate = event.target === createButton.current || index < 0;
    const nextIndex = (fromCreate ? (previous ? -1 : 0) : index + (previous ? -1 : 1));
    const { id } = projects[(nextIndex + projects.length) % projects.length];
    buttons.current.get(id)?.focus();
  }

  return (
    <main className="map-catalog" aria-labelledby="catalog-title" onKeyDown={handleKeyDown}>
      <div className="map-catalog-content">
        <header className="map-catalog-header">
          <h1 id="catalog-title">Карты</h1>
          <button ref={createButton} type="button" onClick={onCreate} aria-keyshortcuts="Shift+Enter">Создать</button>
        </header>
        <p className="map-catalog-keys"><kbd>↑↓←→</kbd> / <kbd>WASD</kbd> / <kbd>HJKL</kbd> — выбор · <kbd>Enter</kbd> — открыть · <kbd>Shift+Enter</kbd> — создать</p>
        {storageFailed && <p role="status">Некоторые карты доступны только до закрытия страницы</p>}
        <ul className="map-catalog-list">
          {projects.map(({ id, title }) => (
            <li key={id}>
              <button type="button" aria-current={id === selectedId ? 'true' : undefined}
                ref={(button) => {
                  if (button) buttons.current.set(id, button);
                  else buttons.current.delete(id);
                }}
                onFocus={() => onSelect(id)} onClick={() => onOpen(id)}>
                {title}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
