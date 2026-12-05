import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { launch } from 'puppeteer-core';

const pair = { sourceLanguage: 'en', targetLanguage: 'zh' };
const output = resolve('extension/.output/chrome-mv3');

async function checkWholePage(chrome, id) {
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
    await chrome.extensions().then((installed) => installed.get(id).triggerAction(page));
    const popupTarget = await chrome.waitForTarget((target) => target.url() === `chrome-extension://${id}/popup.html`);
    const popup = await popupTarget.asPage();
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
    await page.click('#jump');
    assert.equal(new URL(page.url()).hash, '#destination');
    return translation;
  } finally {
    server.close();
  }
}

async function withExtension(profile, args, check) {
  const chrome = await launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    headless: true, pipe: true, enableExtensions: true, userDataDir: profile,
    protocolTimeout: 75_000, args,
  });
  try {
    const extension = await chrome.installExtension(output);
    const page = await chrome.newPage();
    await page.goto(`chrome-extension://${extension.id}/options.html`);
    await check(chrome, page, extension.id);
  } finally {
    await chrome.close();
  }
}

test('从划阅首次准备语言包，断网重启后由后台翻译新句', { timeout: 120_000 }, async (t) => {
  const profile = await mkdtemp(join(tmpdir(), 'huayue-live-'));
  try {
    await withExtension(profile, [], async (chrome, page, id) => {
      await page.waitForSelector('#local-submit:not([disabled])');
      assert.equal(await page.$eval('#source-language', (node) => node.value), 'auto');
      const ready = await page.evaluate((pair) => Translator.availability(pair), pair);
      assert.ok(['downloadable', 'downloading'].includes(ready), ready);
      const worker = await chrome.waitForTarget((target) => target.type() === 'service_worker' && target.url().includes(id));
      assert.equal(await (await worker.worker()).evaluate(() => typeof Translator), 'function');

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
      t.diagnostic(`整页三种显示路径：${await checkWholePage(chrome, id)}`);
    });

    await withExtension(profile, ['--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=<-loopback>'], async (chrome, page) => {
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
    });
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
});
