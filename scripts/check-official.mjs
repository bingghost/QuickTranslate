import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { launch } from 'puppeteer-core';

const providers = ['deepl', 'openai', 'claude'];
const extensionId = 'mbdmafljahihjiniobcpdccfjkodikjm';
const origin = `chrome-extension://${extensionId}/`;
const hostName = 'com.huayue.translate';
const source = 'The library keeps the original text so readers can compare it with the translation.';
const translated = /\p{Script=Han}/u;
const timeout = 35_000;

async function testTranslation(chrome, settings, url, provider, config, result) {
  const form = `form[data-provider="${provider}"]`;
  await settings.waitForSelector(form + ' fieldset:not([disabled])');
  if (provider === 'deepl') {
    await settings.select(form + ' select[name="deepLPlan"]', config);
  } else {
    await settings.locator(form + ' input[name="model"]').fill(config);
  }
  await settings.click(form + ' [name="consent"]');
  await settings.click(form + ' [data-test-provider]');
  await settings.waitForFunction((form) => {
    const fields = document.querySelector(form + ' fieldset');
    return !fields.disabled && fields.querySelector('[role="status"]').textContent.trim();
  }, { polling: 100, timeout }, form);
  const sample = await settings.$eval(form + ' [data-example]', (node) => node.textContent.trim());
  const feedback = await settings.$eval(form + ' [role="status"]', (node) => node.textContent);
  assert.match(sample, translated, feedback);
  result.sample = sample;

  const page = await chrome.newPage();
  try {
    await page.goto(url);
    const extension = (await chrome.extensions()).get(extensionId);
    await extension.triggerAction(page);
    const popupTarget = await chrome.waitForTarget((target) => target.url() === origin + 'popup.html');
    const popup = await popupTarget.asPage();
    await popup.waitForSelector('#tab-engine:not([disabled])');
    await popup.select('#tab-engine', provider);
    await popup.waitForFunction(() => document.querySelector('#popup-settings-status').textContent.includes('下次翻译'),
      { polling: 100 });

    await page.$eval('#sample', (element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
    });
    assert.equal(await settings.evaluate(async ({ url, source }) => {
      const [tab] = await chrome.tabs.query({ url });
      const [frame] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['/selection.js'] });
      return chrome.tabs.sendMessage(tab.id, { type: 'selection:show', expectedUrl: url, text: source },
        { documentId: frame.documentId });
    }, { url, source }), true);
    await page.waitForFunction(() => {
      const card = document.querySelector('#huayue-selection')?.shadowRoot;
      return card && ['copy', 'retry'].some((id) => !card.getElementById(id).hidden);
    }, { polling: 100, timeout });
    const selected = await page.$eval('#huayue-selection >>> #result', (node) => node.textContent.trim());
    assert.equal(await page.$('#huayue-selection >>> #copy[hidden]'), null, selected);
    assert.match(selected, translated);
    result.selection = selected;
    await page.keyboard.press('Escape');
    await page.waitForSelector('#huayue-selection', { hidden: true });

    await popup.click('#translate-page');
    await popup.waitForFunction(() => document.querySelector('#page-status').textContent === '已翻译 1 / 1 段'
      || !document.querySelector('#retry-page').hidden, { polling: 100, timeout });
    const pageStatus = await popup.$eval('#page-status', (node) => node.textContent);
    assert.equal(pageStatus, '已翻译 1 / 1 段');
    const pageTranslation = await page.$eval('#sample [data-huayue-translation]', (node) => node.textContent.trim());
    assert.match(pageTranslation, translated);
    result.page = pageTranslation;
    await popup.click('#restore-page');
    await page.waitForFunction((source) => document.querySelector('#sample').textContent === source
      && !document.querySelector('[data-huayue-translation]'), { polling: 100 }, source);
    result.restored = true;
  } finally {
    await page.close();
  }
}

export async function checkOfficial(values, installedManifest) {
  const chosen = values.provider ?? providers;
  assert.ok(chosen.every((provider) => providers.includes(provider)), '可选服务为 deepl、openai、claude。');
  const configs = { deepl: values['deepl-plan'] ?? 'auto', openai: values['openai-model'], claude: values['claude-model'] };
  assert.ok(['auto', 'free', 'standard'].includes(configs.deepl), 'DeepL 套餐须为 auto、free 或 standard。');
  if (values.send) {
    for (const provider of chosen.filter((name) => name !== 'deepl')) {
      assert.match(configs[provider] ?? '', /^[-\w.:]{1,128}$/, `请传入账户可用的 --${provider}-model。`);
    }
  }
  const registration = await readFile(installedManifest, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') throw new Error('找不到已安装助手的 Chrome 注册。请先运行 Mac 安装包中的「安装.command」。');
    throw error;
  });
  const host = JSON.parse(registration);
  assert.equal(host.name, hostName);
  assert.equal(host.type, 'stdio');
  assert.deepEqual(host.allowed_origins, [origin]);
  assert.ok(isAbsolute(host.path), '助手注册应使用绝对路径。');
  const { version } = JSON.parse(await readFile('package.json', 'utf8'));
  const directory = resolve('release', version);
  execFileSync('/usr/bin/shasum', ['-a', '256', '-c', 'SHA256SUMS'], { cwd: directory });

  const sandbox = await mkdtemp(join(tmpdir(), 'huayue-official-'));
  const profile = join(sandbox, 'profile');
  const extensionPath = join(sandbox, 'extension');
  const nativeDirectory = join(profile, 'NativeMessagingHosts');
  let chrome;
  let server;
  try {
    await mkdir(nativeDirectory, { recursive: true });
    await mkdir(extensionPath);
    await writeFile(join(nativeDirectory, hostName + '.json'), registration, { mode: 0o600 });
    execFileSync('/usr/bin/ditto', ['-x', '-k', join(directory, `huayue-${version}-chrome.zip`), extensionPath]);
    chrome = await launch({
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
      headless: true, pipe: true, enableExtensions: true, userDataDir: profile,
    });
    assert.equal((await chrome.installExtension(extensionPath)).id, extensionId);
    const settings = await chrome.newPage();
    await settings.goto(origin + 'options.html');
    const request = (operation, provider) => settings.evaluate(({ operation, provider }) => chrome.runtime.sendMessage({
      type: 'native:request', operation, provider,
    }), { operation, provider });
    const hello = await request('hello');
    assert.ok(hello?.ok, `助手握手失败 (${hello?.code ?? 'NO_RESPONSE'})。`);
    assert.equal(hello.helperVersion, version, '请安装同版本的 Mac 本机助手。');

    let url;
    if (values.send) {
      server = createServer((_, response) => response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        .end(`<!doctype html><html lang="en"><main><p id="sample">${source}</p></main></html>`));
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      url = `http://127.0.0.1:${server.address().port}/`;
    }
    const results = [];
    for (const provider of new Set(chosen)) {
      const result = { provider, configuration: configs[provider], status: 'ready' };
      results.push(result);
      try {
        const credential = await request('credentialStatus', provider);
        assert.ok(credential?.ok && credential.configured, credential?.ok ? 'KEY_MISSING' : credential?.code ?? 'NO_RESPONSE');
        if (values.send) {
          await testTranslation(chrome, settings, url, provider, configs[provider], result);
          result.status = 'passed';
        }
      } catch (error) {
        result.status = 'failed';
        result.error = error.message;
      }
    }
    return { version, chrome: await chrome.version(), mode: values.send ? 'translate' : 'preflight', results };
  } finally {
    server?.close();
    await chrome?.close();
    await rm(sandbox, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: {
      send: { type: 'boolean' },
      provider: { type: 'string', multiple: true },
      'deepl-plan': { type: 'string' },
      'openai-model': { type: 'string' },
      'claude-model': { type: 'string' },
    } });
    const manifest = join(homedir(), 'Library/Application Support/Google/Chrome/NativeMessagingHosts', hostName + '.json');
    const report = await checkOfficial(values, manifest);
    console.log(JSON.stringify(report, null, 2));
    if (report.results.some(({ status }) => status === 'failed')) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
