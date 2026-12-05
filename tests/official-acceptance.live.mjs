import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkOfficial } from '../scripts/check-official.mjs';

test('官方验收命令以模拟本机助手走通预检和三个翻译入口', { timeout: 80_000 }, async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'huayue-official-fixture-'));
  try {
    const nodeMain = join(sandbox, 'fixture.cjs');
    const program = join(sandbox, 'native-test');
    const log = join(sandbox, 'translation-calls');
    const manifest = join(sandbox, 'com.huayue.translate.json');
    const pkg = JSON.parse(await readFile('package.json', 'utf8'));
    await writeFile(program, `#!/bin/sh\nexec "${process.execPath}" "${nodeMain}"\n`, { mode: 0o700 });
    await writeFile(nodeMain, `
      const { appendFileSync } = require('node:fs');
      let buffer = Buffer.alloc(0);
      process.stdin.on('data', (part) => {
        buffer = Buffer.concat([buffer, part]);
        while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32LE()) {
          const length = buffer.readUInt32LE();
          const request = JSON.parse(buffer.subarray(4, 4 + length));
          buffer = buffer.subarray(4 + length);
          const { operation, provider, texts, model, deepLPlan, requestId, version } = request;
          const reply = { requestId, version, ok: true };
          if (operation === 'hello') {
            reply.helperVersion = ${JSON.stringify(pkg.version)};
          } else if (operation === 'credentialStatus') {
            reply.configured = true;
          } else {
            appendFileSync(${JSON.stringify(log)}, JSON.stringify({ operation, provider, texts, model, deepLPlan }) + '\\n');
            const translation = '固定文本的模拟译文。';
            reply.translations = texts?.map(() => translation) ?? [translation];
          }
          const body = Buffer.from(JSON.stringify(reply));
          const size = Buffer.alloc(4);
          size.writeUInt32LE(body.length);
          process.stdout.write(Buffer.concat([size, body]));
        }
      });
    `);
    await writeFile(manifest, JSON.stringify({
      name: 'com.huayue.translate',
      description: '快译模拟助手',
      type: 'stdio',
      path: program,
      allowed_origins: ['chrome-extension://mbdmafljahihjiniobcpdccfjkodikjm/'],
    }));

    const preflight = await checkOfficial({}, manifest);
    assert.equal(preflight.mode, 'preflight');
    assert.deepEqual(preflight.results.map(({ status }) => status), ['ready', 'ready', 'ready']);
    await assert.rejects(readFile(log), { code: 'ENOENT' });

    const result = await checkOfficial({ send: true, 'deepl-plan': 'free',
      'openai-model': 'mock-openai', 'claude-model': 'mock-claude' }, manifest);
    assert.equal(result.mode, 'translate');
    assert.deepEqual(result.results.map(({ status }) => status), ['passed', 'passed', 'passed'], JSON.stringify(result));
    assert.ok(result.results.every(({ restored }) => restored === true));
    const calls = (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse);
    for (const provider of ['deepl', 'openai', 'claude']) {
      const matching = calls.filter((item) => item.provider === provider);
      assert.deepEqual(matching.map(({ operation }) => operation), ['testProvider', 'translate', 'translate']);
      assert.ok(matching.slice(1).every(({ texts }) => texts.length === 1 && texts[0].startsWith('The library')));
      if (provider === 'deepl') assert.ok(matching.every(({ deepLPlan }) => deepLPlan === 'free'));
      else assert.ok(matching.every(({ model }) => model === 'mock-' + provider));
    }
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});
