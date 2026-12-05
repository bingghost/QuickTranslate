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
    manifest.host_permissions = ['http://127.0.0.1/*'];
    await writeFile(manifestPath, JSON.stringify(manifest));
    const workerPath = join(fixture, manifest.background.service_worker);
    const bundle = await readFile(workerPath, 'utf8');
    await writeFile(workerPath, `
      const realAddListener = chrome.contextMenus.onClicked.addListener.bind(chrome.contextMenus.onClicked);
      chrome.contextMenus.onClicked.addListener = (listener) => {
        globalThis.testMenuClick = listener;
        realAddListener(listener);
      };
      globalThis.Translator = {
        async availability() { return 'available'; },
        async create() {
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
      }, { text, url, delay });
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
      }, url);
    }

    await pageCommand('page:restore');
    await page.evaluate(() => {
      document.body.innerHTML = `
        <main><p id="first">Visible text should be translated before very distant text.</p>
        <p id="repeat">Visible text should be translated before very distant text.</p>
        <div style="height:3500px"></div>
        <p id="far">Distant paragraph becomes visible only after scrolling.</p></main>`;
    });
    await worker.evaluate(() => { globalThis.testInputs = []; });
    await startPage();
    await page.waitForSelector('#first [data-huayue-translation]');
    await page.waitForSelector('#repeat [data-huayue-translation]');
    assert.equal(await worker.evaluate(() => globalThis.testInputs.length), 1);
    assert.equal(await page.$('#far [data-huayue-translation]'), null);

    await pageCommand('page:pause');
    await page.evaluate(() => {
      document.querySelector('#far').scrollIntoView();
      const main = document.querySelector('main');
      main.insertAdjacentHTML('beforeend', '<p id="temporary">Retry this paragraph once.</p><p id="long"></p>');
      document.querySelector('#long').textContent = Array.from({ length: 100 }, (_, index) => `Long paragraph sentence ${index} to divide into safe batches.`).join(' ');
    });
    await new Promise((resolve) => setTimeout(resolve, 160));
    assert.equal(await worker.evaluate(() => globalThis.testInputs.length), 1);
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
    await page.evaluate(() => {
      const far = document.querySelector('#far');
      far.textContent = 'Updated original text after switching presentation modes.';
      far.scrollIntoView({ block: 'center' });
    });
    await page.waitForFunction(() => document.querySelector('#far').textContent === '新的原文已翻译。', { polling: 50 });
    await pageCommand('page:restore');
    assert.equal(await page.$eval('#far', (node) => node.textContent), 'Updated original text after switching presentation modes.');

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
  } finally {
    await chrome?.close();
    server.close();
    await rm(fixture, { recursive: true, force: true, maxRetries: 3 });
  }
});
