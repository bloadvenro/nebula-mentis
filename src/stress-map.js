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

  const links = sectors.flatMap((_, index) => {
    const sector = index + 1;
    const next = (index + 1) % sectors.length + 1;
    return [
      { from: `test-${sector}-1-1-1-1`, to: `test-${next}-4-4-4-4`, label: 'Передаёт данные' },
      ...Array.from({ length: 5 }, (_, offset) => {
        const station = `test-${sector}-${Math.floor(offset / breadth) + 1}-1-${offset % breadth + 1}`;
        return { from: `${station}-1`, to: `${station}-4`, label: 'Сверяет сигнал' };
      }),
    ];
  });
  return { root: branch(), links };
}
