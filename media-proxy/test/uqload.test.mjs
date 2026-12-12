import assert from 'node:assert/strict';
import test from 'node:test';
import { extractCleanStreamsFromHtml, stripAdSegmentsFromPlaylist } from '../src/index.js';
import { getProviderSandbox } from '../../src/scripts/services/external-providers.js';

test('hosts that merely contain "load." are not taken for ads; real ad hosts still are', () => {
  const m3u8 = 'https://strm5.uqload.vc/hls2/04/02047/abc_n/master.m3u8?t=x';
  assert.deepEqual(extractCleanStreamsFromHtml(`{file:"${m3u8}"}`, 'https://example.com/'), [m3u8]);
  const playlist = '#EXTM3U\n#EXTINF:5,\nhttps://cdn.download.example/seg-1.ts\n';
  assert.equal(stripAdSegmentsFromPlaylist(playlist, m3u8).removedCount, 0);
  assert.deepEqual(extractCleanStreamsFromHtml('{"file":"https://ads.example.com/x.m3u8"}', 'https://example.com/'), []);
});

test('only the uqload player route loads unsandboxed', () => {
  assert.equal(getProviderSandbox('https://uqload.vc/embed-sqrhd1ur7mz8.html'), null);
  for (const url of [
    'https://uqload.vc/sqrhd1ur7mz8.html',
    'https://uqload.vc/embed-sqrhd1ur7mz8.html?r=https://evil.example',
    'https://uqload.vc.evil.example/embed-sqrhd1ur7mz8.html',
    'https://uqload.co/embed-sqrhd1ur7mz8.html',
    'http://uqload.vc/embed-sqrhd1ur7mz8.html',
  ]) assert.notEqual(getProviderSandbox(url), null, url);
});

test('only the youtube-nocookie embed route loads unsandboxed', () => {
  assert.equal(getProviderSandbox('https://www.youtube-nocookie.com/embed/vRNoafBrfZ4'), null);
  for (const url of [
    'https://www.youtube-nocookie.com/embed/vRNoafBrfZ4?autoplay=1&list=x',
    'https://www.youtube.com/embed/vRNoafBrfZ4',
    'https://www.youtube-nocookie.com/watch?v=vRNoafBrfZ4',
    'https://www.youtube-nocookie.com.evil.example/embed/vRNoafBrfZ4',
  ]) assert.notEqual(getProviderSandbox(url), null, url);
});
