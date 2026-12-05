import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { launch } from 'puppeteer-core';

const output = resolve('extension/.output/chrome-mv3');
const developmentId = 'mbdmafljahihjiniobcpdccfjkodikjm';

test('Chrome 加载构建产物，从工具栏弹窗打开设置', { timeout: 30_000 }, async () => {
  const manifest = JSON.parse(await readFile(resolve(output, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(!(await readdir(output, { recursive: true })).some((file) => file.split('/').includes('opensource')));

  const chrome = await launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    headless: true,
    pipe: true,
    enableExtensions: true,
    timeout: 15_000,
  });
  try {
    const extension = await chrome.installExtension(output);
    assert.equal(extension.id, developmentId);
    assert.equal(extension.name, '划阅');
    const page = await chrome.newPage();
    await extension.triggerAction(page);

    const origin = `chrome-extension://${extension.id}/`;
    const popupTarget = await chrome.waitForTarget(
      (target) => target.url() === origin + manifest.action.default_popup, { timeout: 5_000 },
    );
    const popup = await popupTarget.asPage();
    assert.equal(await popup.title(), '划阅');
    await popup.click('#open-settings');

    const optionsTarget = await chrome.waitForTarget(
      (target) => target.url() === origin + manifest.options_ui.page, { timeout: 5_000 },
    );
    assert.equal(await (await optionsTarget.asPage()).title(), '划阅设置');
  } finally {
    await chrome.close();
  }
});
