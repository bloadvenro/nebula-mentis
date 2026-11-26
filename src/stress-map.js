const sectors = ['Орион', 'Лира', 'Лебедь', 'Дракон'];
const levels = ['Система', 'Планета', 'Станция', 'Модуль'];
const breadth = 4;

export function createStressDefinition() {
  function branch(indexes = []) {
    const id = indexes.length ? `test-${indexes.join('-')}` : 'test-root';
    const [sector, ...path] = indexes;
    const text = indexes.length === 0
      ? 'Галактика Стресс'
      : indexes.length === 1
        ? `Сектор ${sectors[sector - 1]}`
        : `${levels[path.length - 1]} ${sector}.${path.join('.')}`;
    const children = indexes.length <= levels.length
      ? Array.from({ length: breadth }, (_, index) => branch([...indexes, index + 1]))
      : [];
    return { id, text, children };
  }

  return { root: branch(), links: [] };
}
