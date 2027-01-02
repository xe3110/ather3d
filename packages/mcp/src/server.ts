/// <reference types="node" />
import type { SceneEndpoint } from '@ather3d/devtools-bridge/protocol';
import { API_SCHEMA } from '../generated/api-schema.ts';
import { moduleApi, moduleList } from './api.ts';
import { validate, type JsonSchema } from './jsonschema.ts';
import { TOOLS, type ToolContext, type ToolDefinition } from './tools.ts';

export const SERVER_NAME = '@ather3d/mcp';
export const SERVER_VERSION = '0.14.0';
/** Newest first; the server answers with the client's version when supported. */
export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;

export type JsonRpcId = string | number;
export interface JsonRpcRequest {
	readonly jsonrpc: '2.0';
	readonly id?: JsonRpcId;
	readonly method: string;
	readonly params?: Record<string, unknown>;
}
export type JsonRpcResponse =
	| { readonly jsonrpc: '2.0'; readonly id: JsonRpcId | null; readonly result: unknown }
	| { readonly jsonrpc: '2.0'; readonly id: JsonRpcId | null; readonly error: { readonly code: number; readonly message: string; readonly data?: unknown } };

export const RPC = { parse: -32700, invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, internal: -32603, resourceNotFound: -32002 } as const;

export interface McpServerOptions {
	readonly endpoint: SceneEndpoint;
	readonly readOnly?: boolean;
	readonly enableCodeMode?: boolean;
	/** Directory `inspect_asset` may read from (default: cwd). */
	readonly assetRoot?: string;
	readonly log?: (message: string) => void;
}

interface ResourceDefinition {
	readonly uri: string;
	readonly name: string;
	readonly title: string;
	readonly description: string;
	readonly mimeType: string;
	read(): Promise<string>;
}

class RpcError extends Error {
	readonly code: number;
	readonly data: unknown;
	constructor(code: number, message: string, data?: unknown) {
		super(message);
		this.code = code;
		this.data = data;
	}
}

type CodeModeModule = typeof import('@ather3d/codemode');

/** The most characters of changes that an answer lists. */
const MOST = 8000;
/** A script's result with only the first of its changes, if there are many: the agent wrote them, and the scene has them. */
function brief<T extends { readonly diff: { readonly mutations: readonly unknown[] } }>(result: T): T {
	const { mutations } = result.diff;
	let size = 0, n = 0;
	while (n < mutations.length && (size += JSON.stringify(mutations[n]).length) <= MOST) n++;
	return n === mutations.length ? result : { ...result, diff: { ...result.diff, mutations: mutations.slice(0, n), omitted: mutations.length - n } };
}

/**
 * Transport-independent MCP server (JSON-RPC 2.0). One instance per client session;
 * tools and resources are shared definitions bound to a `SceneEndpoint`.
 */
export class McpServer {
	private readonly _endpoint: SceneEndpoint;
	private readonly _readOnly: boolean;
	private readonly _codeMode: boolean;
	private readonly _assetRoot: string;
	private _codeModeWarned = false;
	private readonly _log: (message: string) => void;
	private readonly _inflight = new Map<JsonRpcId, AbortController>();
	private _codeModeModule: Promise<CodeModeModule> | null = null;
	private _initialized = false;
	private _protocolVersion: string = SUPPORTED_PROTOCOL_VERSIONS[0];

	constructor(options: McpServerOptions) {
		this._endpoint = options.endpoint;
		this._readOnly = options.readOnly ?? false;
		this._codeMode = options.enableCodeMode ?? false;
		this._assetRoot = options.assetRoot ?? process.cwd();
		this._log = options.log ?? (() => {});
	}

	get protocolVersion(): string {
		return this._protocolVersion;
	}

	private _loadCodeMode(): Promise<CodeModeModule> {
		this._codeModeModule ??= import('@ather3d/codemode');
		return this._codeModeModule;
	}

	private async _tools(): Promise<ToolDefinition[]> {
		const tools = TOOLS.filter((t) => !(this._readOnly && t.mutates));
		if (!this._codeMode) return tools;
		let mod: CodeModeModule;
		try {
			mod = await this._loadCodeMode();
		} catch (e) {
			// @ather3d/codemode is an optional peer: without it, serve every other tool.
			if (!this._codeModeWarned) this._log(`--enable-codemode: @ather3d/codemode could not be loaded, so execute_codemode is off (${(e as Error).message ?? e})`);
			this._codeModeWarned = true;
			return tools;
		}
		const { CODEMODE_SDK_DTS, executeCodeMode, warmCodeMode } = mod;
		// The first script finds the sandbox and the type-checker started.
		warmCodeMode();
		const codemode: ToolDefinition = {
			name: 'execute_codemode',
			title: 'Execute CodeMode script',
			description: [
				'Run ONE TypeScript/JavaScript script against the live ather3d scene instead of many granular tool calls.',
				'The body runs as an async function in a sandbox (separate permission-restricted process: no fs, network, process, timers, eval).',
				'`return` a JSON value. All mutations apply atomically as one undoable transaction; `dryRun: true` type-checks, returns the diff and estimates draw-call/GPU-memory impact without touching the scene.',
				this._readOnly ? 'THIS SERVER IS READ-ONLY: scripts always run as dry runs.' : '',
				'Globals (exact SDK):',
				'```ts',
				CODEMODE_SDK_DTS.trim(),
				'```',
			]
				.filter(Boolean)
				.join('\n'),
			inputSchema: {
				type: 'object',
				properties: {
					code: { type: 'string', minLength: 1, maxLength: 262144, description: 'Script body (TypeScript or JavaScript).' },
					dryRun: { type: 'boolean', default: false },
					measure: { type: 'boolean', default: true, description: 'measure a frame before and after; false answers sooner, with estimates' },
					fullDiff: { type: 'boolean', default: false, description: 'list every change in the answer, also when there are many' },
					timeoutMs: { type: 'integer', minimum: 50, maximum: 60000, default: 5000 },
				},
				required: ['code'],
				additionalProperties: false,
			},
			annotations: { readOnlyHint: this._readOnly, destructiveHint: !this._readOnly, idempotentHint: false, openWorldHint: false },
			mutates: false,
			handler: async (a, ctx) => {
				const result = await executeCodeMode({
					endpoint: ctx.endpoint,
					code: String(a['code']),
					signal: ctx.signal,
					readOnly: ctx.readOnly,
					version: API_SCHEMA.version,
					...(a['dryRun'] !== undefined ? { dryRun: Boolean(a['dryRun']) } : {}),
					...(a['measure'] !== undefined ? { measure: Boolean(a['measure']) } : {}),
					...(a['timeoutMs'] !== undefined ? { timeoutMs: Number(a['timeoutMs']) } : {}),
				});
				return a['fullDiff'] ? result : brief(result);
			},
		};
		return [...tools, codemode];
	}

	private _resources(): ResourceDefinition[] {
		const json = (v: unknown): string => JSON.stringify(v);
		const list: ResourceDefinition[] = [
			{
				uri: 'ather3d://schema/api',
				name: 'api-schema',
				title: 'ather3d API schema',
				description: `Version-exact (${API_SCHEMA.package}@${API_SCHEMA.version}) TypeScript declarations and module export map, generated from source.`,
				mimeType: 'application/json',
				read: async () => json(API_SCHEMA),
			},
			{
				uri: 'ather3d://schema/modules',
				name: 'api-modules',
				title: 'ather3d modules',
				description: 'What each module exports: a short index. One module’s declarations are at ather3d://schema/api/{module}, such as ather3d://schema/api/physics.',
				mimeType: 'application/json',
				read: async () => json(moduleList()),
			},
			{
				uri: 'ather3d://scene/graph',
				name: 'scene-graph',
				title: 'Live scene graph',
				description: 'Serialised hierarchy: ids, transforms, world bounds, visibility, layer masks, attachments and resources.',
				mimeType: 'application/json',
				read: async () => json(await this._endpoint.call('scene.snapshot', {})),
			},
			{
				uri: 'ather3d://scene/memory',
				name: 'scene-memory',
				title: 'GPU resource registry',
				description: 'Ref-counts, geometries, materials, textures, orphaned handles and estimated VRAM.',
				mimeType: 'application/json',
				read: async () => json(await this._endpoint.call('scene.memory', {})),
			},
			{
				uri: 'ather3d://scene/stats',
				name: 'scene-stats',
				title: 'Frame statistics',
				description: 'Frame time, draw calls, triangles, shader compilations, BVH query timings and active backend.',
				mimeType: 'application/json',
				read: async () => json(await this._endpoint.call('scene.stats', {})),
			},
		];
		if (this._codeMode) {
			list.push({
				uri: 'ather3d://codemode/sdk.d.ts',
				name: 'codemode-sdk',
				title: 'CodeMode SDK stub',
				description: 'Typed globals available to execute_codemode scripts.',
				mimeType: 'text/plain',
				read: async () => (await this._loadCodeMode()).CODEMODE_SDK_DTS,
			});
		}
		return list;
	}

	/** Handles one JSON-RPC message (or batch). Returns `null` for notifications. */
	async handle(message: unknown): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
		if (Array.isArray(message)) {
			if (message.length === 0) return this._error(null, RPC.invalidRequest, 'empty batch');
			const out = (await Promise.all(message.map((m) => this._handleOne(m)))).filter((r): r is JsonRpcResponse => r !== null);
			return out.length ? out : null;
		}
		return this._handleOne(message);
	}

	private _error(id: JsonRpcId | null, code: number, message: string, data?: unknown): JsonRpcResponse {
		return { jsonrpc: '2.0', id, error: data === undefined ? { code, message } : { code, message, data } };
	}

	private async _handleOne(raw: unknown): Promise<JsonRpcResponse | null> {
		const msg = raw as Partial<JsonRpcRequest> & { result?: unknown; error?: unknown };
		if (typeof msg !== 'object' || msg === null || msg.jsonrpc !== '2.0') return this._error(null, RPC.invalidRequest, 'expected a JSON-RPC 2.0 message');
		if (typeof msg.method !== 'string') return null; // a response to a server request (none are sent) — ignore
		const isNotification = msg.id === undefined;
		const id = (msg.id ?? null) as JsonRpcId | null;
		if (id !== null && typeof id !== 'string' && typeof id !== 'number') return this._error(null, RPC.invalidRequest, 'id must be a string or number');
		const params = (msg.params ?? {}) as Record<string, unknown>;
		try {
			const result = await this._dispatch(msg.method, params, id);
			return isNotification ? null : { jsonrpc: '2.0', id, result };
		} catch (e) {
			if (isNotification) return null;
			if (e instanceof RpcError) return this._error(id, e.code, e.message, e.data);
			this._log(`internal error in ${msg.method}: ${(e as Error).stack ?? e}`);
			return this._error(id, RPC.internal, (e as Error).message ?? 'internal error');
		}
	}

	private async _dispatch(method: string, params: Record<string, unknown>, id: JsonRpcId | null): Promise<unknown> {
		switch (method) {
			case 'initialize': {
				const requested = String(params['protocolVersion'] ?? '');
				this._protocolVersion = (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested) ? requested : SUPPORTED_PROTOCOL_VERSIONS[0];
				this._initialized = true;
				return {
					protocolVersion: this._protocolVersion,
					capabilities: { tools: { listChanged: false }, resources: { listChanged: false, subscribe: false } },
					serverInfo: { name: SERVER_NAME, title: 'ather3d scene devtools', version: SERVER_VERSION },
					instructions: [
						`Live ather3d scene via ${this._endpoint.description}${this._readOnly ? ' (READ-ONLY)' : ''}.`,
						'find_nodes gives node ids; search_api gives exact engine signatures and tested examples.',
						'Few calls are faster than many: edit_scene makes many changes and query_scene answers many questions (rays, walking paths, physics, limbs) in one round trip.',
						this._codeMode ? 'Prefer execute_codemode where steps depend on one another: its scripts can ask the scene, too (dry-run first). ' : '',
						'Every mutation is one undoable transaction (undo/redo). Finish with export_diff to hand the user paste-ready code.',
					].join(' '),
				};
			}
			case 'notifications/initialized':
			case 'notifications/roots/list_changed':
				return {};
			case 'notifications/cancelled': {
				const target = params['requestId'] as JsonRpcId | undefined;
				if (target !== undefined) this._inflight.get(target)?.abort(String(params['reason'] ?? 'cancelled by client'));
				return {};
			}
			case 'ping':
				return {};
			case 'tools/list': {
				const tools = await this._tools();
				return { tools: tools.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations })) };
			}
			case 'tools/call':
				return this._callTool(params, id);
			case 'resources/list':
				return { resources: this._resources().map(({ uri, name, title, description, mimeType }) => ({ uri, name, title, description, mimeType })) };
			case 'resources/templates/list':
				return { resourceTemplates: [{ uriTemplate: 'ather3d://schema/api/{module}', name: 'api-module', title: 'One module’s API', description: 'TypeScript declarations and tested examples of one module: core, physics, bake, nav, …', mimeType: 'text/plain' }] };
			case 'resources/read': {
				const uri = String(params['uri'] ?? '');
				const module = /^ather3d:\/\/schema\/api\/([\w-]+)$/.exec(uri), text = module && moduleApi(module[1]!);
				if (text) return { contents: [{ uri, mimeType: 'text/plain', text }] };
				const res = this._resources().find((r) => r.uri === uri);
				if (!res) throw new RpcError(RPC.resourceNotFound, `resource not found: ${uri}`, { uri });
				return { contents: [{ uri, mimeType: res.mimeType, text: await res.read() }] };
			}
			default:
				if (method.startsWith('notifications/')) return {};
				throw new RpcError(RPC.methodNotFound, `method not found: ${method}`);
		}
	}

	private async _callTool(params: Record<string, unknown>, id: JsonRpcId | null): Promise<unknown> {
		if (!this._initialized) this._log('tools/call before initialize (accepted)');
		const name = String(params['name'] ?? '');
		const args = (params['arguments'] ?? {}) as Record<string, unknown>;
		const all = await this._tools();
		const tool = all.find((t) => t.name === name);
		if (!tool) {
			const hidden = this._readOnly && TOOLS.some((t) => t.name === name && t.mutates);
			throw new RpcError(RPC.invalidParams, hidden ? `tool "${name}" is disabled: server started with --read-only` : `unknown tool: ${name}`);
		}
		const problems = validate(tool.inputSchema as JsonSchema, args, 'arguments');
		if (problems.length) return toolResult({ error: 'invalid arguments', problems }, true);

		const controller = new AbortController();
		if (id !== null) this._inflight.set(id, controller);
		const ctx: ToolContext = { endpoint: this._endpoint, signal: controller.signal, assetRoot: this._assetRoot, readOnly: this._readOnly };
		try {
			const result = await tool.handler(args, ctx);
			const failed = typeof result === 'object' && result !== null && (result as { ok?: unknown }).ok === false;
			return toolResult(result, failed);
		} catch (e) {
			const err = e as { code?: string; message?: string };
			return toolResult({ error: err.message ?? String(e), ...(err.code ? { code: err.code } : {}) }, true);
		} finally {
			if (id !== null) this._inflight.delete(id);
		}
	}
}

/** MCP `CallToolResult`: compact JSON text for every client + `structuredContent` for clients that read it. */
export function toolResult(value: unknown, isError = false): { content: Array<{ type: 'text'; text: string }>; structuredContent?: Record<string, unknown>; isError: boolean } {
	const structured = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : { value };
	return { content: [{ type: 'text', text: JSON.stringify(value ?? null) }], structuredContent: structured, isError };
}
