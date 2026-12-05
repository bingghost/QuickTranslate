import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, readFile, readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';

export async function prepareRelease(sandbox, profile) {
  const { version } = JSON.parse(await readFile('package.json', 'utf8'));
  const directory = resolve('release', version);
  execFileSync('/usr/bin/shasum', ['-a', '256', '-c', 'SHA256SUMS'], { cwd: directory });
  const chromeZip = join(directory, `huayue-${version}-chrome.zip`);
  const macZips = (await readFile(join(directory, 'SHA256SUMS'), 'utf8')).split('\n')
    .map((line) => line.split('  ')[1])
    .filter((name) => name?.startsWith(`huayue-${version}-mac-`) && name.endsWith('.zip'));
  assert.equal(macZips.length, 1, '校验清单应包含当前构建的 Mac 安装包');
  const extensionPath = join(sandbox, 'extension');
  const installer = join(sandbox, 'installer');
  const apps = join(sandbox, '临时用户应用');
  await mkdir(extensionPath);
  await mkdir(installer);
  for (const [zip, destination] of [[chromeZip, extensionPath], [join(directory, macZips[0]), installer]]) {
    execFileSync('/usr/bin/ditto', ['-x', '-k', zip, destination]);
  }
  const [bundle] = await readdir(installer);
  const app = join(apps, '划阅本机助手.app');
  const executable = join(app, 'Contents/MacOS/HuaYueHelper');
  const manifest = join(profile, 'NativeMessagingHosts/com.huayue.translate.json');

  function perform(action) {
    const command = join(installer, bundle, action + '.command');
    execFileSync(command, ['--apps-dir', apps, '--chrome-dir', profile], { encoding: 'utf8', timeout: 10_000 });
  }

  perform('安装');
  perform('安装');
  const registration = JSON.parse(await readFile(manifest, 'utf8'));
  assert.equal(registration.path, executable);
  assert.deepEqual(registration.allowed_origins, ['chrome-extension://mbdmafljahihjiniobcpdccfjkodikjm/']);
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', app]);

  async function checkHelper(page) {
    const request = (operation) => page.evaluate((operation) =>
      chrome.runtime.sendMessage({ type: 'native:request', operation }), operation);
    const hello = await request('hello');
    assert.equal(hello.ok, true, JSON.stringify(hello));
    assert.equal(hello.helperVersion, version);
    assert.ok(hello.operations.includes('credentialStatus'));
    let pid;
    let windowTitle = '';
    try {
      assert.equal((await request('openSettings')).ok, true);
      for (let attempt = 0; attempt < 20 && !windowTitle; attempt += 1) {
        const list = execFileSync('/bin/ps', ['-axo', 'pid=,command='], { encoding: 'utf8' });
        const processLine = list.split('\n').find((row) =>
          row.trim().replace(/^\d+\s+/, '') === executable + ' --settings');
        if (processLine) {
          pid = Number(processLine.trim().split(/\s+/)[0]);
          const probe = spawnSync('/usr/bin/osascript', ['-e',
            `tell application "System Events" to get name of every window of (first application process whose unix id is ${pid})`,
          ], { encoding: 'utf8', timeout: 3_000 });
          windowTitle = probe.stdout.trim();
        }
        if (!windowTitle) await setTimeout(150);
      }
      assert.equal(windowTitle, '划阅本机助手');
    } finally {
      if (pid) {
        try { process.kill(pid, 'SIGTERM'); } catch { /* Window already closed. */ }
      }
    }
    perform('卸载');
    perform('卸载');
    await assert.rejects(stat(manifest), { code: 'ENOENT' });
    await assert.rejects(stat(app), { code: 'ENOENT' });
    assert.equal((await request('hello')).code, 'HELPER_UNAVAILABLE');
  }

  return { extensionPath, checkHelper };
}
