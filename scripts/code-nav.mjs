import { spawn } from 'node:child_process';
import { readFile, realpath } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import rpc from 'vscode-jsonrpc/node';

const { createMessageConnection, StreamMessageReader, StreamMessageWriter } = rpc;
const project = fileURLToPath(new URL('../', import.meta.url));
const methods = { def: 'textDocument/definition', refs: 'textDocument/references' };
const usage = '用法：npm run nav -- <def|refs> <文件> <行> <列>';

function typeScriptLocations(command, workspace, file, line, character) {
  const parsed = ts.getParsedCommandLineOfConfigFile(join(workspace, 'tsconfig.json'), {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
    },
  });
  if (parsed.errors.length) {
    throw new Error(ts.flattenDiagnosticMessageText(parsed.errors[0].messageText, '\n'));
  }

  const service = ts.createLanguageService({
    ...ts.sys,
    getCompilationSettings: () => parsed.options,
    getCurrentDirectory: () => workspace,
    getDefaultLibFileName: ts.getDefaultLibFilePath,
    getScriptFileNames: () => parsed.fileNames,
    getScriptVersion: () => '0',
    getScriptSnapshot: (path) => {
      const text = ts.sys.readFile(path);
      return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
    },
  });
  try {
    const program = service.getProgram();
    const source = program.getSourceFile(file);
    if (!source) throw new Error('该文件不在扩展的 TypeScript 项目中。');
    const offset = source.getPositionOfLineAndCharacter(line, character);
    const hits = command === 'def'
      ? service.getDefinitionAtPosition(file, offset)
      : service.findReferences(file, offset)?.flatMap((symbol) =>
        symbol.references.filter((reference) => !reference.isDefinition),
      );
    return (hits ?? []).map(({ fileName, textSpan }) => ({
      path: fileName,
      ...program.getSourceFile(fileName).getLineAndCharacterOfPosition(textSpan.start),
    }));
  } finally {
    service.dispose();
  }
}

async function swiftLocations(command, workspace, file, text, line, character) {
  const uri = pathToFileURL(file).href;
  const rootUri = pathToFileURL(`${workspace}/`).href;
  const server = spawn('xcrun', ['sourcekit-lsp'], { cwd: workspace, stdio: ['pipe', 'pipe', 'inherit'] });
  const connection = createMessageConnection(
    new StreamMessageReader(server.stdout), new StreamMessageWriter(server.stdin),
  );
  connection.onRequest('workspace/configuration', ({ items }) => items.map(() => null));
  connection.onRequest('client/registerCapability', () => null);
  connection.onNotification('window/logMessage', () => {});
  connection.onClose(() => connection.dispose());
  connection.listen();

  const deadline = setTimeout(() => server.kill(), 45_000);
  try {
    await Promise.race([
      new Promise((_, reject) => server.once('error', reject)),
      connection.sendRequest('initialize', {
        processId: process.pid,
        rootUri,
        workspaceFolders: [{ uri: rootUri, name: 'mac-helper' }],
        capabilities: { general: { positionEncodings: ['utf-16'] } },
      }),
    ]);
    await connection.sendNotification('initialized', {});
    await connection.sendNotification('textDocument/didOpen', {
      textDocument: { uri, languageId: 'swift', version: 1, text },
    });
    // With no index option SourceKit-LSP acknowledges the request before indexing.
    await connection.sendRequest('workspace/synchronize', { index: true });

    const parameters = { textDocument: { uri }, position: { line, character } };
    if (command === 'refs') parameters.context = { includeDeclaration: false };
    const result = await connection.sendRequest(methods[command], parameters);
    const locations = Array.isArray(result) ? result : result ? [result] : [];
    await connection.sendRequest('shutdown');
    await connection.sendNotification('exit');
    return locations.map((location) => {
      const target = location.uri ?? location.targetUri;
      return {
        path: target.startsWith('file:') ? fileURLToPath(target) : target,
        ...(location.range ?? location.targetSelectionRange).start,
      };
    });
  } finally {
    clearTimeout(deadline);
    connection.dispose();
    if (server.exitCode === null) server.kill();
  }
}

async function navigate(command, file, lineArg, columnArg) {
  if (!Object.hasOwn(methods, command) || !file || !/^\d+$/.test(lineArg) || !/^\d+$/.test(columnArg)) {
    throw new Error(usage);
  }
  const sourceFile = await realpath(resolve(project, file));
  const isSwift = extname(sourceFile) === '.swift';
  const workspace = join(project, isSwift ? 'mac-helper' : 'extension');
  const localPath = relative(workspace, sourceFile);
  if (localPath.startsWith('../') || isAbsolute(localPath) || (!isSwift && !/\.[cm]?tsx?$/.test(sourceFile))) {
    throw new Error('请指定 extension/ 中的 TypeScript 文件或 mac-helper/ 中的 Swift 文件。');
  }
  const text = await readFile(sourceFile, 'utf8');
  const line = Number(lineArg) - 1;
  const character = Number(columnArg) - 1;
  const sourceLine = text.split(/\r?\n/)[line];
  if (sourceLine === undefined || character < 0 || character >= sourceLine.length) {
    throw new Error('行或列超出范围。行列从 1 开始，列按 UTF-16 计算。');
  }
  return isSwift
    ? swiftLocations(command, workspace, sourceFile, text, line, character)
    : typeScriptLocations(command, workspace, sourceFile, line, character);
}

try {
  const [command, ...args] = process.argv.slice(2);
  if (command === '--help') {
    console.log(usage);
  } else {
    const locations = await navigate(command, ...args);
    const lines = locations.map(({ path, line, character }) =>
      `${isAbsolute(path) ? relative(project, path) : path}:${line + 1}:${character + 1}`,
    );
    for (const line of [...new Set(lines)].sort()) console.log(line);
    if (!lines.length) console.error('没有找到位置。请检查光标是否落在符号上。');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
