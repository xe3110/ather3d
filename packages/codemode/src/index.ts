/// <reference types="node" />
/**
 * `@ather3d/codemode` — run one agent-written TypeScript/JavaScript script against a
 * typed, sandboxed `ather3d` scene API instead of dozens of granular tool calls.
 */
import type { Ability, FrameSample, Mutation, SceneEndpoint } from '@ather3d/devtools-bridge/protocol';
import { runSandboxed, warmCodeMode, type CodeModeError, type CodeModeLog } from './runner.ts';
import type { Estimate } from './sdk-types.ts';
import { CODEMODE_SDK_DTS } from '../generated/sdk.ts';

export { runSandboxed, transpileCodeMode, typecheckCodeMode, warmCodeMode, type CodeModeError, type CodeModeErrorKind, type CodeModeLog, type SandboxOutcome, type SandboxRunOptions } from './runner.ts';
export type * from './sdk-types.ts';
export { CODEMODE_SDK_DTS };

export interface ExecuteCodeModeInput {
	readonly code: string;
	/** Validate types, compute the diff and estimate impact without touching the live scene. */
	readonly dryRun?: boolean;
	readonly timeoutMs?: number;
	/** Measures a frame before and after (default `true`). `false` answers sooner by a frame, with estimates. */
	readonly measure?: boolean;
}

export interface ExecuteCodeModeOptions extends ExecuteCodeModeInput {
	readonly endpoint: SceneEndpoint;
	readonly signal?: AbortSignal;
	readonly memoryMb?: number;
	/** Default: `true` for dry runs, `false` otherwise (when the `typescript` package is installed). */
	readonly typecheck?: boolean;
	/** Force dry-run semantics (e.g. `--read-only` servers). */
	readonly readOnly?: boolean;
	readonly version?: string;
}

export interface CodeModeDiff {
	/** How many more there were, where the MCP server cut a long list of `mutations` short. */
	readonly omitted?: number;
	readonly applied: boolean;
	readonly transactionId: number | null;
	readonly mutations: readonly Mutation[];
	readonly summary: {
		readonly createdNodes: number;
		readonly updatedNodes: number;
		readonly deletedNodes: number;
		readonly createdResources: number;
		readonly updatedMaterials: number;
		readonly joints: number;
	};
}

export interface CodeModeMetrics {
	readonly executionMs: number;
	readonly totalMs: number;
	/** Main + shadow pass draw calls. */
	readonly drawCallDelta: number;
	readonly gpuMemoryDelta: number;
	readonly source: 'measured' | 'estimated';
	readonly estimated: { readonly before: Estimate; readonly after: Estimate } | null;
	readonly measured: { readonly before: FrameSample; readonly after: FrameSample } | null;
}

export interface CodeModeResult {
	readonly ok: boolean;
	readonly dryRun: boolean;
	readonly result: unknown;
	readonly logs: readonly CodeModeLog[];
	readonly diff: CodeModeDiff;
	readonly metrics: CodeModeMetrics;
	readonly errors: readonly CodeModeError[];
	readonly typechecked: boolean;
}

function summarise(mutations: readonly Mutation[]): CodeModeDiff['summary'] {
	const count = (op: Mutation['op']): number => mutations.filter((m) => m.op === op).length;
	return {
		createdNodes: count('create_node'),
		updatedNodes: new Set(mutations.filter((m) => m.op === 'update_node').map((m) => m.id)).size,
		deletedNodes: count('delete_node'),
		createdResources: count('create_geometry') + count('create_material'),
		updatedMaterials: count('update_material'),
		joints: count('create_joint') - count('delete_joint'),
	};
}

const drawsOf = (e: { drawCalls: number; shadowDrawCalls: number }): number => e.drawCalls + e.shadowDrawCalls;

/** Snapshot → sandbox → (unless dry run) one atomic, undoable `scene.apply` transaction → metrics. */
export async function executeCodeMode(options: ExecuteCodeModeOptions): Promise<CodeModeResult> {
	const t0 = performance.now();
	const dryRun = options.dryRun === true || options.readOnly === true;
	const { endpoint } = options, can = await endpoint.abilities?.(), able = (what: Ability): boolean => !can || can.includes(what);
	const snapshot = await (able('slim') ? endpoint.call('scene.slim', {}) : endpoint.call('scene.snapshot', {}));
	const run = await runSandboxed({
		code: options.code,
		snapshot,
		ask: async (queries, mutations) => {
			if (!able('query')) throw new Error('the app has an older @ather3d/devtools-bridge, which can’t answer: update it');
			return endpoint.call('scene.query', { queries, mutations });
		},
		typecheck: options.typecheck ?? dryRun,
		...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
		...(options.memoryMb !== undefined ? { memoryMb: options.memoryMb } : {}),
		...(options.signal ? { signal: options.signal } : {}),
		...(options.version ? { version: options.version } : {}),
	});
	const errors: CodeModeError[] = [...run.errors];
	if (options.readOnly && options.dryRun === false) {
		errors.push({ kind: 'sandbox', message: 'server is --read-only: the script was evaluated as a dry run and nothing was applied' });
	}

	let applied = false;
	let transactionId: number | null = null;
	let measured: CodeModeMetrics['measured'] = null;
	if (run.ok && !dryRun && run.mutations.length) {
		const measure = options.measure ?? true;
		// Newer bridges measure as they apply: one round trip instead of three.
		const before = measure && !able('edit') ? await endpoint.call('scene.measure', {}) : null;
		try {
			const res = await endpoint.call('scene.apply', { mutations: run.mutations, label: 'execute_codemode', ...(measure && able('edit') ? { measure } : {}) });
			applied = true;
			transactionId = res.transactionId;
			measured = res.measured ?? null;
		} catch (e) {
			errors.push({ kind: 'runtime', message: `apply rejected by the scene (nothing was changed): ${(e as Error).message}` });
		}
		// No baseline frame (app not rendering) → a post-apply frame could not give a delta; skip the wait.
		if (applied && before) {
			const after = await endpoint.call('scene.measure', {});
			if (after) measured = { before, after };
		}
	}
	// The next script finds its process waiting.
	warmCodeMode(false);

	const est = run.estimate;
	const metrics: CodeModeMetrics = {
		executionMs: run.durationMs,
		totalMs: Math.round((performance.now() - t0) * 100) / 100,
		drawCallDelta: measured ? drawsOf(measured.after) - drawsOf(measured.before) : est ? drawsOf(est.after) - drawsOf(est.before) : 0,
		gpuMemoryDelta: measured
			? measured.after.gpuBytes - measured.before.gpuBytes
			: est
				? est.after.resourceBytes + est.after.instanceBytes - (est.before.resourceBytes + est.before.instanceBytes)
				: 0,
		source: measured ? 'measured' : 'estimated',
		estimated: est,
		measured,
	};

	return {
		ok: run.ok && errors.length === 0,
		dryRun,
		result: run.result,
		logs: run.logs,
		diff: { applied, transactionId, mutations: run.mutations, summary: summarise(run.mutations) },
		metrics,
		errors,
		typechecked: run.typechecked,
	};
}
