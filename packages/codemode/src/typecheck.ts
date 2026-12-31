/// <reference types="node" />
// Type-checks scripts against the SDK stub. TypeScript is kept loaded between checks: from version 7 on as its own process,
// before that in this one.
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CODEMODE_SDK_DTS } from '../generated/sdk.ts';
import type { CodeModeError } from './runner.ts';

/** What is wrong with a script, by 0-based lines and columns of the wrapped text. */
type Problem = { line: number; column: number; code: number; message: string };
type Checker = (text: string) => Promise<Problem[]>;

// Only the parts used here: `typescript` is an optional peer, of any version from 5.8 on.
interface NativeDiagnostic { readonly code: number; readonly text: string; readonly category: number; readonly startPosition?: { readonly line: number; readonly character: number } }
interface Held { ref?(): void; unref?(): void }
interface NativeProgram { getSyntacticDiagnostics(file: string): Promise<readonly NativeDiagnostic[]>; getSemanticDiagnostics(file: string): Promise<readonly NativeDiagnostic[]>; dispose(): Promise<void> }
interface Native {
	readonly API: new (options: { cwd: string }) => { createProgram(files: readonly string[], options: object): Promise<NativeProgram>; close(): Promise<void>; client?: { process?: Held & { stdin?: Held; stdout?: Held } } };
	readonly ScriptTarget: { readonly ES2024: number };
}
interface SourceFile { getLineAndCharacterOfPosition(at: number): { line: number; character: number } }
interface Classic {
	readonly ScriptTarget: { readonly ES2024: number };
	createSourceFile(name: string, text: string, target: number): SourceFile;
	createCompilerHost(options: object): { getSourceFile(name: string, target: number): SourceFile | undefined; readFile(name: string): string | undefined; fileExists(name: string): boolean };
	createProgram(files: readonly string[], options: object, host: object, old?: object): { getSourceFile(name: string): SourceFile; getSyntacticDiagnostics(f: SourceFile): readonly ClassicDiagnostic[]; getSemanticDiagnostics(f: SourceFile): readonly ClassicDiagnostic[] };
	flattenDiagnosticMessageText(m: unknown, newLine: string): string;
}
interface ClassicDiagnostic { readonly code: number; readonly start?: number; readonly messageText: unknown }

const OPTIONS = { strict: true, noEmit: true, types: [], skipLibCheck: true };

async function native(entry: string): Promise<Checker> {
	const { API, ScriptTarget } = (await import(pathToFileURL(entry).href)) as Native;
	const dir = mkdtempSync(path.join(tmpdir(), 'ather3d-codemode-')), sdk = path.join(dir, 'sdk.d.ts');
	process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
	writeFileSync(sdk, CODEMODE_SDK_DTS);
	const api = new API({ cwd: dir });
	let seq = 0, busy = 0;
	/** It waits for more work, which keeps this process from ending only while a check runs. */
	const hold = (): void => {
		const child = api.client?.process;
		for (const x of [child, child?.stdin, child?.stdout]) busy ? x?.ref?.() : x?.unref?.();
	};
	return async (text) => {
		const file = path.join(dir, `codemode${seq++}.ts`);
		busy++;
		hold();
		try {
			await writeFile(file, text);
			const program = await api.createProgram([sdk, file], { ...OPTIONS, target: ScriptTarget.ES2024, lib: ['lib.es2024.d.ts'] });
			try {
				const syntax = await program.getSyntacticDiagnostics(file), all = syntax.length ? syntax : await program.getSemanticDiagnostics(file);
				return all.filter((d) => d.category === 1).map((d) => ({ line: d.startPosition?.line ?? 0, column: d.startPosition?.character ?? 0, code: d.code, message: d.text }));
			} finally {
				await program.dispose();
			}
		} finally {
			busy--;
			hold();
			await rm(file, { force: true });
		}
	};
}

function classic(ts: Classic): Checker {
	const options = { ...OPTIONS, target: ts.ScriptTarget.ES2024, lib: ['lib.es2024.d.ts'] }, host = ts.createCompilerHost(options), kept = new Map<string, SourceFile | undefined>();
	const own = new Map([['/sdk.d.ts', ts.createSourceFile('/sdk.d.ts', CODEMODE_SDK_DTS, options.target)]]);
	const files = { ...host, getSourceFile: (name: string, target: number) => own.get(name) ?? (kept.has(name) ? kept.get(name) : (kept.set(name, host.getSourceFile(name, target)), kept.get(name))), fileExists: (name: string) => own.has(name) || host.fileExists(name) };
	let last: object | undefined;
	return async (text) => {
		own.set('/codemode.ts', ts.createSourceFile('/codemode.ts', text, options.target));
		const program = ts.createProgram(['/sdk.d.ts', '/codemode.ts'], options, files, last), file = program.getSourceFile('/codemode.ts');
		last = program;
		const syntax = program.getSyntacticDiagnostics(file), all = syntax.length ? syntax : program.getSemanticDiagnostics(file);
		return all.map((d) => {
			const at = file.getLineAndCharacterOfPosition(d.start ?? 0);
			return { line: at.line, column: at.character, code: d.code, message: ts.flattenDiagnosticMessageText(d.messageText, '\n') };
		});
	};
}

/** For versions with neither interface: a new process each time. */
async function spawned(tsc: string, text: string): Promise<Problem[]> {
	const dir = await mkdtemp(path.join(tmpdir(), 'ather3d-codemode-'));
	try {
		await Promise.all([writeFile(path.join(dir, 'sdk.d.ts'), CODEMODE_SDK_DTS), writeFile(path.join(dir, 'codemode.ts'), text), writeFile(path.join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { ...OPTIONS, target: 'ES2024', lib: ['ES2024'] }, files: ['sdk.d.ts', 'codemode.ts'] }))]);
		const output = await new Promise<string>((resolve) => execFile(process.execPath, [tsc, '-p', dir, '--pretty', 'false'], { maxBuffer: 1 << 26 }, (_e, stdout) => resolve(stdout)));
		return [...output.matchAll(/codemode\.ts\((\d+),(\d+)\): error TS(\d+): (.+)/g)].map((m) => ({ line: Number(m[1]) - 1, column: Number(m[2]) - 1, code: Number(m[3]), message: m[4]!.trim() }));
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

async function load(): Promise<Checker | null> {
	// From this package first, then from the host project (bundled servers).
	for (const from of [import.meta.url, path.join(process.cwd(), 'package.json')]) {
		const req = createRequire(from);
		try {
			return await native(req.resolve('typescript/async'));
		} catch {
			// Older than 7, or not there.
		}
		try {
			const ts = req('typescript') as Partial<Classic>;
			if (ts.createProgram) return classic(ts as Classic);
		} catch {
			// Not there.
		}
		try {
			const tsc = path.join(path.dirname(req.resolve('typescript/package.json')), 'bin/tsc');
			return (text) => spawned(tsc, text);
		} catch {
			// Try the next location.
		}
	}
	return null;
}

let checker: Promise<Checker | null> | undefined;
const wrap = (code: string): string => `async function __codemode_main(): Promise<unknown> {\n${code}\n}\n`;

/** Loads TypeScript ahead of the first check. */
export function warmTypecheck(): void {
	checker ??= load().then(async (check) => {
		await check?.(wrap(''));
		return check;
	}).catch(() => null);
}

/** Type-checks a script against the CodeMode SDK stub. Returns `null` when TypeScript is unavailable, or `signal` aborts first. */
export async function typecheckCodeMode(code: string, signal?: AbortSignal): Promise<CodeModeError[] | null> {
	warmTypecheck();
	const check = await checker!;
	if (!check || signal?.aborted) return null;
	let found: Problem[] | null;
	try {
		found = await Promise.race([check(wrap(code)), new Promise<null>((done) => signal?.addEventListener('abort', () => done(null), { once: true }))]);
	} catch {
		// It may have crashed: the next check starts it anew.
		checker = undefined;
		return null;
	}
	return found && found.filter((d) => d.line > 0).map(({ line, column, code: n, message }) => {
		const hint = /Cannot find name '(\w+)'/.test(message)
			? 'Only scene, assets, audit, ather and console are global in CodeMode.'
			: /does not exist (on|in) type/.test(message)
				? 'Check the CodeMode SDK stub for the exact member names.'
				: undefined;
		// The body starts on the second line of the wrapped text.
		return { kind: 'type' as const, message, line, column: column + 1, code: `TS${n}`, ...(hint ? { hint } : {}) };
	});
}
