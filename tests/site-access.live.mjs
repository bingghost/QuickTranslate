import assert from 'node:assert/strict';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { launch } from 'puppeteer-core';

const output = resolve('extension/.output/chrome-mv3');

async function activateSelection(page) {
  await page.bringToFront();
  await page.evaluate(() => {
    const element = document.querySelector('#source');
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.keyboard.press('Shift');
}

async function toolbar(chrome, extension, page) {
  await page.bringToFront();
  await extension.triggerAction(page);
  const target = await chrome.waitForTarget((item) => item.url() === `chrome-extension://${extension.id}/popup.html`);
  const popup = await target.asPage();
  await popup.waitForSelector('#site-mode:not([disabled])');
  return popup;
}

test('同一 Chrome 配置重启后恢复默认设置与单站权限，撤权后停止自动划词', { timeout: 90_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'huayue-site-'));
  const interactive = process.env.HUAYUE_SITE_PROMPT === '1';
  const server = createServer((_, response) => response.end(
    '<!doctype html><html lang="en"><title>HuaYue local test</title><p id="source">This selection is for testing the exact site permission.</p>',
  ));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const primary = `http://127.0.0.1:${server.address().port}`;
  const other = `http://localhost:${server.address().port}`;
  const extensionPath = interactive ? output : join(directory, 'extension');
  let chrome;

  async function start(headless) {
    chrome = await launch({
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
      headless, pipe: true, enableExtensions: true, userDataDir: join(directory, 'profile'),
    });
    const extension = await chrome.installExtension(extensionPath);
    const settings = await chrome.newPage();
    await settings.goto(`chrome-extension://${extension.id}/options.html`);
    return { extension, settings };
  }

  try {
    if (!interactive) {
      // Use one pre-granted origin in the temporary copy so the same site logic
      // and browser restart can be exercised without a native dialog.
      await cp(output, extensionPath, { recursive: true });
      const path = join(extensionPath, 'manifest.json');
      const manifest = JSON.parse(await readFile(path, 'utf8'));
      manifest.host_permissions = [primary + '/*'];
      await writeFile(path, JSON.stringify(manifest));
    }
    const { extension, settings } = await start(!interactive);
    await settings.waitForSelector('#preferences fieldset:not([disabled])');
    await settings.select('#default-target-language', 'ja');
    await settings.click('#preferences button');
    await settings.waitForFunction(() => document.querySelector('#preferences-status').textContent.includes('已保存'));
    const first = await chrome.newPage();
    await first.goto(primary);
    const popup = await toolbar(chrome, extension, first);
    assert.equal(await popup.$eval('#tab-target-language', (node) => node.value), 'ja');
    await popup.select('#tab-target-language', 'zh');
    await popup.waitForFunction(() => document.querySelector('#popup-settings-status').textContent.includes('新设置'));
    await popup.select('#site-mode', 'automatic');
    if (interactive) {
      const authorization = await (await chrome.waitForTarget((target) => target.url().includes('/options.html#site='))).asPage();
      assert.equal(await authorization.$eval('#authorize-origin', (node) => node.textContent), primary);
      await authorization.bringToFront();
      await authorization.click('#authorize-site');
      t.diagnostic(`Chrome ${chrome.process().pid}：${primary}，如出现权限窗口，请选择允许。`);
      await authorization.waitForFunction(() => document.querySelector('#authorize-status').textContent.includes('已保存'), { timeout: 65_000 });
    } else {
      await popup.waitForFunction(() => document.querySelector('#popup-settings-status').textContent.includes('已保存'));
    }
    assert.deepEqual(await settings.evaluate(async () => (await chrome.permissions.getAll()).origins), [primary + '/*']);
    await activateSelection(first);
    await first.waitForSelector('#huayue-selection');
    const second = await chrome.newPage();
    await second.goto(other);
    await activateSelection(second);
    assert.equal(await second.$('#huayue-selection'), null);
    await chrome.close();
    chrome = undefined;

    const restarted = await start(true);
    await restarted.settings.waitForFunction(() => document.querySelector('#default-target-language').value === 'ja');
    assert.deepEqual(await restarted.settings.evaluate(async () => (await chrome.permissions.getAll()).origins), [primary + '/*']);
    const restored = await chrome.newPage();
    await restored.goto(primary);
    const restoredPopup = await toolbar(chrome, restarted.extension, restored);
    assert.equal(await restoredPopup.$eval('#tab-target-language', (node) => node.value), 'ja');
    assert.equal(await restoredPopup.$eval('#site-mode', (node) => node.value), 'automatic');
    await restoredPopup.close();
    await activateSelection(restored);
    await restored.waitForSelector('#huayue-selection');

    const revoke = await toolbar(chrome, restarted.extension, restored);
    await revoke.select('#site-mode', 'manual');
    await revoke.waitForFunction(() => document.querySelector('#popup-settings-status').textContent.includes('已保存'));
    const revoked = await restarted.settings.evaluate(async (origin) => ({
      mode: (await chrome.storage.local.get('site-mode:' + origin))['site-mode:' + origin],
      registered: await chrome.scripting.getRegisteredContentScripts({ ids: ['huayue-selection-sites'] }),
      origins: (await chrome.permissions.getAll()).origins,
    }), primary);
    assert.equal(revoked.mode, undefined);
    assert.deepEqual(revoked.registered, []);
    assert.deepEqual(revoked.origins, interactive ? [] : [primary + '/*']);
    await restored.waitForSelector('#huayue-selection', { hidden: true });
    await activateSelection(restored);
    assert.equal(await restored.$('#huayue-selection'), null);
    await restored.reload();
    await activateSelection(restored);
    assert.equal(await restored.$('#huayue-selection'), null);
  } finally {
    await chrome?.close();
    server.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
