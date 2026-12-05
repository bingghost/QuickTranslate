import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { launch } from 'puppeteer-core';
import { prepareRelease } from './release-fixture.mjs';

const pair = { sourceLanguage: 'en', targetLanguage: 'zh' };
const output = resolve('extension/.output/chrome-mv3');
const publicRegression = process.env.HUAYUE_PUBLIC_REGRESSION === '1';
const releaseTest = process.env.HUAYUE_RELEASE_TEST === '1';
const publicPages = [
  ['NASA 新闻', 'https://science.nasa.gov/blogs/europa-clipper/2026/12/03/nasas-europa-clipper-successfully-completes-earth-gravity-assist/'],
  ['MDN 技术文档', 'https://developer.mozilla.org/en-US/docs/Web/API/Intersection_Observer_API'],
];

async function openPopup(chrome, id, page) {
  const popupUrl = `chrome-extension://${id}/popup.html`;
  const popupTarget = chrome.waitForTarget((target) => target.url() === popupUrl);
  const extension = (await chrome.extensions()).get(id);
  await extension.triggerAction(page);
  return (await popupTarget).asPage();
}

async function checkWholePage(chrome, id, options) {
  const html = await readFile(new URL('./fixtures/reading.html', import.meta.url), 'utf8');
  const server = createServer((_, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const page = await chrome.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const original = await page.$eval('#plain', (node) => node.textContent);
    const popup = await openPopup(chrome, id, page);
    await popup.click('#translate-page');
    await page.waitForSelector('#plain [data-huayue-translation]', { timeout: 10_000 });
    const translation = await page.$eval('#plain [data-huayue-translation]', (node) => node.textContent);
    assert.match(translation, /[\p{Script=Han}]/u);
    assert.equal(await page.$eval('#plain', (node) => node.firstChild.data), original);
    assert.equal(await page.$eval('#code', (node) => node.textContent), "const sample = 'this line stays as written';");
    assert.equal(await page.$eval('#editable', (node) => node.value), 'Leave this input untouched');
    assert.equal(await page.$$eval('li [data-huayue-translation]', (nodes) => nodes.length), 1);
    assert.ok(await page.$eval('h1 [data-huayue-translation]', (node) => node.textContent));
    await popup.select('#page-mode', 'translation');
    await page.waitForFunction((translation) => document.querySelector('#plain').textContent === translation, {}, translation);
    assert.equal(await page.$eval('#jump', (node) => node.getAttribute('href')), '#destination');
    await popup.click('#restore-page');
    await page.waitForFunction((original) =>
      document.querySelector('#plain').textContent === original && !document.querySelector('[data-huayue-translation]'), {}, original);
    if (releaseTest) {
      await page.$eval('#plain', (element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(range);
      });
      await options.evaluate(async ({ url, original }) => {
        const [tab] = await chrome.tabs.query({ url });
        const [frame] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['/selection.js'] });
        return chrome.tabs.sendMessage(tab.id, { type: 'selection:show', expectedUrl: url, text: original },
          { documentId: frame.documentId });
      }, { url: page.url(), original });
      await page.waitForSelector('#huayue-selection >>> #copy:not([hidden])', { timeout: 10_000 });
      assert.match(await page.$eval('#huayue-selection >>> #result', (node) => node.textContent), /[\p{Script=Han}]/u);
      await page.keyboard.press('Escape');
      await page.waitForSelector('#huayue-selection', { hidden: true });
    }
    await page.click('#jump');
    assert.equal(new URL(page.url()).hash, '#destination');
    await page.close();
    return translation;
  } finally {
    server.close();
  }
}

async function checkPublicPage(chrome, id, url) {
  const page = await chrome.newPage();
  try {
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25_000 });
    assert.ok(response?.ok(), `${response?.status()} ${page.url()}`);
    await page.waitForSelector('main h1');
    const title = await page.$eval('main h1', (node) => node.textContent);
    await page.$eval('main h1', (node) => node.scrollIntoView({ block: 'center' }));
    const popup = await openPopup(chrome, id, page);
    await popup.click('#translate-page');
    const selector = 'main h1 [data-huayue-translation]';
    await page.waitForFunction((selector) => /[\p{Script=Han}]/u.test(document.querySelector(selector)?.textContent ?? ''),
      { polling: 100, timeout: 20_000 }, selector);
    const translation = await page.$eval(selector, (node) => node.textContent.trim());
    await popup.click('#restore-page');
    await page.waitForFunction((title) => document.querySelector('main h1').textContent === title
      && !document.querySelector('[data-huayue-translation]'), { polling: 100 }, title);
    return translation;
  } finally {
    await page.close();
  }
}

async function restartWorker(page, oldTarget) {
  const cdp = await page.createCDPSession();
  const known = new Map();
  cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
    for (const version of versions) known.set(version.versionId, version);
  });
  try {
    await cdp.send('ServiceWorker.enable');
    const pick = () => [...known.values()].find(({ scriptURL, runningStatus }) =>
      scriptURL === oldTarget.url() && runningStatus === 'running');
    for (let i = 0; i < 50 && !pick(); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
    const version = pick();
    assert.ok(version, 'CDP 应能找到当前扩展后台');
    await cdp.send('ServiceWorker.stopWorker', { versionId: version.versionId });
    const current = () => known.get(version.versionId);
    for (let i = 0; i < 100 && current()?.runningStatus !== 'stopped'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(current()?.runningStatus, 'stopped');
    await cdp.send('ServiceWorker.startWorker', { scopeURL: new URL('/', oldTarget.url()).href });
    for (let i = 0; i < 100 && current()?.runningStatus !== 'running'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(current()?.runningStatus, 'running');
    assert.ok(current().targetId && current().targetId !== version.targetId);
    const result = await page.evaluate((pair) => chrome.runtime.sendMessage({
      type: 'local:translate', pair, texts: ['The background service restarts and translates another sentence.'],
    }), pair);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.match(result.translations[0], /[\p{Script=Han}]/u);
    return result.translations[0];
  } finally {
    await cdp.detach();
  }
}

async function withExtension(profile, args, check, extensionPath = output) {
  const chrome = await launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    headless: true, pipe: true, enableExtensions: true, userDataDir: profile,
    protocolTimeout: 75_000, args,
  });
  try {
    const extension = await chrome.installExtension(extensionPath);
    const page = await chrome.newPage();
    await page.goto(`chrome-extension://${extension.id}/options.html`);
    await check(chrome, page, extension.id);
  } finally {
    await chrome.close();
  }
}

test('从快译首次准备语言包，断网重启后由后台翻译新句', { timeout: 150_000 }, async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'huayue-live-'));
  const profile = join(sandbox, 'profile');
  try {
    const release = releaseTest ? await prepareRelease(sandbox, profile) : undefined;
    await withExtension(profile, [], async (chrome, page, id) => {
      await page.waitForSelector('#local-submit:not([disabled])');
      assert.equal(await page.$eval('#source-language', (node) => node.value), 'auto');
      const ready = await page.evaluate((pair) => Translator.availability(pair), pair);
      assert.ok(['downloadable', 'downloading'].includes(ready), ready);
      const worker = await chrome.waitForTarget((target) => target.type() === 'service_worker' && target.url().includes(id));
      // Opening a debugger on the worker affects how Chrome starts its replacement.
      if (!publicRegression) assert.equal(await (await worker.worker()).evaluate(() => typeof Translator), 'function');

      await page.evaluate(() => {
        const progress = document.querySelector('#local-progress');
        window.translationDownload = [];
        new MutationObserver(() => {
          if (!progress.hidden) window.translationDownload.push(progress.value);
        }).observe(progress, { attributes: true });
      });
      await page.click('#local-submit');
      await page.waitForFunction(() => document.querySelector('#local-result').textContent.trim(), { timeout: 70_000 });
      const translation = await page.$eval('#local-result', (node) => node.textContent);
      const download = await page.evaluate(() => window.translationDownload);
      assert.match(translation, /[\p{Script=Han}]/u);
      assert.ok(download.some((fraction) => fraction > 0));
      t.diagnostic(`${await chrome.version()}，扩展页面 ${ready} → 下载就绪：${translation}`);
      if (publicRegression) t.diagnostic(`后台主动停止后重新启动，新句：${await restartWorker(page, worker)}`);
      t.diagnostic(`整页三种显示路径：${await checkWholePage(chrome, id, page)}`);
      if (release) {
        await release.checkHelper(page);
        t.diagnostic('发布 ZIP 实装，划词卡片、整页、助手握手、原生窗口和卸载检查通过');
      }
      if (publicRegression) {
        for (const [name, url] of publicPages) {
          t.diagnostic(`${name}原文恢复通过，标题译文：${await checkPublicPage(chrome, id, url)}`);
        }
      }
    }, release?.extensionPath);

    await withExtension(profile, ['--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=<-loopback>'], async (chrome, page, id) => {
      const networkProbe = await chrome.newPage();
      await assert.rejects(networkProbe.goto('https://example.com/', { timeout: 10_000 }), /ERR_PROXY_CONNECTION_FAILED/);
      await networkProbe.close();
      await page.setOfflineMode(true);
      const translation = await page.evaluate((pair) => chrome.runtime.sendMessage({
        type: 'local:translate', pair, texts: ['A new paragraph is translated without an internet connection.'],
      }), pair);
      assert.equal(translation.ok, true, JSON.stringify(translation));
      assert.match(translation.translations[0], /[\p{Script=Han}]/u);
      t.diagnostic(`离线后台新句：${translation.translations[0]}`);
      if (release) {
        await chrome.uninstallExtension(id);
        assert.equal((await chrome.extensions()).has(id), false);
        t.diagnostic('Chrome 移除发布包扩展后，列表中已无快译');
      }
    }, release?.extensionPath);
  } finally {
    await rm(sandbox, { recursive: true, force: true, maxRetries: 3 });
  }
});
