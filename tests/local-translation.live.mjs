import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { launch } from 'puppeteer-core';

const pair = { sourceLanguage: 'en', targetLanguage: 'zh' };
const output = resolve('extension/.output/chrome-mv3');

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
