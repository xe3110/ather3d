/**
 * Source of the sandbox child process. It is launched as
 * `node --permission --disallow-code-generation-from-strings -e <this>` with an
 * empty environment: the Node permission model denies fs, child processes,
 * workers, addons, WASI and network for the whole process, and the user script
 * additionally runs in a fresh `vm` context containing only the CodeMode globals.
 * Protocol: one JSON payload on stdin → one JSON line on stdout.
 */
export const CHILD_SOURCE = String.raw`'use strict';
const vm = require('node:vm');
const out = (obj) => { process.stdout.write(JSON.stringify(obj) + '\n'); };
let input = '';
process.on('uncaughtException', (e) => { out({ fatal: String(e && e.message || e) }); process.exit(70); });
process.on('unhandledRejection', () => {});
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { input += c; });
process.stdin.on('end', () => {
  const p = JSON.parse(input);
  input = '';
  const ctx = vm.createContext(Object.create(null), {
    name: 'ather3d-codemode',
    codeGeneration: { strings: false, wasm: false },
    microtaskMode: 'afterEvaluate',
  });
  const budget = () => Math.max(1, p.deadline - Date.now());
  try {
    vm.runInContext('(' + p.prelude + ')(globalThis, ' + JSON.stringify(p.snapshot) + ', ' + JSON.stringify(p.version) + ');', ctx, { filename: 'codemode-sdk.js', timeout: budget() });
  } catch (e) {
    out({ fatal: 'sandbox prelude failed: ' + (e && e.message) });
    return;
  }
  let script;
  try {
    script = new vm.Script(
      'globalThis.__codemode_state = { done: false };\n(async () => {\n' + p.js + '\n})().then((v) => { __codemode_state = { done: true, ok: true, value: v }; }, (e) => { __codemode_state = { done: true, ok: false, error: e }; });',
      { filename: 'codemode.ts', lineOffset: -2 },
    );
  } catch (e) {
    const m = /codemode\.ts:(\d+)/.exec(String(e && e.stack));
    out({ ok: false, errors: [{ kind: 'syntax', message: String(e && e.message), ...(m ? { line: Number(m[1]) } : {}) }], logs: [], mutations: [] });
    return;
  }
  try {
    script.runInContext(ctx, { timeout: budget() });
  } catch (e) {
    const msg = String(e && e.message);
    out({ ok: false, errors: [{ kind: /timed out/.test(msg) ? 'timeout' : 'runtime', message: msg }], logs: [], mutations: [] });
    return;
  }
  try {
    const text = vm.runInContext('__codemode_finish(globalThis.__codemode_state)', ctx, { timeout: Math.max(50, budget()) });
    process.stdout.write(text + '\n');
  } catch (e) {
    const msg = String(e && e.message);
    out({ ok: false, errors: [{ kind: /timed out/.test(msg) ? 'timeout' : 'result', message: msg }], logs: [], mutations: [] });
  }
});
`;
