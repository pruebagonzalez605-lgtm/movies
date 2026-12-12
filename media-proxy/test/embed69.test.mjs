import assert from 'node:assert/strict';
import test from 'node:test';
import { handleRequest, parseEmbed69Languages } from '../src/index.js';
import { buildEmbed69Url, getProviderSandbox } from '../../src/scripts/services/external-providers.js';

test('embed69 URLs use the IMDb id, with zero-padded episodes', () => {
  assert.equal(buildEmbed69Url({ kind: 'movie' }, 'tt6751668'), 'https://embed69.org/f/tt6751668');
  assert.equal(buildEmbed69Url({ kind: 'episode', season: 1, episode: 3 }, 'tt0944947'), 'https://embed69.org/f/tt0944947-1x03');
  assert.equal(buildEmbed69Url({ kind: 'episode', season: 2, episode: 12 }, 'tt0944947'), 'https://embed69.org/f/tt0944947-2x12');
  assert.equal(buildEmbed69Url({ kind: 'movie' }, null), null);
  assert.equal(buildEmbed69Url({ kind: 'movie' }, 'tt1/../x'), null);
  assert.equal(buildEmbed69Url({ kind: 'episode', season: 1, episode: 0 }, 'tt0944947'), null);
});

test('embed69 stays sandboxed', () => {
  assert.notEqual(getProviderSandbox('https://embed69.org/f/tt6751668'), null);
});

test('embed69 languages are read from the page; a 404 page has none', () => {
  const page = '<title>Parasite | EMBED69</title><script>dataLink = [{"file_id":1,"video_language":"LAT"},{"file_id":2,"video_language":"SUB"},{"file_id":3,"video_language":"LAT"}]</script>';
  assert.deepEqual(parseEmbed69Languages(page), ['LAT', 'SUB']);
  assert.deepEqual(parseEmbed69Languages('<title>404 | EMBED69</title>"video_language":"LAT"'), []);
  assert.deepEqual(parseEmbed69Languages(''), []);
});

test('embed69-check only accepts IMDb ids', async () => {
  for (const id of ['', 'tt12', 'tt6751668/../../x', 'https://evil.example', 'tt6751668-1x1']) {
    const res = await handleRequest(new Request(`https://w.example/embed69-check?id=${encodeURIComponent(id)}`), {});
    assert.equal(res.status, 400, id);
  }
});
