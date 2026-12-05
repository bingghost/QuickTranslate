import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

function navigate(command, file, text, symbol) {
  const lines = readFileSync(file, 'utf8').split('\n');
  const index = lines.findIndex((line) => line.includes(text));
  assert.notEqual(index, -1, file);
  const column = lines[index].indexOf(symbol);
  assert.notEqual(column, -1, symbol);
  return execFileSync(process.execPath, ['scripts/code-nav.mjs', command, file, String(index + 1), String(column + 1)], {
    encoding: 'utf8',
    timeout: 55_000,
  });
}

test('TypeScript 跨文件查找定义和引用', () => {
  const config = 'extension/wxt.config.ts';
  const product = 'extension/product.ts';
  assert.match(navigate('def', config, 'import { name,', 'name'), /extension\/product\.ts:/);
  assert.match(navigate('refs', product, 'const name', 'name'), /extension\/wxt\.config\.ts:/);
});

test('Swift 跨文件查找定义和引用', () => {
  const entry = 'mac-helper/Sources/HuaYueHelper/main.swift';
  const implementation = 'mac-helper/Sources/HuaYueHelper/Bootstrap.swift';
  assert.match(navigate('def', entry, 'print(Bootstrap.versionText()', 'versionText'), /HuaYueHelper\/Bootstrap\.swift:/);
  assert.match(navigate('refs', implementation, 'func versionText', 'versionText'), /HuaYueHelper\/main\.swift:/);
});
