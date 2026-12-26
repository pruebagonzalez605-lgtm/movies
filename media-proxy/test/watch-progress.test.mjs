import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildContinueList, continueLabel, hideFromContinue, markFinished, nextListedEpisode,
  parseContentKey, pendingKinds, readStoredMap, PROGRESS_KEY, HIDDEN_KEY,
} from '../../src/scripts/shared/watch-progress.js';

const movie = { title: 'Peli' };
const serie = { title: 'Serie', seasons: [{ season: 2, srcs: ['', ''] }, { season: 1, srcs: ['', '', ''] }] };
const list = (progress, hidden = {}) => buildContinueList({
  progress, hidden,
  findMovie: slug => (slug === 'peli' ? movie : null),
  findSerie: slug => (slug === 'serie' ? serie : undefined),
});
const labels = (...args) => list(...args).map(continueLabel);

function storage(t, initial = {}) {
  const previous = globalThis.localStorage;
  const data = new Map(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
  globalThis.localStorage = { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
  t.after(() => { globalThis.localStorage = previous; });
}

test('content keys are parsed and old URL keys are ignored', () => {
  assert.equal(parseContentKey('https://example.com/a.mp4'), null);
  assert.deepEqual(parseContentKey('series:los-s1mpson:s3:e12'),
    { kind: 'series', slug: 'los-s1mpson', season: 3, episode: 12, titleKey: 'series:los-s1mpson' });
});

test('shows one card per title, newest first, with the time left', () => {
  assert.deepEqual(labels({
    'series:serie:s1:e1': { time: 600, duration: 2400, updatedAt: 1 },
    'series:serie:s1:e2': { time: 1800, duration: 2400, updatedAt: 3 },
    'movie:peli': { time: 3600, runtime: 7200, approx: true, updatedAt: 2 },
  }), ['T1 E2 · quedan 10 min', 'Quedan unos 60 min']);
});

test('skips titles opened by mistake, removed from the catalog or finished', () => {
  assert.deepEqual(list({
    'movie:peli': { time: 20, duration: 7200, updatedAt: 1 },
    'movie:otra': { time: 900, duration: 7200, updatedAt: 1 },
    'series:serie:s2:e9': { time: 900, duration: 2400, updatedAt: 1 },
  }), []);
  assert.deepEqual(list({ 'movie:peli': { time: 7000, duration: 7200, updatedAt: 1 } }), []);
  assert.deepEqual(list({ 'movie:peli': { time: 4 * 3600, duration: 0, updatedAt: 1 } }), []);
});

test('a finished episode offers the next one, also across seasons', () => {
  assert.deepEqual(nextListedEpisode(serie, 1, 3), { season: 2, episode: 1 });
  assert.deepEqual(labels({ 'series:serie:s1:e3': { time: 2390, duration: 2400, updatedAt: 1 } }),
    ['T2 E1 · siguiente episodio']);
  assert.deepEqual(list({ 'series:serie:s2:e2': { time: 2390, duration: 2400, updatedAt: 1 } }), []);
});

test('unknown duration shows no invented time', () => {
  const [entry] = list({ 'movie:peli': { time: 900, duration: 0, approx: true, updatedAt: 1 } });
  assert.equal(entry.ratio, null);
  assert.equal(continueLabel(entry), 'Empezada');
});

test('a removed title returns only when it is watched again', t => {
  const saved = { 'movie:peli': { time: 900, duration: 7200, updatedAt: 100 } };
  storage(t, { [PROGRESS_KEY]: saved });
  hideFromContinue('movie:peli', 200);
  const hidden = readStoredMap(HIDDEN_KEY);
  assert.deepEqual(readStoredMap(PROGRESS_KEY), saved);
  assert.deepEqual(pendingKinds(saved, hidden), { any: false, series: false });
  assert.equal(list({ 'movie:peli': { ...saved['movie:peli'], updatedAt: 300 } }, hidden).length, 1);
});

test('ending an episode queues the next one and ending the last removes the series', t => {
  storage(t, { [PROGRESS_KEY]: { 'series:serie:s1:e1': { time: 900, duration: 2400, updatedAt: 1 } } });
  markFinished('series:serie:s1:e2', { seasonNumber: 1, episodeNumber: 3 }, 500);
  const read = () => labels(readStoredMap(PROGRESS_KEY), readStoredMap(HIDDEN_KEY));
  assert.deepEqual(read(), ['T1 E3 · siguiente episodio']);
  markFinished('series:serie:s2:e2', null, 600);
  assert.deepEqual(read(), []);
});

test('a broken stored value does not break the page', t => {
  storage(t);
  globalThis.localStorage.setItem(PROGRESS_KEY, '{oops');
  assert.deepEqual(readStoredMap(PROGRESS_KEY), {});
});
