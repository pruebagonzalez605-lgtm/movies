import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { getProviderSandbox, withProviderAutoplay, withYoutubeCaptionsOff, YOUTUBE_EMBED_ORIGIN, TMDB_EMBED_PROVIDERS } from '../../src/scripts/services/external-providers.js';
import { createControlsVisibility } from '../../src/scripts/tv/controls-visibility.js';

test('autoplay is added only on the exact YouTube and ok.ru player routes', () => {
  assert.equal(withProviderAutoplay('https://www.youtube-nocookie.com/embed/8HgoIk9IEok'),
    'https://www.youtube-nocookie.com/embed/8HgoIk9IEok?autoplay=1');
  assert.equal(withProviderAutoplay('https://ok.ru/videoembed/4687177583215'),
    'https://ok.ru/videoembed/4687177583215?autoplay=1');
  for (const url of [
    'https://www.youtube-nocookie.com/embed/8HgoIk9IEok?start=5',
    'https://www.youtube.com/embed/8HgoIk9IEok',
    'https://www.youtube-nocookie.com.evil.example/embed/8HgoIk9IEok',
    'https://ok.ru/video/4687177583215',
    'https://uqload.vc/embed-sqrhd1ur7mz8.html',
    'https://vimeos.net/embed-z50jtvukbfiq.html',
    'https://vidsrc.to/embed/movie/57214',
    'not a url',
  ]) assert.equal(withProviderAutoplay(url), url, url);
});

test('on TV the iframe gets autoplay but keeps the sandbox decided from the original URL', () => {
  const source = readFileSync(new URL('../../src/scripts/player-page.js', import.meta.url), 'utf8');
  const start = source.indexOf('function mountExternalCandidate(');
  const mountSource = source.slice(start, source.indexOf('function showUnavailablePlayerMessage', start));
  for (const [url, expected, sandboxed] of [
    ['https://www.youtube-nocookie.com/embed/8HgoIk9IEok', 'https://www.youtube-nocookie.com/embed/8HgoIk9IEok?autoplay=1&cc_load_policy=0&enablejsapi=1&origin=https%3A%2F%2Fcolevana.com', false],
    ['https://ok.ru/videoembed/4687177583215', 'https://ok.ru/videoembed/4687177583215?autoplay=1', false],
    ['https://uqload.vc/embed-sqrhd1ur7mz8.html', 'https://uqload.vc/embed-sqrhd1ur7mz8.html', true],
  ]) {
    const attributes = new Map();
    const iframe = { style: {}, setAttribute: (key, value) => attributes.set(key, value) };
    const tvControls = { hidden: false };
    let shown = 0;
    const silenced = [];
    const context = vm.createContext({
      getProviderSandbox, withProviderAutoplay, withYoutubeCaptionsOff, YOUTUBE_EMBED_ORIGIN, isTvDevice: () => true,
      window: { location: { origin: 'https://colevana.com' } }, silenceYoutubeCaptions: (frame) => { silenced.push(frame.src); }, TMDB_EMBED_PROVIDERS, URL,
      state: { tvExternalVisibility: { show: () => { shown += 1; } } }, dom: { tvControls }, document: { createElement: () => iframe },
      stopExternalTracking() {}, removeAudioTrackSelector() {}, destroyPlayerUi() {},
      restoreMediaSlotOverlays() {}, bindExternalPlaybackTracking() {}, showExternalProviderNotice() {}, showExternalRetryLink() {},
    });
    vm.runInContext(mountSource, context);
    assert.equal(context.mountExternalCandidate({ style: {}, replaceChildren() {} }, { url, iframeEligible: true }), true);
    assert.equal(iframe.src, expected);
    assert.equal(attributes.has('sandbox'), sandboxed, url);
    assert.equal(tvControls.hidden, true, 'the own-video buttons never sit on top of an iframe');
    assert.equal(shown, 1, 'the external buttons start visible and then hide by themselves');
    assert.equal(silenced.length, url.includes('youtube') ? 1 : 0, 'only YouTube gets the captions-off command');
  }
});

test('controls visibility calls onHide once it really hides', () => {
  const classes = new Set();
  const slot = { classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
    ownerDocument: { activeElement: null }, contains: () => false };
  let hidden = 0;
  const visibility = createControlsVisibility({ slot, getVideo: () => null, getPlayer: () => null,
    isBlocked: () => false, onHide: () => { hidden += 1; }, setTimer: () => 1, clearTimer() {} });
  visibility.show();
  assert.equal(visibility.hide(), true);
  assert.equal(visibility.hide(), false);
  assert.equal(hidden, 1);
});

test('YouTube captions are turned off only on the exact embed route', () => {
  assert.equal(withYoutubeCaptionsOff('https://www.youtube-nocookie.com/embed/0zPdKJKAKjM', 'https://colevana.com'),
    'https://www.youtube-nocookie.com/embed/0zPdKJKAKjM?cc_load_policy=0&enablejsapi=1&origin=https%3A%2F%2Fcolevana.com');
  assert.equal(withYoutubeCaptionsOff('https://www.youtube-nocookie.com/embed/0zPdKJKAKjM', 'http://localhost:5500'),
    'https://www.youtube-nocookie.com/embed/0zPdKJKAKjM?cc_load_policy=0&enablejsapi=1');
  assert.equal(YOUTUBE_EMBED_ORIGIN, 'https://www.youtube-nocookie.com');
  for (const url of ['https://www.youtube-nocookie.com/embed/0zPdKJKAKjM?start=5', 'https://www.youtube.com/embed/0zPdKJKAKjM',
    'https://ok.ru/videoembed/4687177583215', 'https://www.youtube-nocookie.com/watch?v=0zPdKJKAKjM'])
    assert.equal(withYoutubeCaptionsOff(url, 'https://colevana.com'), url, url);
  assert.equal(getProviderSandbox('https://www.youtube-nocookie.com/embed/0zPdKJKAKjM'), null);
});

test('OK on an external player asks the APK for one tap at the iframe centre and takes focus back', () => {
  const source = readFileSync(new URL('../../src/scripts/player-page.js', import.meta.url), 'utf8');
  const start = source.indexOf('function tapExternalPlayer(');
  const fnSource = source.slice(start, source.indexOf('// El módulo de subtítulos de YouTube', start));
  const timers = [];
  const iframe = { getBoundingClientRect: () => ({ left: 0, top: 100, width: 1600, height: 800 }), blurred: 0, blur() { this.blurred += 1; } };
  const posted = [];
  const document = { activeElement: iframe };
  const window = { innerWidth: 1600, innerHeight: 1000, ColevanaTap: { postMessage: (m) => posted.push(JSON.parse(m)) },
    setTimeout: (fn) => timers.push(fn), focus() {} };
  const context = vm.createContext({ window, document, dom: { mediaSlot: { querySelector: () => iframe } }, JSON });
  vm.runInContext(fnSource, context);
  assert.equal(context.tapExternalPlayer(), true);
  assert.deepEqual(posted, [{ x: 0.5, y: 0.5 }]);
  timers.forEach((fn) => fn());
  assert.equal(iframe.blurred >= 1, true);
  delete window.ColevanaTap;
  assert.equal(context.tapExternalPlayer(), false, 'old APKs and browsers do nothing');
});
