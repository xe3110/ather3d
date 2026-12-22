/// <reference types="node" />
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Mutation, SceneSnapshot } from '@ather3d/devtools-bridge/protocol';
import { CHILD_SOURCE } from './child.ts';
import { installCodeModeRuntime } from './prelude.ts';
import { CODEMODE_SDK_DTS } from '../generated/sdk.ts';
import type { Estimate } from './sdk-types.ts';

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
	readonly snapshot: SceneSnapshot;
	/** Wall-clock budget for the whole run including startup. Default 5000, max 60000. */
	readonly timeoutMs?: number;
	/** V8 old-space cap for the sandbox process. Default 64. */
	readonly memoryMb?: number;
	readonly signal?: AbortSignal;
	/** Run `tsc` against the generated SDK stub before executing (requires the `typescript` package). */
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

const PRELUDE_SOURCE = installCodeModeRuntime.toString();
const MAX_STDOUT = 16 * 1024 * 1024;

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

function resolveTsc(): string | null {
	// Resolve from this package first, then from the host project (bundled servers).
	for (const from of [import.meta.url, path.join(process.cwd(), 'package.json')]) {
		try {
			const req = createRequire(from);
			const pkgJson = req.resolve('typescript/package.json');
			const pkg = req(pkgJson) as { bin?: string | Record<string, string> };
			const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.['tsc'];
			if (bin) return path.join(path.dirname(pkgJson), bin);
		} catch {
			// try the next location
		}
	}
	return null;
}

/** Type-checks a script against the CodeMode SDK stub. Returns `null` when TypeScript is unavailable. */
export async function typecheckCodeMode(code: string, signal?: AbortSignal): Promise<CodeModeError[] | null> {
	const tsc = resolveTsc();
	if (!tsc) return null;
	const dir = await mkdtemp(path.join(tmpdir(), 'ather3d-codemode-'));
	try {
		// Script body wrapped exactly like the runtime (one line above the body).
		await writeFile(path.join(dir, 'sdk.d.ts'), CODEMODE_SDK_DTS);
		await writeFile(path.join(dir, 'codemode.ts'), `async function __codemode_main(): Promise<unknown> {\n${code}\n}\n`);
		await writeFile(
			path.join(dir, 'tsconfig.json'),
			JSON.stringify({ compilerOptions: { target: 'ES2024', lib: ['ES2024'], strict: true, noEmit: true, types: [], skipLibCheck: true, noUnusedLocals: false }, files: ['sdk.d.ts', 'codemode.ts'] }),
		);
		const output = await new Promise<string>((resolve, reject) => {
			const child = spawn(process.execPath, [tsc, '-p', dir, '--pretty', 'false'], { stdio: ['ignore', 'pipe', 'pipe'], signal });
			let text = '';
			child.stdout.on('data', (c: Buffer) => (text += c));
			child.stderr.on('data', (c: Buffer) => (text += c));
			child.on('error', reject);
			child.on('close', () => resolve(text));
		});
		const errors: CodeModeError[] = [];
		for (const m of output.matchAll(/codemode\.ts\((\d+),(\d+)\): error (TS\d+): (.+)/g)) {
			const line = Number(m[1]) - 1;
			if (line < 1) continue;
			const message = m[4]!.trim();
			const hint = /Cannot find name '(\w+)'/.test(message)
				? 'Only scene, assets, audit, ather and console are global in CodeMode.'
				: /does not exist on type/.test(message)
					? 'Check the CodeMode SDK stub for the exact member names.'
					: undefined;
			errors.push({ kind: 'type', message, line, column: Number(m[2]), code: m[3]!, ...(hint ? { hint } : {}) });
		}
		return errors;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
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

	const stripped = transpileCodeMode(options.code);
	let typechecked = false;
	if (options.typecheck || 'error' in stripped) {
		const diags = await typecheckCodeMode(options.code, options.signal).catch(() => null);
		if (diags !== null) {
			typechecked = true;
			if (diags.length) return done({ errors: diags }, true);
		}
	}
	if ('error' in stripped) return done({ errors: [stripped.error] }, typechecked);

	const deadline = Date.now() + timeoutMs;
	return new Promise<SandboxOutcome>((resolve) => {
		const child = spawn(
			process.execPath,
			['--permission', '--disallow-code-generation-from-strings', `--max-old-space-size=${memoryMb}`, '--max-semi-space-size=4', '--no-warnings', '-e', CHILD_SOURCE],
			{ stdio: ['pipe', 'pipe', 'pipe'], env: {}, windowsHide: true },
		);
		let stdout = '';
		let stderr = '';
		let settled = false;
		let reason: CodeModeError | null = null;
		const finish = (outcome: SandboxOutcome): void => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			options.signal?.removeEventListener('abort', onAbort);
			resolve(outcome);
		};
		const kill = (err: CodeModeError): void => {
			reason ??= err;
			child.kill('SIGKILL');
		};
		const onAbort = (): void => kill({ kind: 'aborted', message: `aborted: ${String(options.signal?.reason ?? 'AbortSignal')}` });
		options.signal?.addEventListener('abort', onAbort, { once: true });
		const timer = setTimeout(() => kill({ kind: 'timeout', message: `exceeded ${timeoutMs} ms wall-clock budget` }), timeoutMs + 250);

		child.stdout.setEncoding('utf8');
		child.stdout.on('data', (c: string) => {
			stdout += c;
			if (stdout.length > MAX_STDOUT) kill({ kind: 'result', message: 'sandbox output exceeded 16 MiB' });
		});
		child.stderr.setEncoding('utf8');
		child.stderr.on('data', (c: string) => {
			if (stderr.length < 64 * 1024) stderr += c;
		});
		child.on('error', (e) => finish(done({ errors: [{ kind: 'sandbox', message: `failed to start sandbox: ${e.message}` }] }, typechecked)));
		child.on('close', (code, sig) => {
			if (reason) return finish(done({ errors: [reason] }, typechecked));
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
						typechecked,
					),
				);
			}
			const outcome = parsed as unknown as SandboxOutcome;
			const errs = (outcome.errors ?? []).map((e) =>
				/did not settle/.test(e.message) && /\bimport\s*\(/.test(options.code)
					? { kind: 'runtime' as const, message: 'dynamic import() is not available in CodeMode', hint: 'Only scene, assets, audit, ather and console exist; modules cannot be loaded.' }
					: e,
			);
			return finish(done({ ...outcome, errors: errs }, typechecked));
		});
		child.stdin.on('error', () => {});
		child.stdin.end(JSON.stringify({ js: stripped.js, prelude: PRELUDE_SOURCE, snapshot: JSON.stringify(options.snapshot), version: options.version ?? '0.1.0', deadline }));
	});
}
