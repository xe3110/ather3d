/**
 * `@ather3d/devtools-bridge` — opt-in, development-only bridge between a live
 * `ather3d` scene and `@ather3d/mcp`. Nothing here runs unless you import it:
 *
 * ```ts
 * if (import.meta.env.DEV) {
 *   const { connectDevtools } = await import('@ather3d/devtools-bridge');
 *   connectDevtools({ scene, renderer });
 * }
 * ```
 */
import { DevtoolsSession, type DevtoolsSessionOptions } from './session.ts';
import {
	ABILITIES,
	BRIDGE_PROTOCOL_VERSION,
	BridgeRequestError,
	type BridgeMethod,
	type BridgeParams,
	type BridgeResult,
	type BridgeToServer,
	type SceneEndpoint,
	type ServerToBridge,
} from './protocol.ts';

export { DevtoolsSession, type DevtoolsSessionOptions } from './session.ts';
export { generateSceneCode, unifiedDiff } from './codegen.ts';
export * from './protocol.ts';

/** Dispatches one bridge RPC against a session (used by both the WebSocket client and in-process endpoints). */
export async function dispatchBridgeRequest<M extends BridgeMethod>(
	session: DevtoolsSession,
	method: M,
	params: BridgeParams<M>,
): Promise<BridgeResult<M>> {
	const p = (params ?? {}) as Record<string, unknown>;
	let result: unknown;
	switch (method as BridgeMethod) {
		case 'scene.snapshot': result = session.snapshot(); break;
		case 'scene.stats': result = session.stats(); break;
		case 'scene.memory': result = session.memory(); break;
		case 'scene.inspect': result = session.inspect(String(p['id'])); break;
		case 'scene.audit': result = session.audit(p); break;
		case 'scene.raycast': result = session.raycast(p as never); break;
		case 'scene.slim': result = session.slim(); break;
		case 'scene.find': result = session.find(p); break;
		case 'scene.query': result = await session.query(p['queries'] as never, (p['mutations'] ?? []) as never); break;
		case 'scene.bake': result = await session.bake(p); break;
		case 'scene.apply': result = await session.edit(p['mutations'] as never, String(p['label'] ?? 'mutation'), p); break;
		case 'scene.measure': result = await session.measure(); break;
		case 'history.undo': result = session.undo(); break;
		case 'history.redo': result = session.redo(); break;
		case 'session.diff': result = session.exportDiff(); break;
		default: throw new BridgeRequestError('unsupported', `unknown bridge method "${String(method)}"`);
	}
	return result as BridgeResult<M>;
}

/** In-process endpoint (headless servers, tests, SSR). Results are JSON round-tripped to match the wire. */
export function createLocalEndpoint(session: DevtoolsSession, description = 'in-process scene'): SceneEndpoint {
	return {
		description,
		async call(method, params) {
			const result = await dispatchBridgeRequest(session, method, params);
			return JSON.parse(JSON.stringify(result ?? null)) as never;
		},
	};
}

export interface ConnectDevtoolsOptions extends Omit<DevtoolsSessionOptions, 'scene'> {
	readonly scene: DevtoolsSessionOptions['scene'];
	/** `@ather3d/mcp --ws-port` endpoint. Default `ws://127.0.0.1:7357`. */
	readonly url?: string;
	readonly reconnect?: boolean;
	readonly onStatus?: (status: 'connecting' | 'open' | 'closed') => void;
}

export interface DevtoolsConnection extends Disposable {
	readonly session: DevtoolsSession;
	close(): void;
}

/** Connects a live scene to a running `@ather3d/mcp` server. Returns a disposable connection. */
export function connectDevtools(options: ConnectDevtoolsOptions): DevtoolsConnection {
	const WS = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket;
	if (!WS) throw new Error('@ather3d/devtools-bridge: no global WebSocket available');
	const session = new DevtoolsSession(options);
	const url = options.url ?? 'ws://127.0.0.1:7357';
	let socket: WebSocket | null = null;
	let closed = false;
	let retry = 250;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const send = (msg: BridgeToServer): void => {
		if (socket?.readyState === 1) socket.send(JSON.stringify(msg));
	};

	const open = (): void => {
		options.onStatus?.('connecting');
		const ws = new WS(url);
		socket = ws;
		ws.onopen = () => {
			retry = 250;
			options.onStatus?.('open');
			send({ type: 'hello', protocol: BRIDGE_PROTOCOL_VERSION, app: session.appName, backend: session.backendKind, readOnly: session.readOnly, abilities: ABILITIES });
		};
		ws.onmessage = (ev: MessageEvent) => {
			let msg: ServerToBridge;
			try {
				msg = JSON.parse(String(ev.data)) as ServerToBridge;
			} catch {
				return;
			}
			if (msg?.type !== 'request' || typeof msg.id !== 'number') return;
			dispatchBridgeRequest(session, msg.method, msg.params).then(
				(result) => send({ type: 'response', id: msg.id, ok: true, result: result ?? null }),
				(err: unknown) =>
					send({
						type: 'response',
						id: msg.id,
						ok: false,
						error: { code: err instanceof BridgeRequestError ? err.code : 'internal', message: err instanceof Error ? err.message : String(err) },
					}),
			);
		};
		ws.onclose = () => {
			options.onStatus?.('closed');
			socket = null;
			if (!closed && options.reconnect !== false) {
				timer = setTimeout(open, retry);
				retry = Math.min(retry * 2, 5000);
			}
		};
		ws.onerror = () => {};
	};
	open();

	const close = (): void => {
		if (closed) return;
		closed = true;
		clearTimeout(timer);
		socket?.close();
		session.dispose();
	};
	return { session, close, [Symbol.dispose]: close };
}
