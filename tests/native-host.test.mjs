import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFile, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { launch } from 'puppeteer-core';

const extensionId = 'mbdmafljahihjiniobcpdccfjkodikjm';
const origin = `chrome-extension://${extensionId}/`;
const hostName = 'com.huayue.translate';
const binary = join(execFileSync('swift', ['build', '--package-path', 'mac-helper', '--show-bin-path'], {
  encoding: 'utf8',
}).trim(), 'HuaYueHelper');

function frame(message) {
  const payload = Buffer.from(JSON.stringify(message));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(payload.length);
  return Buffer.concat([header, payload]);
}

function run(origin, payload = Buffer.alloc(0)) {
  return spawnSync(binary, [origin], { input: payload, timeout: 4_000 });
}

test('Mac 助手校验 origin、错误版本、损坏报文和消息大小', () => {
  const wrongOrigin = run('chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/');
  assert.equal(wrongOrigin.status, 2);
  assert.equal(wrongOrigin.stdout.length, 0);
  const badVersion = run(origin, frame({ version: 2, requestId: 'version-test', operation: 'hello' }));
  assert.equal(badVersion.status, 0);
  assert.equal(JSON.parse(badVersion.stdout.subarray(4)).code, 'HELPER_VERSION_MISMATCH');
  const invalid = run(origin, frame([]));
  assert.equal(JSON.parse(invalid.stdout.subarray(4)).code, 'INVALID_REQUEST');
  const oversized = Buffer.alloc(4);
  oversized.writeUInt32LE(256 * 1024 + 1);
  assert.equal(run(origin, oversized).status, 1);
  assert.equal(run(origin, Buffer.from([1, 0])).status, 1);
});

test('隔离 Chrome 连接已注册 Mac 助手并识别注销后的断连', { timeout: 45_000 }, async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'huayue-native-'));
  const profile = join(temporary, 'profile');
  const helper = join(temporary, 'Huayue Helper Test');
  const manifest = join(profile, 'NativeMessagingHosts', hostName + '.json');
  const showWindow = process.env.HUAYUE_NATIVE_WINDOW === '1';
  const keychain = join(temporary, 'huayue-fixture.keychain-db');
  const env = showWindow ? { ...process.env, HUAYUE_TEST_KEYCHAIN: keychain } : process.env;
  let chrome;
  let settingsProcess;
  function register(operation) {
    execFileSync(process.execPath, ['scripts/native-host.mjs', operation, '--chrome-dir', profile, '--helper', helper], { encoding: 'utf8' });
  }
  try {
    await copyFile(binary, helper);
    if (showWindow) execFileSync(helper, ['--create-test-keychain', keychain]);
    register('install');
    assert.ok((await stat(manifest)).isFile());
    chrome = await launch({
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
      headless: true, pipe: true, enableExtensions: true, userDataDir: profile, env,
    });
    const extension = await chrome.installExtension(resolve('extension/.output/chrome-mv3'));
    const options = await chrome.newPage();
    await options.goto(`chrome-extension://${extension.id}/options.html`);
    await options.click('#check-helper');
    await options.waitForFunction(() => document.querySelector('#helper-status').textContent.includes('已连接'));
    for (const provider of ['deepl', 'openai', 'claude']) {
      const form = `form[data-provider="${provider}"]`;
      await options.waitForSelector(form + ' fieldset:not([disabled])');
      await options.click(form + ' [data-test-provider]');
      await options.waitForFunction((form) => document.querySelector(form + ' [role="status"]').textContent.includes('确认'), {}, form);
    }
    const mismatch = await options.evaluate(async (host) => new Promise((resolve) => {
      const port = chrome.runtime.connectNative(host);
      port.onMessage.addListener((reply) => {
        port.disconnect();
        resolve(reply);
      });
      port.postMessage({ version: 2, requestId: 'integration-version-test', operation: 'hello' });
    }), hostName);
    assert.equal(mismatch.code, 'HELPER_VERSION_MISMATCH');

    if (showWindow) {
      await options.click('#open-helper');
      await options.waitForFunction(() => document.querySelector('#helper-status').textContent.includes('打开助手的请求已发送'));
      for (let attempt = 0; attempt < 20 && !settingsProcess; attempt += 1) {
        const processes = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' });
        const match = processes.split('\n').find((row) =>
          row.trim().replace(/^\d+\s+/, '') === `${helper} --settings`);
        if (match) settingsProcess = Number(match.trim().split(/\s+/)[0]);
        else await setTimeout(100);
      }
      assert.ok(settingsProcess, 'The settings process was not started.');
      let opened = '';
      for (let attempt = 0; attempt < 12 && !opened.includes('划阅本机助手'); attempt += 1) {
        const probe = spawnSync('osascript', ['-e',
          `tell application "System Events" to get name of every window of (first application process whose unix id is ${settingsProcess})`,
        ], { encoding: 'utf8', timeout: 4_000 });
        opened = probe.stdout ?? '';
        if (!opened.includes('划阅本机助手')) await setTimeout(150);
      }
      assert.match(opened, /划阅本机助手/);
      async function credentialStatus(provider = 'deepl') {
        return options.evaluate((provider) => chrome.runtime.sendMessage({
          type: 'native:request', operation: 'credentialStatus', provider,
        }), provider);
      }
      assert.equal((await credentialStatus()).configured, false);
      async function editCredential(value) {
        const script = `
          set secret to system attribute "HUAYUE_TEST_INPUT"
          set wanted to "${value ? '保存密钥' : '删除密钥'}"
          tell application "System Events"
            tell (first application process whose unix id is ${settingsProcess})
              set panel to first window whose name is "划阅本机助手"
              set elements to entire contents of panel
              if secret is not "" then
                repeat with itemRef in elements
                  set target to contents of itemRef
                  if role of target is "AXTextField" and subrole of target is "AXSecureTextField" then set value of target to secret
                end repeat
              end if
              repeat with itemRef in elements
                set target to contents of itemRef
                if role of target is "AXButton" and name of target is wanted then
                  perform action "AXPress" of target
                  return
                end if
              end repeat
              error "Fixture button not found"
            end tell
          end tell
        `;
        const action = spawnSync('osascript', ['-e', script], {
          encoding: 'utf8', timeout: 4_000,
          env: { ...process.env, HUAYUE_TEST_INPUT: value },
        });
        assert.equal(action.status, 0, action.stderr.trim());
      }
      async function assertDigest(secret) {
        const expected = createHash('sha256').update(secret).digest('hex');
        let result;
        for (let attempt = 0; attempt < 20; attempt += 1) {
          result = spawnSync(helper, ['--test-credential-digest', 'deepl'], { env, encoding: 'utf8', timeout: 4_000 });
          if (result.stdout.trim() === expected) return;
          await setTimeout(100);
        }
        assert.equal(result?.stdout.trim(), expected, 'The temporary Keychain did not receive the expected credential.');
      }
      const original = randomBytes(32).toString('hex');
      const replacement = randomBytes(32).toString('hex');
      await editCredential(original);
      await assertDigest(original);
      assert.equal((await credentialStatus()).configured, true);
      assert.equal((await credentialStatus('openai')).configured, false);
      await editCredential(replacement);
      await assertDigest(replacement);
      await editCredential('');
      for (let attempt = 0; attempt < 15 && (await credentialStatus()).configured; attempt += 1) await setTimeout(100);
      assert.equal((await credentialStatus()).configured, false);
      await editCredential(original);
      await assertDigest(original);
      execFileSync('/usr/bin/security', ['lock-keychain', keychain]);
      const locked = await credentialStatus();
      assert.equal(locked.ok, false);
      assert.match(locked.code, /^KEYCHAIN_(LOCKED|DENIED)$/);
    }

    register('uninstall');
    await assert.rejects(stat(manifest), { code: 'ENOENT' });
    await options.click('#check-helper');
    await options.waitForFunction(() => document.querySelector('#helper-status').textContent.includes('找不到本机助手'));
  } finally {
    if (settingsProcess) {
      try { process.kill(settingsProcess, 'SIGTERM'); } catch { /* Window already closed. */ }
    }
    await chrome?.close();
    if (showWindow) spawnSync('/usr/bin/security', ['delete-keychain', keychain]);
    await rm(temporary, { recursive: true, force: true, maxRetries: 3 });
  }
});
