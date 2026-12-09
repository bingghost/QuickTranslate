import assert from 'node:assert/strict';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { launch } from 'puppeteer-core';

test('Chrome 划词、右键整页、滚动队列与导航隔离', { timeout: 30_000 }, async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'huayue-selection-'));
  const server = createServer((_, response) => response.end(`
    <!doctype html><html lang="en"><p id="word">Browser</p>
    <p id="sentence">A second sentence<br>continues on another line.</p></html>`));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/`;

  let chrome;
  try {
    await cp(resolve('extension/.output/chrome-mv3'), fixture, { recursive: true });
    const manifestPath = join(fixture, 'manifest.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    // Temporary browser fixture: capture menu registration and supply a deterministic model.
    // The production message handler, script injection, clipboard and card remain intact.
    const workerPath = join(fixture, manifest.background.service_worker);
    const bundle = await readFile(workerPath, 'utf8');
    await writeFile(workerPath, `
      const realAddListener = chrome.contextMenus.onClicked.addListener.bind(chrome.contextMenus.onClicked);
      chrome.contextMenus.onClicked.addListener = (listener) => {
        globalThis.testMenuClick = listener;
        realAddListener(listener);
      };
      globalThis.testCloud = { requests: [], disconnected: 0 };
      chrome.runtime.connectNative = () => {
        let handle;
        let timer;
        let translating = false;
        return {
          onMessage: { addListener(listener) { handle = listener; } },
          onDisconnect: { addListener() {} },
          postMessage({ version, requestId, operation, provider, texts }) {
            const reply = ({ ok: true, version, requestId });
            if (operation === 'hello') {
              queueMicrotask(() => handle(reply));
              return;
            }
            translating = true;
            testCloud.requests.push({ provider, texts });
            const code = testCloud.error;
            timer = setTimeout(() => {
              translating = false;
              handle(code ? { ...reply, ok: false, code } : { ...reply, translations: texts.map(() => '来自所选服务。') });
            }, testCloud.delay ?? 0);
          },
          disconnect() {
            if (translating) testCloud.disconnected += 1;
            clearTimeout(timer);
          },
        };
      };
      // Unavailable until a case sets testDetections, so earlier cases use chrome.i18n.
      globalThis.LanguageDetector = {
        async availability() { return globalThis.testDetections ? 'available' : 'unavailable'; },
        async create() { return { async detect(text) { return globalThis.testDetections[text] ?? []; } }; },
      };
      globalThis.Translator = {
        async availability() { return 'available'; },
        async create({ sourceLanguage, targetLanguage }) {
          (globalThis.testPairs ??= []).push(sourceLanguage + '>' + targetLanguage);
          return {
            async translate(text) {
              (globalThis.testInputs ??= []).push(text);
              if (text === 'Browser' && globalThis.testDelay) {
                globalThis.testSlowStarted = true;
                await new Promise((resolve) => setTimeout(resolve, 400));
              }
              if (text.startsWith('Retry this') && !globalThis.testFailed) {
                globalThis.testFailed = true;
                throw Error('Temporary failure');
              }
              if (text.startsWith('Slow navigation')) {
                await new Promise((resolve) => setTimeout(resolve, 400));
              }
              if (text.startsWith('Updated original')) return '新的原文已翻译。';
              return text === 'Browser' ? '浏览器' : '第二句话跨行继续。';
            },
            destroy() {},
          };
        },
      };
      ${bundle}`);
    chrome = await launch({
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
      headless: true, pipe: true, enableExtensions: true,
      args: ['--no-proxy-server', '--host-resolver-rules=MAP huayue-http.test 127.0.0.1'],
    });
    const extension = await chrome.installExtension(fixture);
    const page = await chrome.newPage();
    page.setDefaultTimeout(5_000);
    await page.goto(url);
    await page.browserContext().overridePermissions(url, ['clipboard-read', 'clipboard-sanitized-write']);
    const target = await chrome.waitForTarget((candidate) => candidate.type() === 'service_worker'
      && candidate.url().startsWith(`chrome-extension://${extension.id}/`));
    const worker = await target.worker();

    async function selectAndClick(id, delay = false) {
      const text = await page.$eval(`#${id}`, (node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        return selection.toString();
      });
      if (id === 'sentence') assert.match(text, /\n/);
      await worker.evaluate(async ({ text, url, delay }) => {
        globalThis.testDelay = delay;
        const [tab] = await chrome.tabs.query({ url });
        globalThis.testMenuClick({ menuItemId: 'translate-selection', selectionText: text, pageUrl: url }, tab);
      }, { text, url: page.url(), delay });
    }

    await selectAndClick('word');
    await page.waitForFunction(() => document.querySelector('#huayue-selection')?.shadowRoot
      ?.querySelector('#result').textContent === '浏览器');
    await page.click('#huayue-selection >>> #copy');
    await page.waitForFunction(() => document.querySelector('#huayue-selection')?.shadowRoot
      ?.querySelector('#copy').textContent === '已复制');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '浏览器');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#huayue-selection'));

    // 中文网页里的英文单词：周围文字和网页语言都是中文，仍应翻译而不是原样返回。
    await page.evaluate(() => {
      document.documentElement.lang = 'zh-CN';
      document.querySelector('#word').innerHTML = '这里显示账户的每月额度和下次重置时间，<span id="inline">Browser</span> 是组织名称的一部分。';
    });
    await selectAndClick('inline');
    await page.waitForFunction(() => document.querySelector('#huayue-selection')?.shadowRoot
      ?.querySelector('#result').textContent === '浏览器');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#huayue-selection'));

    // 有 LanguageDetector 时用它的排序：可信的短词直接采用，罗马化的候选（ar-Latn）按原本文字跳过。
    await worker.evaluate(() => {
      globalThis.testPairs = [];
      globalThis.testDetections = {
        Danke: [{ detectedLanguage: 'de', confidence: 0.74 }],
        Org: [{ detectedLanguage: 'ar-Latn', confidence: 0.37 }, { detectedLanguage: 'fr', confidence: 0.26 }],
      };
    });
    for (const word of ['Danke', 'Org']) {
      await page.$eval('#inline', (node, word) => { node.textContent = word; }, word);
      await selectAndClick('inline');
      await page.waitForFunction(() => document.querySelector('#huayue-selection')?.shadowRoot
        ?.querySelector('#copy').hidden === false);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('#huayue-selection'));
    }
    assert.deepEqual(await worker.evaluate(() => globalThis.testPairs), ['de>zh', 'fr>zh']);
    await worker.evaluate(() => { globalThis.testDetections = {}; });
    await page.evaluate(() => {
      document.documentElement.lang = 'en';
      document.querySelector('#word').textContent = 'Browser';
    });

    await selectAndClick('word', true);
    await page.waitForFunction(() => document.querySelector('#huayue-selection')?.shadowRoot
      ?.querySelector('#result').textContent === '正在翻译…');
    for (let index = 0; index < 20 && !await worker.evaluate(() => globalThis.testSlowStarted); index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    assert.equal(await worker.evaluate(() => globalThis.testSlowStarted), true);
    await selectAndClick('sentence');
    await page.waitForFunction(() => document.querySelector('#huayue-selection')?.shadowRoot
      ?.querySelector('#result').textContent === '第二句话跨行继续。');
    await new Promise((resolve) => setTimeout(resolve, 450));
    assert.equal(await page.$eval('#huayue-selection >>> #result', (node) => node.textContent), '第二句话跨行继续。');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#huayue-selection'));

    await worker.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url });
      globalThis.testMenuClick({ menuItemId: 'translate-selection', selectionText: 'Restricted sample', pageUrl: 'chrome://extensions' }, tab);
    }, url);
    const options = await (await chrome.waitForTarget((candidate) => candidate.url().startsWith(
      `chrome-extension://${extension.id}/options.html`,
    ))).asPage();
    await options.waitForFunction(() => !document.querySelector('#selection-notice').hidden);
    assert.equal(await options.$eval('#source-text', (node) => node.value), 'Restricted sample');
    assert.match(await options.$eval('#selection-notice', (node) => node.textContent), /限制/);
    assert.equal(new URL(options.url()).hash, '');
    await page.bringToFront();

    await worker.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url });
      globalThis.testMenuClick({ menuItemId: 'translate-page', pageUrl: url }, tab);
    }, url);
    await page.waitForSelector('#sentence [data-huayue-translation]');
    assert.equal(await page.$eval('#sentence [data-huayue-translation]', (node) => node.textContent), '第二句话跨行继续。');
    assert.ok(await worker.evaluate(() => globalThis.testInputs.includes('A second sentence continues on another line.')));

    async function pageCommand(type, extras = {}) {
      return worker.evaluate(async ({ url, type, extras }) => {
        const [tab] = await chrome.tabs.query({ url });
        return chrome.tabs.sendMessage(tab.id, { type, ...extras }, { frameId: 0 });
      }, { url, type, extras });
    }
    async function startPage() {
      await worker.evaluate(async (url) => {
        const [tab] = await chrome.tabs.query({ url });
        globalThis.testMenuClick({ menuItemId: 'translate-page', pageUrl: url }, tab);
      }, page.url());
    }

    await pageCommand('page:restore');
    await page.evaluate(() => {
      document.body.innerHTML = '<main><p id="filtered">Visible <span style="display:none">private hidden text</span>'
        + 'sentence <span style="visibility:hidden">more hidden text</span><br>after a break.</p>'
        + '<section style="opacity:0"><p>Another hidden paragraph.</p></section></main>';
    });
    await worker.evaluate(() => { globalThis.testInputs = []; });
    await startPage();
    await page.waitForSelector('#filtered [data-huayue-translation]');
    assert.deepEqual(await worker.evaluate(() => globalThis.testInputs), ['Visible sentence after a break.']);
    await page.evaluate(() => history.pushState({}, '', '/history-only'));
    await page.waitForSelector('#filtered [data-huayue-translation]', { hidden: true });
    await page.evaluate(() => history.replaceState({}, '', '/'));
    await worker.evaluate(() => chrome.storage.local.set({
      translationPreferences: { engine: 'mymemory', targetLanguage: 'zh' },
    }));
    await startPage();
    let shortOnly;
    for (let index = 0; index < 25 && !shortOnly?.error?.includes('短句'); index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      shortOnly = await pageCommand('page:status');
    }
    assert.match(shortOnly.error, /短句/);
    await page.evaluate(() => document.querySelector('main').append(document.createElement('p')));
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.match((await pageCommand('page:status')).error, /短句/);
    await worker.evaluate(() => chrome.storage.local.remove('translationPreferences'));
    await pageCommand('page:restore');

    await page.evaluate(() => {
      document.body.innerHTML = `
        <main><p id="first">Visible text should be translated before very distant text.</p>
        <p id="repeat">Visible text should be translated before very distant text.</p>
        <div id="post"><span>A post built from </span><a href="#topic"><span>nested spans</span></a><span> has no paragraph tag.</span>
          <div id="meta"><span>Posted earlier today by the author</span></div>
          <div id="label"><span>4.9M Views</span> <a href="#tag">#Sample</a></div></div>
        <div id="menu"><a href="#a">Latest stories today</a> | <a href="#b">Past front pages</a> | <a href="#c">Newest comments here</a></div>
        <div id="paragraphs" style="white-space:pre-wrap"><span>The opening paragraph of a post.

The closing paragraph
of the same post.

example.com/sample/path</span></div>
        <div style="height:24px"><h2 id="bar" style="margin:0;font-size:16px;line-height:24px">Post</h2></div>
        <noscript><p>Enable scripts to read this sample page.</p></noscript>
        <div style="height:3500px"></div>
        <p id="far">Distant paragraph becomes visible only after scrolling.</p></main>`;
    });
    await worker.evaluate(() => { globalThis.testInputs = []; });
    await startPage();
    await page.waitForSelector('#first [data-huayue-translation]');
    await page.waitForSelector('#repeat [data-huayue-translation]');
    await page.waitForSelector('#post > [data-huayue-translation]');
    await page.waitForSelector('#meta > [data-huayue-translation]');
    assert.deepEqual((await worker.evaluate(() => globalThis.testInputs)).sort(), [
      'A post built from nested spans has no paragraph tag.', 'Post', 'Posted earlier today by the author',
      'The closing paragraph of the same post.', 'The opening paragraph of a post.',
      'Visible text should be translated before very distant text.',
    ]);
    assert.equal(await page.$eval('#paragraphs > [data-huayue-translation]', (line) => line.textContent),
      '第二句话跨行继续。\n\n第二句话跨行继续。\n\nexample.com/sample/path');
    assert.equal(await page.$('#label [data-huayue-translation]'), null);
    assert.equal(await page.$('#menu [data-huayue-translation]'), null);
    assert.equal(await page.$eval('#bar [data-huayue-translation]', (line) => getComputedStyle(line).display), 'inline');
    assert.equal(await page.$eval('#post > [data-huayue-translation]', (line) => getComputedStyle(line).display), 'block');
    assert.equal(await page.$('#far [data-huayue-translation]'), null);

    await pageCommand('page:pause');
    await page.evaluate(() => {
      document.querySelector('#far').scrollIntoView();
      const main = document.querySelector('main');
      main.insertAdjacentHTML('beforeend', '<p id="temporary">Retry this paragraph once.</p><p id="long"></p>');
      document.querySelector('#long').textContent = Array.from({ length: 100 }, (_, index) => `Long paragraph sentence ${index} to divide into safe batches.`).join(' ');
    });
    await new Promise((resolve) => setTimeout(resolve, 160));
    assert.equal(await worker.evaluate(() => globalThis.testInputs.length), 6);
    await pageCommand('page:resume');
    await page.waitForSelector('#far [data-huayue-translation]');
    await page.waitForSelector('#long [data-huayue-translation]');
    assert.equal(await page.$('#temporary [data-huayue-translation]'), null);
    const long = (await worker.evaluate(() => globalThis.testInputs)).filter((input) => input.includes('Long paragraph'));
    assert.ok(long.length > 1 && long.every((input) => input.length <= 2_000));
    await pageCommand('page:retry');
    await page.waitForSelector('#temporary [data-huayue-translation]');
    assert.equal((await worker.evaluate(() => globalThis.testInputs)).filter((input) => input.startsWith('Distant')).length, 1);

    await pageCommand('page:mode', { mode: 'translation' });
    assert.match(await page.$eval('#far', (node) => node.textContent), /跨行继续/);
    // Translation only also replaces a block made of several elements, and keeps those elements.
    assert.equal(await page.$('#post > [data-huayue-translation]'), null);
    assert.deepEqual(await page.$eval('#post', (post) => [post.children[0].textContent, post.children[1].textContent, post.children[2].textContent]),
      ['第二句话跨行继续。', '', '']);
    assert.equal(await page.$eval('#paragraphs', (node) => node.textContent),
      '第二句话跨行继续。\n\n第二句话跨行继续。\n\nexample.com/sample/path');
    await page.evaluate(() => {
      const far = document.querySelector('#far');
      far.textContent = 'Updated original text after switching presentation modes.';
      far.scrollIntoView({ block: 'center' });
    });
    await page.waitForFunction(() => document.querySelector('#far').textContent === '新的原文已翻译。', { polling: 50 });
    const spacingEdit = '  Updated  original text after switching presentation modes.  ';
    await page.$eval('#far', (node, raw) => { node.firstChild.data = raw; }, spacingEdit);
    await page.waitForFunction(() => document.querySelector('#far').textContent === '新的原文已翻译。', { polling: 50 });
    await pageCommand('page:restore');
    assert.equal(await page.$eval('#far', (node) => node.textContent), spacingEdit);
    assert.equal(await page.$eval('#post', (post) => post.children[0].textContent + post.children[1].textContent + post.children[2].textContent),
      'A post built from nested spans has no paragraph tag.');
    // The display mode saved for a site applies from the start of its next translation.
    await worker.evaluate((key) => chrome.storage.local.set({ [key]: 'translation' }), 'page-mode:' + new URL(url).origin);
    await startPage();
    await page.waitForFunction(() => document.querySelector('#far').textContent === '新的原文已翻译。', { polling: 50 });
    assert.equal((await pageCommand('page:status')).mode, 'translation');
    await pageCommand('page:restore');
    await worker.evaluate((key) => chrome.storage.local.remove(key), 'page-mode:' + new URL(url).origin);

    await page.evaluate(() => {
      document.body.innerHTML = '<p id="slow">Slow navigation changes this page in the middle of translation.</p>';
      scrollTo(0, 0);
    });
    await startPage();
    for (let index = 0; index < 25 && !await worker.evaluate(() =>
      globalThis.testInputs.some((input) => input.startsWith('Slow navigation'))); index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.ok(await worker.evaluate(() => globalThis.testInputs.some((input) => input.startsWith('Slow navigation'))));
    await page.evaluate(() => {
      history.pushState({}, '', '/new-document');
      document.body.innerHTML = '<p id="fresh">This new route must keep its own content.</p>';
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(await page.$eval('#fresh', (node) => node.textContent), 'This new route must keep its own content.');
    assert.equal(await page.$('[data-huayue-translation]'), null);

    await worker.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url: url + 'new-document' });
      globalThis.testMenuClick({ menuItemId: 'translate-selection', pageUrl: url, selectionText: 'Browser' }, tab);
      globalThis.testMenuClick({ menuItemId: 'translate-page', pageUrl: url }, tab);
    }, url);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(await page.$('#huayue-selection'), null);
    assert.equal(await page.$('[data-huayue-translation]'), null);

    await page.goto(url);
    await page.evaluate(() => {
      document.body.innerHTML = '<main><p id="cloud-ready">This first paragraph will be kept after a later error.</p></main>';
    });
    await worker.evaluate(() => chrome.storage.local.set({
      translationPreferences: { engine: 'openai', targetLanguage: 'zh' },
      'official-provider:openai': { consent: true, model: 'test-model' },
    }));
    const localCalls = await worker.evaluate(() => globalThis.testInputs.length);
    await startPage();
    await page.waitForSelector('#cloud-ready [data-huayue-translation]');
    for (const [id, code, label] of [['rate', 'RATE_LIMITED', '请求频率'], ['network', 'NETWORK', '检查网络']]) {
      await worker.evaluate((code) => { globalThis.testCloud.error = code; }, code);
      await page.evaluate((id) => {
        const p = document.createElement('p');
        p.id = id;
        p.textContent = 'Original content to keep after this simulated ' + id + ' error.';
        document.querySelector('main').append(p);
      }, id);
      let status;
      for (let index = 0; index < 25 && !status?.error?.includes(label); index += 1) {
        await new Promise((resolve) => setTimeout(resolve, 30));
        status = await pageCommand('page:status');
      }
      assert.equal(status.phase, 'failed');
      assert.ok(status.error.includes(label));
      assert.equal(await page.$eval('#cloud-ready [data-huayue-translation]', (node) => node.textContent), '来自所选服务。');
      assert.equal(await page.$eval('#' + id, (node) => node.textContent), `Original content to keep after this simulated ${id} error.`);
      await worker.evaluate(() => { globalThis.testCloud.error = undefined; });
      await pageCommand('page:retry');
      await page.waitForSelector(`#${id} [data-huayue-translation]`);
    }
    await worker.evaluate(() => { globalThis.testCloud.delay = 700; });
    await page.evaluate(() => document.querySelector('main').insertAdjacentHTML('beforeend',
      '<p id="cloud-slow">The final paragraph stays original after cancellation.</p>'));
    const slowSent = () => worker.evaluate(() =>
      globalThis.testCloud.requests.some(({ texts }) => texts.some((text) => text.startsWith('The final paragraph'))));
    for (let index = 0; index < 25 && !await slowSent(); index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    assert.ok(await slowSent());
    await pageCommand('page:restore');
    await new Promise((resolve) => setTimeout(resolve, 750));
    assert.equal(await page.$('[data-huayue-translation]'), null);
    assert.equal(await page.$eval('#cloud-slow', (node) => node.textContent), 'The final paragraph stays original after cancellation.');
    assert.equal(await worker.evaluate(() => globalThis.testCloud.disconnected), 1);
    const previousCalls = await worker.evaluate(() => globalThis.testCloud.requests.length);
    await selectAndClick('cloud-ready');
    for (let index = 0; index < 25 && await worker.evaluate(() => globalThis.testCloud.requests.length) === previousCalls; index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(await worker.evaluate(() => globalThis.testCloud.requests.length), previousCalls + 1);
    await page.evaluate(() => history.pushState({}, '', '/selection-route'));
    await page.waitForSelector('#huayue-selection', { hidden: true });
    await new Promise((resolve) => setTimeout(resolve, 750));
    assert.equal(await worker.evaluate(() => globalThis.testCloud.disconnected), 2);
    assert.ok(await worker.evaluate(() => globalThis.testCloud.requests.every(({ provider }) => provider === 'openai')));
    assert.equal(await worker.evaluate(() => globalThis.testInputs.length), localCalls);

    await worker.evaluate(() => chrome.storage.local.remove('translationPreferences'));
    await page.goto(url.replace('127.0.0.1', 'huayue-http.test'));
    assert.equal(await page.evaluate(() => isSecureContext), false);
    await selectAndClick('word');
    await page.waitForFunction(() => document.querySelector('#huayue-selection')?.shadowRoot
      ?.querySelector('#result').textContent === '浏览器');
    await startPage();
    await page.waitForSelector('#word [data-huayue-translation]');

    // Reloading the extension orphans its scripts in the open page. They stand down without throwing.
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await worker.evaluate(() => chrome.runtime.reload()).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 500));
    await page.evaluate(() => document.body.append(Object.assign(document.createElement('p'), { textContent: 'A paragraph added after the reload.' })));
    await page.waitForSelector('[data-huayue-translation]', { hidden: true });
    await page.click('#sentence', { count: 3 });
    await page.waitForSelector('#huayue-selection', { hidden: true });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(errors, []);
  } finally {
    await chrome?.close();
    server.close();
    await rm(fixture, { recursive: true, force: true, maxRetries: 3 });
  }
});
