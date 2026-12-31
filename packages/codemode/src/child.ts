/**
 * Source of the sandbox child process. It is launched as
 * `node --permission --disallow-code-generation-from-strings -e <this>` with an
 * empty environment: the Node permission model denies fs, child processes,
 * workers, addons, WASI and network for the whole process, and the user script
 * additionally runs in a fresh `vm` context containing only the CodeMode globals.
 *
 * It may be started before there is a script, and runs exactly one. Protocol, a line each: the prelude's source, as JSON;
 * then `{ js, version, deadline }`, and the snapshot. It answers `{ ask }` for each round of questions to the live scene,
 * and is sent the answers as a line; its last line is the outcome.
 */
export const CHILD_SOURCE = String.raw`'use strict';
const vm = require('node:vm');
const out = (obj) => { process.stdout.write(JSON.stringify(obj) + '\n'); };
process.on('uncaughtException', (e) => { out({ fatal: String(e && e.message || e) }); process.exit(70); });
process.on('unhandledRejection', () => {});
const ctx = vm.createContext(Object.create(null), {
  name: 'ather3d-codemode',
  codeGeneration: { strings: false, wasm: false },
  microtaskMode: 'afterEvaluate',
});
let install, run, budget, done = false;
const end = (obj) => { done = true; if (obj) out(obj); process.stdin.destroy(); };
const failed = (e, kind) => { const msg = String(e && e.message); end({ ok: false, errors: [{ kind: /timed out/.test(msg) ? 'timeout' : kind, message: msg }], logs: [], mutations: [] }); };
// After each turn of the script: the outcome, or what it asks.
const settle = () => {
  let ask = '';
  try {
    if (!vm.runInContext('globalThis.__codemode_state.done', ctx, { timeout: budget() })) ask = vm.runInContext('__codemode_asks()', ctx, { timeout: budget() });
  } catch (e) { return failed(e, 'runtime'); }
  if (ask) return void process.stdout.write('{"ask":' + ask + '}\n');
  try {
    process.stdout.write(vm.runInContext('__codemode_finish(globalThis.__codemode_state)', ctx, { timeout: Math.max(50, budget()) }) + '\n');
    end();
  } catch (e) { failed(e, 'result'); }
};
const start = (snapshot) => {
  try {
    // Only strings go in, and nothing but the prelude is there yet.
    install(snapshot, run.version);
  } catch (e) { return end({ fatal: 'sandbox prelude failed: ' + (e && e.message) }); }
  let script;
  try {
    script = new vm.Script(
      'globalThis.__codemode_state = { done: false };\n(async () => {\n' + run.js + '\n})().then((v) => { __codemode_state = { done: true, ok: true, value: v }; }, (e) => { __codemode_state = { done: true, ok: false, error: e }; });',
      { filename: 'codemode.ts', lineOffset: -2 },
    );
  } catch (e) {
    const m = /codemode\.ts:(\d+)/.exec(String(e && e.stack));
    return end({ ok: false, errors: [{ kind: 'syntax', message: String(e && e.message), ...(m ? { line: Number(m[1]) } : {}) }], logs: [], mutations: [] });
  }
  try { script.runInContext(ctx, { timeout: budget() }); } catch (e) { return failed(e, 'runtime'); }
  settle();
};
const line = (text) => {
  if (done) return;
  if (!install) {
    install = vm.runInContext('((f) => (snapshot, version) => f(globalThis, snapshot, version))(' + JSON.parse(text) + ')', ctx, { filename: 'codemode-sdk.js' });
  } else if (!run) {
    run = JSON.parse(text);
    budget = () => Math.max(1, run.deadline - Date.now());
  } else if (start.ran) {
    try { vm.runInContext('__codemode_answer(' + JSON.stringify(text) + ')', ctx, { timeout: budget() }); } catch (e) { return failed(e, 'runtime'); }
    settle();
  } else { start.ran = true; start(text); }
};
let parts = [];
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => {
  let at;
  while ((at = c.indexOf('\n')) >= 0) { parts.push(c.slice(0, at)); const text = parts.join(''); parts = []; c = c.slice(at + 1); line(text); }
  if (c) parts.push(c);
});
`;
