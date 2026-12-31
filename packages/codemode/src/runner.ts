/// <reference types="node" />
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createRequire } from 'node:module';
import type { Mutation, QueryResult, SceneQuery, SceneSnapshot, SlimSnapshot } from '@ather3d/devtools-bridge/protocol';
import { CHILD_SOURCE } from './child.ts';
import { installCodeModeRuntime } from './prelude.ts';
import type { Estimate } from './sdk-types.ts';
import { typecheckCodeMode, warmTypecheck } from './typecheck.ts';

export { typecheckCodeMode } from './typecheck.ts';

export type CodeModeErrorKind = 'syntax' | 'type' | 'runtime' | 'timeout' | 'memory' | 'aborted' | 'result' | 'sandbox';

export interface CodeModeError {
	readonly kind: CodeModeErrorKind;
	readonly message: string;
	/** 1-based line/column in the submitted source. */
	readonly line?: number;
	readonly column?: number;
	/** TypeScript diagnostic code (`TS2339`, ...) for `kind: 'type'`. */
	readonly code?: string;
	readonly hint?: string;
}

export interface CodeModeLog {
	readonly level: 'log' | 'warn' | 'error';
	readonly message: string;
}

export interface SandboxRunOptions {
	readonly code: string;
	readonly snapshot: SceneSnapshot | SlimSnapshot;
	/** Wall-clock budget for the whole run including startup. Default 5000, max 60000. */
	readonly timeoutMs?: number;
	/** V8 old-space cap for the sandbox process. Default 64. */
	readonly memoryMb?: number;
	readonly signal?: AbortSignal;
	/** Answers what the script asks the live scene (`scene.ray()`, `path()`, …), as it would be after `mutations`. Without it, asking fails. */
	readonly ask?: (queries: readonly SceneQuery[], mutations: readonly Mutation[]) => Promise<readonly QueryResult[]>;
	/** Checks the script against the generated SDK stub, too (requires the `typescript` package). One with type errors has no outcome but those. */
	readonly typecheck?: boolean;
	readonly version?: string;
}

export interface SandboxOutcome {
	readonly ok: boolean;
	readonly result: unknown;
	readonly logs: readonly CodeModeLog[];
	readonly mutations: readonly Mutation[];
	readonly estimate: { readonly before: Estimate; readonly after: Estimate } | null;
	readonly errors: readonly CodeModeError[];
	readonly typechecked: boolean;
	readonly durationMs: number;
}

const PRELUDE_LINE = JSON.stringify(installCodeModeRuntime.toString()) + '\n';
const MAX_STDOUT = 16 * 1024 * 1024;
/** Rounds of questions to the live scene. */
const MAX_ROUNDS = 200;

/** Strips TypeScript types without moving any character, so runtime line/columns map 1:1 to the source. */
export function transpileCodeMode(code: string): { js: string } | { error: CodeModeError } {
	const req = createRequire(import.meta.url);
	const mod = req('node:module') as { stripTypeScriptTypes?: (code: string, opts: { mode: 'strip' }) => string };
	if (typeof mod.stripTypeScriptTypes !== 'function') return { js: code };
	const emit = process.emitWarning;
	try {
		process.emitWarning = (() => {}) as typeof process.emitWarning; // silence the one-time ExperimentalWarning
		// Strip inside the same async-function wrapper the sandbox uses, so top-level `return`/`await` parse.
		const prefix = 'async function __codemode_main() {\n';
		const suffix = '\n}\n';
		const out = mod.stripTypeScriptTypes(prefix + code + suffix, { mode: 'strip' });
		return { js: out.slice(prefix.length, out.length - suffix.length) };
	} catch (e) {
		const err = e as { code?: string; message?: string };
		const unsupported = err.code === 'ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX';
		return {
			error: {
				kind: 'syntax',
				message: String(err.message ?? e).split('\n')[0]!,
				...(unsupported ? { hint: 'CodeMode erases types only: use `as const` objects instead of enums/namespaces/parameter properties.' } : {}),
			},
		};
	} finally {
		process.emitWarning = emit;
	}
}

type Sandbox = ChildProcessWithoutNullStreams;
/** The usual heap, which the process kept ready has. */
const USUAL_MB = 64;
let ready: Sandbox | null = null;

/** Whether the process and its pipes keep this one from ending. */
function hold(child: Sandbox, on: boolean): void {
	for (const x of [child, child.stdin, child.stdout, child.stderr] as unknown as { ref?(): void; unref?(): void }[]) on ? x.ref?.() : x.unref?.();
}

function startSandbox(memoryMb: number): Sandbox {
	const child = spawn(
		process.execPath,
		['--permission', '--disallow-code-generation-from-strings', `--max-old-space-size=${memoryMb}`, '--max-semi-space-size=4', '--no-warnings', '-e', CHILD_SOURCE],
		{ stdio: ['pipe', 'pipe', 'pipe'], env: {}, windowsHide: true },
	);
	child.stdin.on('error', () => {});
	child.stdin.write(PRELUDE_LINE);
	return child;
}

/** Starts the process that the next script will run in, and the type-checker, so that neither is waited for. Each process runs one script. */
export function warmCodeMode(types = true): void {
	if (types) warmTypecheck();
	if (ready) return;
	const child = (ready = startSandbox(USUAL_MB)), gone = (): void => void (ready === child && (ready = null));
	hold(child, false);
	child.once('error', gone).once('exit', gone);
}

function takeSandbox(memoryMb: number): Sandbox {
	const child = memoryMb === USUAL_MB && ready?.exitCode === null && !ready.killed ? ready : null;
	if (!child) return startSandbox(memoryMb);
	ready = null;
	hold(child, true);
	return child;
}

/** Executes a CodeMode script in an isolated, permission-restricted Node process. Never mutates anything itself. */
export async function runSandboxed(options: SandboxRunOptions): Promise<SandboxOutcome> {
	const t0 = performance.now();
	const done = (o: Partial<SandboxOutcome> & { errors: readonly CodeModeError[] }, typechecked = false): SandboxOutcome => ({
		ok: o.errors.length === 0 && (o.ok ?? true),
		result: o.result ?? null,
		logs: o.logs ?? [],
		mutations: o.mutations ?? [],
		estimate: o.estimate ?? null,
		errors: o.errors,
		typechecked,
		durationMs: Math.round((performance.now() - t0) * 100) / 100,
	});
	if (typeof options.code !== 'string' || options.code.length > 256 * 1024) {
		return done({ errors: [{ kind: 'syntax', message: 'code must be a string of at most 256 KiB' }] });
	}
	const timeoutMs = Math.min(Math.max(Math.floor(options.timeoutMs ?? 5000), 50), 60_000);
	const memoryMb = Math.min(Math.max(Math.floor(options.memoryMb ?? 64), 16), 1024);
	if (options.signal?.aborted) return done({ errors: [{ kind: 'aborted', message: 'aborted before start' }] });

	const stripped = transpileCodeMode(options.code), stop = new AbortController();
	// Both at once: a script changes nothing by itself, so one with type errors may run for nothing.
	const checking = options.typecheck || 'error' in stripped ? typecheckCodeMode(options.code, options.signal).catch(() => null) : null;
	const running = 'error' in stripped ? null : execute(stripped.js, options, timeoutMs, memoryMb, stop.signal, done);
	const diags = checking && (await checking), typechecked = !!diags;
	if (diags?.length) {
		stop.abort();
		return done({ errors: options.signal?.aborted ? [{ kind: 'aborted', message: `aborted: ${String(options.signal.reason ?? 'AbortSignal')}` }] : diags }, true);
	}
	if ('error' in stripped) return done({ errors: [stripped.error] }, typechecked);
	return { ...(await running!), typechecked };
}

type Done = (o: Partial<SandboxOutcome> & { errors: readonly CodeModeError[] }) => SandboxOutcome;

function execute(js: string, options: SandboxRunOptions, timeoutMs: number, memoryMb: number, stop: AbortSignal, done: Done): Promise<SandboxOutcome> {
	const deadline = Date.now() + timeoutMs;
	return new Promise<SandboxOutcome>((resolve) => {
		const child = takeSandbox(memoryMb);
		let stdout = '';
		let stderr = '';
		let settled = false;
		let reason: CodeModeError | null = null;
		const finish = (outcome: SandboxOutcome): void => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			options.signal?.removeEventListener('abort', onAbort);
			stop.removeEventListener('abort', onStop);
			resolve(outcome);
		};
		const kill = (err: CodeModeError): void => {
			reason ??= err;
			child.kill('SIGKILL');
		};
		const onAbort = (): void => kill({ kind: 'aborted', message: `aborted: ${String(options.signal?.reason ?? 'AbortSignal')}` });
		const onStop = (): void => kill({ kind: 'type', message: 'type errors' });
		options.signal?.addEventListener('abort', onAbort, { once: true });
		stop.addEventListener('abort', onStop, { once: true });
		const timer = setTimeout(() => kill({ kind: 'timeout', message: `exceeded ${timeoutMs} ms wall-clock budget` }), timeoutMs + 250);

		let rounds = 0;
		const answer = async (text: string): Promise<string> => {
			let count = 1;
			try {
				const { queries, mutations } = (JSON.parse(text) as { ask: { queries: SceneQuery[]; mutations: Mutation[] } }).ask;
				count = queries.length;
				if (!options.ask) throw new Error('there is no live scene to ask');
				return JSON.stringify(await options.ask(queries, mutations));
			} catch (e) {
				return JSON.stringify(Array.from({ length: count }, () => ({ error: (e as Error).message })));
			}
		};
		child.stdout.setEncoding('utf8');
		child.stdout.on('data', (c: string) => {
			stdout += c;
			if (stdout.length > MAX_STDOUT) return kill({ kind: 'result', message: 'sandbox output exceeded 16 MiB' });
			if (!c.endsWith('\n')) return;
			// Its one other line is the outcome: no need to wait until the process has ended.
			if (!stdout.startsWith('{"ask":')) return void (end(0, null), child.kill('SIGKILL'));
			// It waits for answers now, and says nothing more until it has them.
			const asked = stdout;
			stdout = '';
			if (++rounds > MAX_ROUNDS) return kill({ kind: 'runtime', message: `asked the scene more than ${MAX_ROUNDS} times in a row: ask many things at once, with Promise.all` });
			void answer(asked).then((text) => settled || child.stdin.write(text + '\n'));
		});
		child.stderr.setEncoding('utf8');
		child.stderr.on('data', (c: string) => {
			if (stderr.length < 64 * 1024) stderr += c;
		});
		child.on('error', (e) => finish(done({ errors: [{ kind: 'sandbox', message: `failed to start sandbox: ${e.message}` }] })));
		const end = (code: number | null, sig: string | null): void => {
			if (settled) return;
			if (reason) return finish(done({ errors: [reason] }));
			const line = stdout.trim().split('\n').pop() ?? '';
			let parsed: Record<string, unknown> | null = null;
			try {
				parsed = line ? (JSON.parse(line) as Record<string, unknown>) : null;
			} catch {
				parsed = null;
			}
			if (!parsed || typeof parsed['fatal'] === 'string') {
				const oom = /heap out of memory|Allocation failed|OOM/i.test(stderr);
				return finish(
					done(
						{
							errors: [
								oom
									? { kind: 'memory', message: `exceeded the ${memoryMb} MiB sandbox heap limit` }
									: { kind: 'sandbox', message: String(parsed?.['fatal'] ?? `sandbox exited (code ${code}, signal ${sig}) ${stderr.split('\n').slice(0, 3).join(' ')}`.trim()) },
							],
						},
					),
				);
			}
			const outcome = parsed as unknown as SandboxOutcome;
			const errs = (outcome.errors ?? []).map((e) =>
				/did not settle/.test(e.message) && /\bimport\s*\(/.test(options.code)
					? { kind: 'runtime' as const, message: 'dynamic import() is not available in CodeMode', hint: 'Only scene, assets, audit, ather and console exist; modules cannot be loaded.' }
					: e,
			);
			return finish(done({ ...outcome, errors: errs }));
		};
		child.on('close', end);
		child.stdin.write(`${JSON.stringify({ js, version: options.version ?? '', deadline })}\n${JSON.stringify(options.snapshot)}\n`);
	});
}
