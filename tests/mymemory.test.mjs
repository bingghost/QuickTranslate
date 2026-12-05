import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memoryTranslate } from '../extension/translation/mymemory.ts';

const pair = { sourceLanguage: 'en', targetLanguage: 'zh' };

test('MyMemory 只发送短句及语言对，正确解析业务响应', async () => {
  const result = await memoryTranslate('Hello', pair, { request: async (url, options) => {
    assert.equal(url.origin, 'https://api.mymemory.translated.net');
    assert.equal(url.pathname, '/get');
    assert.equal(url.searchParams.get('q'), 'Hello');
    assert.equal(url.searchParams.get('langpair'), 'en|zh-CN');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    return Response.json({ responseStatus: 200, responseData: { translatedText: '你好' } });
  } });
  assert.deepEqual(result, { ok: true, translations: ['你好'] });
});

test('MyMemory 拦截超长 UTF-8 文本，并分别处理额度和断网', async () => {
  const blocked = await memoryTranslate('汉'.repeat(167), pair, { request: async () => assert.fail('Oversize text left the browser.') });
  assert.equal(blocked.code, 'INPUT_TOO_LARGE');
  const result = await memoryTranslate('Hello', pair, { request: async () => Response.json({ quotaFinished: true }) });
  assert.equal(result.code, 'QUOTA_EXCEEDED');
  const limited = await memoryTranslate('Hello', pair, { request: async () => new Response('', { status: 429 }) });
  assert.equal(limited.code, 'RATE_LIMITED');
  const offline = await memoryTranslate('Hello', pair, { request: async () => { throw new TypeError('Network failure'); } });
  assert.equal(offline.code, 'NETWORK');
});
