import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { launch } from 'puppeteer-core';

test('扩展取得真实 MyMemory 译文，并把整页翻译挡在本机', { timeout: 45_000 }, async (t) => {
  const fixture = await mkdtemp(join(tmpdir(), 'huayue-memory-'));
  let chrome;
  try {
    await cp(resolve('extension/.output/chrome-mv3'), fixture, { recursive: true });
    const path = join(fixture, 'manifest.json');
    const manifest = JSON.parse(await readFile(path, 'utf8'));
    // Pre-grant the single provider host in the disposable test extension.
    manifest.host_permissions = ['https://api.mymemory.translated.net/*'];
    await writeFile(path, JSON.stringify(manifest));
    chrome = await launch({
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
      headless: true, pipe: true, enableExtensions: true,
    });
    const extension = await chrome.installExtension(fixture);
    const page = await chrome.newPage();
    await page.goto(`chrome-extension://${extension.id}/options.html`);
    await page.waitForSelector('#memory-toggle:not([disabled])');
    assert.equal(await page.$eval('#memory-test', (node) => node.disabled), true);
    assert.equal(await page.evaluate(async () => (await chrome.runtime.sendMessage({ type: 'mymemory:test' })).code),
      'PROVIDER_CONSENT_REQUIRED');
    await page.click('#memory-toggle');
    await page.waitForSelector('#memory-test:not([disabled])');
    await page.click('#memory-test');
    await page.waitForFunction(() => {
      const status = document.querySelector('#memory-status').textContent;
      return status && !status.includes('正在') && !status.includes('已启用');
    }, { timeout: 20_000 });
    const translation = await page.$eval('#memory-result', (node) => node.textContent);
    assert.match(translation, /\p{Script=Han}/u, await page.$eval('#memory-status', (node) => node.textContent));
    t.diagnostic(translation);
    const pageResult = await page.evaluate(() => chrome.runtime.sendMessage({
      type: 'translation:run', engine: 'mymemory', wholePage: true,
      pair: { sourceLanguage: 'en', targetLanguage: 'zh' }, texts: ['Test page'],
    }));
    assert.equal(pageResult.code, 'MEMORY_SHORT_ONLY');
  } finally {
    await chrome?.close();
    await rm(fixture, { recursive: true, force: true, maxRetries: 3 });
  }
});
