import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('发布版本须为三个数字段。');
if (process.platform !== 'darwin') throw new Error('请在 macOS 构建本机助手。');

function run(file, args) {
  return execFileSync(file, args, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] });
}

function output(file, args) {
  return execFileSync(file, args, { cwd: root, encoding: 'utf8' }).trim();
}

const appName = '快译本机助手.app';
const bundleId = 'com.huayue.translate.helper';
const target = join(root, 'release', version);
await mkdir(target, { recursive: true });
const staging = await mkdtemp(join(target, '.stage-'));

try {
  run('npm', ['run', 'zip']);
  run('swift', ['build', '--package-path', 'mac-helper', '-c', 'release']);
  const binaries = output('swift', ['build', '--package-path', 'mac-helper', '-c', 'release', '--show-bin-path']);
  const sourceBinary = join(binaries, 'HuaYueHelper');
  const arch = output('/usr/bin/lipo', ['-archs', sourceBinary]).split(/\s+/).join('-');
  const chromeZip = `huayue-${version}-chrome.zip`;
  const manifest = JSON.parse(await readFile(join(root, 'extension/.output/chrome-mv3/manifest.json'), 'utf8'));
  if (manifest.version !== version) throw new Error('Chrome 扩展与本机助手版本需要同步。');
  await copyFile(join(root, 'extension/.output', chromeZip), join(staging, chromeZip));

  const installer = join(staging, `huayue-${version}-mac-${arch}`);
  const app = join(installer, appName);
  const contents = join(app, 'Contents');
  const executables = join(contents, 'MacOS');
  await mkdir(executables, { recursive: true });
  await copyFile(sourceBinary, join(executables, 'HuaYueHelper'));
  await writeFile(join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>${bundleId}</string>
  <key>CFBundleExecutable</key><string>HuaYueHelper</string>
  <key>CFBundleName</key><string>快译本机助手</string>
  <key>CFBundleDisplayName</key><string>快译本机助手</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>${version}</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
</dict>
</plist>
`);
  run('/usr/bin/plutil', ['-lint', join(contents, 'Info.plist')]);
  run('/usr/bin/codesign', ['--force', '--sign', '-', '--identifier', bundleId, app]);
  run('/usr/bin/codesign', ['--verify', '--strict', app]);
  await copyFile(join(root, 'scripts/install-helper.sh'), join(installer, 'install-helper.sh'));
  for (const [label, command] of [['安装', 'install'], ['卸载', 'uninstall']]) {
    await writeFile(join(installer, `${label}.command`),
      '#!/bin/sh\ncd "$(dirname "$0")" || exit 1\nexec /bin/sh ./install-helper.sh ' + command + ' "$@"\n',
      { mode: 0o755 });
  }
  const macZip = basename(installer) + '.zip';
  run('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', installer, join(staging, macZip)]);
  const files = [chromeZip, macZip];
  const records = await Promise.all(files.map(async (name) =>
    `${createHash('sha256').update(await readFile(join(staging, name))).digest('hex')}  ${name}\n`));
  await writeFile(join(staging, 'SHA256SUMS'), records.join(''));
  for (const name of [...files, 'SHA256SUMS']) await rename(join(staging, name), join(target, name));
  console.log(target);
} finally {
  await rm(staging, { recursive: true, force: true });
}
