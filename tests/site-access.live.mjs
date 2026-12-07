import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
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

test('所有网站默认可划词，单站设置覆盖默认值并在重启后保留', { timeout: 90_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'huayue-site-'));
  const server = createServer((_, response) => response.end(
    '<!doctype html><html lang="en"><title>HuaYue local test</title><p id="source">This selection is for testing the site setting.</p>',
  ));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const primary = `http://127.0.0.1:${server.address().port}`;
  const other = `http://localhost:${server.address().port}`;
  let chrome;

  async function start() {
    chrome = await launch({
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
      headless: true, pipe: true, enableExtensions: true, userDataDir: join(directory, 'profile'),
    });
    const extension = await chrome.installExtension(output);
    const settings = await chrome.newPage();
    await settings.goto(`chrome-extension://${extension.id}/options.html`);
    await settings.waitForSelector('#preferences fieldset:not([disabled])');
    return { extension, settings };
  }

  async function saveDefaults(settings, field, value) {
    await settings.bringToFront();
    await settings.select(field, value);
    await settings.click('#preferences button');
    await settings.waitForFunction(() => document.querySelector('#preferences-status').textContent.includes('已保存'));
  }

  try {
    const { extension, settings } = await start();
    await saveDefaults(settings, '#default-target-language', 'ja');
    const first = await chrome.newPage();
    await first.goto(primary);
    // No site has been set up: the default mode already works here.
    await activateSelection(first);
    await first.waitForSelector('#huayue-selection-button');
    const popup = await toolbar(chrome, extension, first);
    assert.equal(await popup.$eval('#tab-target-language', (node) => node.value), 'ja');
    assert.equal(await popup.$eval('#site-mode', (node) => node.value), 'button');
    await popup.select('#site-mode', 'automatic');
    await popup.waitForFunction(() => document.querySelector('#popup-settings-status').textContent.includes('已保存'));
    await first.waitForSelector('#huayue-selection-button', { hidden: true });
    await activateSelection(first);
    await first.waitForSelector('#huayue-selection');
    const second = await chrome.newPage();
    await second.goto(other);
    await activateSelection(second);
    await second.waitForSelector('#huayue-selection-button');
    assert.equal(await second.$('#huayue-selection'), null);
    await chrome.close();
    chrome = undefined;

    const restarted = await start();
    assert.equal(await restarted.settings.$eval('#default-target-language', (node) => node.value), 'ja');
    const restored = await chrome.newPage();
    await restored.goto(primary);
    await activateSelection(restored);
    await restored.waitForSelector('#huayue-selection');
    const siteOff = await toolbar(chrome, restarted.extension, restored);
    assert.equal(await siteOff.$eval('#site-mode', (node) => node.value), 'automatic');
    await siteOff.select('#site-mode', 'manual');
    await siteOff.waitForFunction(() => document.querySelector('#popup-settings-status').textContent.includes('已保存'));
    await restored.waitForSelector('#huayue-selection', { hidden: true });
    await restored.reload();
    await activateSelection(restored);
    assert.equal(await restored.$('#huayue-selection,#huayue-selection-button'), null);

    const elsewhere = await chrome.newPage();
    await elsewhere.goto(other);
    await activateSelection(elsewhere);
    await elsewhere.waitForSelector('#huayue-selection-button');
    await saveDefaults(restarted.settings, '#default-selection-mode', 'manual');
    await elsewhere.waitForSelector('#huayue-selection-button', { hidden: true });
    await activateSelection(elsewhere);
    assert.equal(await elsewhere.$('#huayue-selection,#huayue-selection-button'), null);
  } finally {
    await chrome?.close();
    server.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
