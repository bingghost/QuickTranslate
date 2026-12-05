import { constants } from 'node:fs';
import { access, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const hostName = 'com.huayue.translate';
const extensionId = 'mbdmafljahihjiniobcpdccfjkodikjm';
const origin = `chrome-extension://${extensionId}/`;
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { 'chrome-dir': { type: 'string' }, helper: { type: 'string' } },
});
const command = positionals[0];
const chromeDir = resolve(values['chrome-dir'] ?? join(homedir(), 'Library/Application Support/Google/Chrome'));
const directory = join(chromeDir, 'NativeMessagingHosts');
const manifest = join(directory, hostName + '.json');
const currentHelper = join(homedir(), 'Applications/快译本机助手.app/Contents/MacOS/HuaYueHelper');
const legacyHelper = join(homedir(), 'Applications/划阅本机助手.app/Contents/MacOS/HuaYueHelper');

async function existingManifest() {
  try {
    return JSON.parse(await readFile(manifest, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

try {
  const saved = await existingManifest();
  const helper = resolve(values.helper ?? (saved?.path === legacyHelper ? legacyHelper : currentHelper));
  if (saved && (saved.name !== hostName || saved.path !== helper
    || JSON.stringify(saved.allowed_origins) !== JSON.stringify([origin]))) {
    throw new Error('已有不同的本机助手注册，请先确认其路径。');
  }
  if (command === 'install') {
    await access(helper, constants.X_OK);
    await mkdir(directory, { recursive: true });
    const staging = join(directory, hostName + '.' + randomUUID() + '.tmp');
    await writeFile(staging, JSON.stringify({
      name: hostName,
      description: '快译本机助手',
      path: helper,
      type: 'stdio',
      allowed_origins: [origin],
    }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    try {
      await rename(staging, manifest);
    } catch (error) {
      await unlink(staging);
      throw error;
    }
    console.log(manifest);
  } else if (command === 'uninstall') {
    if (saved) await unlink(manifest);
  } else {
    throw new Error('用法：node scripts/native-host.mjs <install|uninstall> [--chrome-dir 路径] [--helper 可执行文件]');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
