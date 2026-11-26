import React, { useLayoutEffect, useRef, useState } from 'react';
import { navigationKey } from './navigation-keys.js';
import { relationshipGroups } from './relationships.js';

export default function RelationshipPicker({ value, chooseGroupFirst = false, onChoose, onClose }) {
  const dialogRef = useRef(null);
  const [group, setGroup] = useState(null);
  const choosingGroup = chooseGroupFirst && !group;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const initial = dialog.querySelector('[aria-pressed="true"]') ?? dialog.querySelector('.relationship-option');
    initial.focus();
  }, [group]);

  function moveFocus(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    const key = navigationKey(event);
    if (key !== 'ArrowUp' && key !== 'ArrowDown') return;
    event.preventDefault();
    const options = [...dialogRef.current.querySelectorAll('.relationship-option')];
    const index = options.indexOf(document.activeElement);
    const next = key === 'ArrowDown' ? index + 1 : (index < 0 ? options.length - 1 : index - 1);
    options[(next + options.length) % options.length].focus();
  }

  return (
    <dialog ref={dialogRef} className="relationship-picker" aria-labelledby="relationship-picker-title"
      onKeyDown={moveFocus} onCancel={(event) => {
        event.preventDefault();
        if (group) setGroup(null);
        else onClose();
      }}>
      <h2 id="relationship-picker-title">{choosingGroup ? 'Группа связи' : 'Тип связи'}</h2>
      {choosingGroup ? relationshipGroups.map((item) => (
        <button key={item.label} type="button" className="relationship-option"
          style={{ '--relationship-color': item.color }} onClick={() => setGroup(item)}>
          <span aria-hidden="true" className="relationship-swatch" />
          {item.label}
        </button>
      )) : (group ? [group] : relationshipGroups).map(({ label, color, options }) => (
        <section key={label} aria-label={label}>
          <h3>{label}</h3>
          {options.map((option) => (
            <button key={option.value} type="button" className="relationship-option"
              style={{ '--relationship-color': color }} aria-pressed={value === option.value}
              onClick={() => onChoose(option.value)}>
              <span aria-hidden="true" className="relationship-swatch" />
              {option.key}
            </button>
          ))}
        </section>
      ))}
    </dialog>
  );
}
