import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/** Load actual source with browser/Workers boundaries replaced by controlled fakes. */
export function loadRuntime<T>(
  url: URL,
  mocks: Record<string, unknown>,
  siteOrigin = 'https://watchsesh.test',
): T {
  const filename = fileURLToPath(url);
  const require = createRequire(url);
  let source = readFileSync(url, 'utf8');
  if (filename.endsWith('.svelte.ts')) {
    source = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
    }).outputText;
    // Compile runes exactly as the extension build does; do not replace state logic.
    source = require('svelte/compiler').compileModule(source, { filename, generate: 'client' }).js
      .code;
  }
  const { outputText } = ts.transpileModule(source, {
    fileName: filename.replace('.svelte.ts', '.ts'),
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function('require', 'exports', '__SITE_ORIGIN__', '__PAIR_LOOPBACK__', outputText)(
    (id: string) => {
      if (Object.hasOwn(mocks, id)) return mocks[id];
      if (id === '../storage/host')
        return {
          loadHost: async () => ({ origin: 'https://watchsesh.test', calls: true }),
          hostOrigin: () => 'https://watchsesh.test',
          hostRevision: () => 0,
          refreshHostCalls: async () => undefined,
        };
      return require(id);
    },
    exports,
    siteOrigin,
    false,
  );
  return exports as T;
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
export const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
