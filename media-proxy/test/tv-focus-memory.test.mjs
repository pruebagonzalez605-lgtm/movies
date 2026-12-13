import test from 'node:test';
import assert from 'node:assert/strict';
import { createLaunchMemory, createRowMemory } from '../../src/scripts/tv/focus-memory.js';

// Elementos minimos: una fila contiene tarjetas; closest() sube hasta la fila.
function makeRow(name) {
  const cards = [];
  const row = { name, contains: (el) => cards.includes(el) };
  const card = (href, { inCard = true } = {}) => {
    const el = {
      href,
      getAttribute: (attr) => (attr === 'href' ? href : null),
      closest: (selector) => {
        if (selector === '.home-rail .catalog-grid') return row;
        if (selector.includes('.catalog-card')) return inCard ? el : null;
        return null;
      },
    };
    cards.push(el);
    return el;
  };
  return { row, card };
}

function memoryStorage() {
  const data = new Map();
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
}

test('al volver a una fila con arriba/abajo, el foco cae en la ultima tarjeta de esa fila', () => {
  const memory = createRowMemory('.home-rail .catalog-grid');
  const movies = makeRow('movies');
  const series = makeRow('series');
  const [m1, , m3] = [movies.card('a'), movies.card('b'), movies.card('c')];
  const [s1] = [series.card('x'), series.card('y')];

  memory.remember(m3);
  assert.equal(memory.resolve(s1, m1), m3, 'vuelve a la tarjeta recordada');
  assert.equal(memory.resolve(m3, m1), m1, 'dentro de la misma fila no cambia');
  assert.equal(memory.resolve(m1, s1), s1, 'una fila sin memoria usa la propuesta');
  assert.equal(memory.resolve(s1, m1, () => false), m1, 'si la recordada ya no se ve, usa la propuesta');
});

test('el enlace abierto se recuerda por pagina y distingue hero de tarjeta', () => {
  const storage = memoryStorage();
  let page = '/index.html';
  const memory = createLaunchMemory(storage, () => page);
  const row = makeRow('movies');
  const heroPlay = row.card('./player.html?id=1', { inCard: false });
  const card = row.card('./player.html?id=1');
  const other = row.card('./player.html?id=2');

  assert.equal(memory.has(), false);
  memory.save(card);
  assert.equal(memory.has(), true);
  assert.equal(memory.find([heroPlay, card, other]), card, 'prefiere la tarjeta aunque el hero vaya antes');
  memory.save(heroPlay);
  assert.equal(memory.find([heroPlay, card, other]), heroPlay);

  page = '/series.html?item=lupin';
  assert.equal(memory.has(), false, 'otra pagina tiene su propia memoria');
  assert.equal(memory.find([card]), null);
});

test('la memoria de pagina tolera almacenamiento roto', () => {
  const broken = { getItem: () => '{no json', setItem: () => { throw new Error('quota'); }, removeItem: () => { throw new Error('x'); } };
  const memory = createLaunchMemory(broken, '/index.html');
  const { card } = makeRow('r');
  assert.doesNotThrow(() => memory.save(card('./a')));
  assert.equal(memory.has(), false);
  assert.equal(memory.find([]), null);
  assert.doesNotThrow(() => memory.clear());
});
