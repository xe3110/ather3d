/// <reference types="node" />
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { Duplex } from 'node:stream';
import {
	BRIDGE_PROTOCOL_VERSION,
	BridgeRequestError,
	type BridgeHello,
	type BridgeMethod,
	type BridgeParams,
	type BridgeResult,
	type BridgeToServer,
	type SceneEndpoint,
	type ServerToBridge,
} from '@ather3d/devtools-bridge/protocol';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MESSAGE = 64 * 1024 * 1024;

/** Allows non-browser clients (no Origin) and loopback origins, plus an explicit allowlist. */
export function isAllowedOrigin(origin: string | undefined, allowlist: readonly string[]): boolean {
	if (!origin) return true;
	if (allowlist.includes('*') || allowlist.includes(origin)) return true;
	try {
		const host = new URL(origin).hostname;
		return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
	} catch {
		return false;
	}
}

/** Minimal RFC 6455 server-side connection: text frames, fragmentation, ping/pong, close. */
class WsConnection {
	private _buf: Buffer = Buffer.alloc(0);
	private _fragments: Buffer[] = [];
	private _closed = false;
	onText: (text: string) => void = () => {};
	onClose: () => void = () => {};

	private readonly _socket: Duplex;

	constructor(socket: Duplex) {
		this._socket = socket;
		const _socket = socket;
		_socket.on('data', (chunk: Buffer) => this._onData(chunk));
		_socket.on('close', () => this._finish());
		_socket.on('error', () => this._finish());
	}

	private _finish(): void {
		if (this._closed) return;
		this._closed = true;
		this.onClose();
	}

	private _frame(opcode: number, payload: Buffer): Buffer {
		const len = payload.length;
		const head = len < 126 ? Buffer.alloc(2) : len < 65536 ? Buffer.alloc(4) : Buffer.alloc(10);
		head[0] = 0x80 | opcode;
		if (len < 126) head[1] = len;
		else if (len < 65536) {
			head[1] = 126;
			head.writeUInt16BE(len, 2);
		} else {
			head[1] = 127;
			head.writeBigUInt64BE(BigInt(len), 2);
		}
		return Buffer.concat([head, payload]);
	}

	send(text: string): void {
		if (!this._closed) this._socket.write(this._frame(0x1, Buffer.from(text, 'utf8')));
	}

	close(code = 1000): void {
		if (this._closed) return;
		const p = Buffer.alloc(2);
		p.writeUInt16BE(code);
		this._socket.end(this._frame(0x8, p));
		this._finish();
	}

	private _onData(chunk: Buffer): void {
		this._buf = this._buf.length ? Buffer.concat([this._buf, chunk]) : chunk;
		for (;;) {
			const b = this._buf;
			if (b.length < 2) return;
			const fin = (b[0]! & 0x80) !== 0;
			const opcode = b[0]! & 0x0f;
			const masked = (b[1]! & 0x80) !== 0;
			let len = b[1]! & 0x7f;
			let off = 2;
			if (len === 126) {
				if (b.length < 4) return;
				len = b.readUInt16BE(2);
				off = 4;
			} else if (len === 127) {
				if (b.length < 10) return;
				const big = b.readBigUInt64BE(2);
				if (big > BigInt(MAX_MESSAGE)) return this.close(1009);
				len = Number(big);
				off = 10;
			}
			if (!masked) return this.close(1002); // clients MUST mask
			if (len > MAX_MESSAGE) return this.close(1009);
			if (b.length < off + 4 + len) return;
			const mask = b.subarray(off, off + 4);
			const payload = Buffer.from(b.subarray(off + 4, off + 4 + len));
			for (let i = 0; i < payload.length; i++) payload[i]! ^= mask[i & 3]!;
			this._buf = b.subarray(off + 4 + len);

			if (opcode === 0x8) return this.close();
			if (opcode === 0x9) {
				this._socket.write(this._frame(0xa, payload));
				continue;
			}
			if (opcode === 0xa) continue;
			if (opcode === 0x1 || opcode === 0x2 || opcode === 0x0) {
				this._fragments.push(payload);
				if (this._fragments.reduce((s, f) => s + f.length, 0) > MAX_MESSAGE) return this.close(1009);
				if (fin) {
					const msg = Buffer.concat(this._fragments);
					this._fragments = [];
					this.onText(msg.toString('utf8'));
				}
				continue;
			}
			return this.close(1002);
		}
	}
}

export interface BridgeHubOptions {
	readonly port: number;
	readonly host?: string;
	readonly allowedOrigins?: readonly string[];
	readonly requestTimeoutMs?: number;
	/** How long a call waits for a browser bridge to (re)connect. Default 3000. */
	readonly connectTimeoutMs?: number;
	readonly log?: (message: string) => void;
}

interface Pending {
	resolve(v: unknown): void;
	reject(e: Error): void;
	timer: ReturnType<typeof setTimeout>;
}

/**
 * WebSocket hub the browser-side `connectDevtools()` dials into (browsers cannot
 * host servers). Acts as a `SceneEndpoint` for the MCP server: the most recent
 * bridge that completed the `hello` handshake is the active scene.
 */
export class BridgeHub implements SceneEndpoint {
	private readonly _server: Server;
	private readonly _opts: BridgeHubOptions;
	private _active: { conn: WsConnection; hello: BridgeHello } | null = null;
	private readonly _pending = new Map<number, Pending>();
	private _waiters: Array<() => void> = [];
	private _seq = 1;

	constructor(options: BridgeHubOptions) {
		this._opts = options;
		this._server = createServer((_req, res) => {
			res.writeHead(426, { 'content-type': 'text/plain' }).end('ather3d devtools bridge: WebSocket upgrade required\n');
		});
		this._server.on('upgrade', (req, socket) => this._upgrade(req, socket));
	}

	get description(): string {
		return this._active ? `browser bridge "${this._active.hello.app}" (${this._active.hello.backend}) on ws://${this._opts.host ?? '127.0.0.1'}:${this.port}` : `WebSocket bridge on ws://${this._opts.host ?? '127.0.0.1'}:${this.port} (waiting for connectDevtools())`;
	}

	get connected(): boolean {
		return this._active !== null;
	}

	get port(): number {
		const addr = this._server.address();
		return typeof addr === 'object' && addr ? addr.port : this._opts.port;
	}

	listen(): Promise<void> {
		return new Promise((resolve, reject) => {
			this._server.once('error', reject);
			this._server.listen(this._opts.port, this._opts.host ?? '127.0.0.1', () => {
				this._server.off('error', reject);
				resolve();
			});
		});
	}

	close(): Promise<void> {
		this._active?.conn.close(1001);
		for (const p of this._pending.values()) {
			clearTimeout(p.timer);
			p.reject(new Error('bridge hub closed'));
		}
		this._pending.clear();
		return new Promise((resolve) => this._server.close(() => resolve()));
	}

	private _upgrade(req: IncomingMessage, socket: Duplex): void {
		const key = req.headers['sec-websocket-key'];
		const origin = req.headers.origin;
		const reject = (status: string): void => {
			socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
		};
		if (String(req.headers.upgrade).toLowerCase() !== 'websocket' || typeof key !== 'string' || req.headers['sec-websocket-version'] !== '13') return reject('400 Bad Request');
		if (!isAllowedOrigin(origin, this._opts.allowedOrigins ?? [])) {
			this._opts.log?.(`rejected bridge connection from origin ${origin}`);
			return reject('403 Forbidden');
		}
		const accept = createHash('sha1').update(key + WS_GUID).digest('base64');
		socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
		const conn = new WsConnection(socket);
		conn.onText = (text) => this._onMessage(conn, text);
		conn.onClose = () => {
			if (this._active?.conn === conn) {
				this._active = null;
				this._opts.log?.('bridge disconnected');
				for (const [id, p] of this._pending) {
					clearTimeout(p.timer);
					p.reject(new BridgeRequestError('internal', 'bridge disconnected before responding'));
					this._pending.delete(id);
				}
			}
		};
	}

	private _onMessage(conn: WsConnection, text: string): void {
		let msg: BridgeToServer;
		try {
			msg = JSON.parse(text) as BridgeToServer;
		} catch {
			return;
		}
		if (msg.type === 'hello') {
			if (msg.protocol !== BRIDGE_PROTOCOL_VERSION) {
				this._opts.log?.(`bridge protocol ${msg.protocol} unsupported (want ${BRIDGE_PROTOCOL_VERSION})`);
				return conn.close(1008);
			}
			if (this._active && this._active.conn !== conn) this._active.conn.close(1001);
			this._active = { conn, hello: msg };
			this._opts.log?.(`bridge connected: ${msg.app} (${msg.backend}${msg.readOnly ? ', read-only' : ''})`);
			const waiters = this._waiters;
			this._waiters = [];
			waiters.forEach((w) => w());
			return;
		}
		if (msg.type === 'response' && this._active?.conn === conn) {
			const p = this._pending.get(msg.id);
			if (!p) return;
			this._pending.delete(msg.id);
			clearTimeout(p.timer);
			if (msg.ok) p.resolve(msg.result);
			else p.reject(new BridgeRequestError(msg.error.code, msg.error.message));
		}
	}

	private async _waitForBridge(): Promise<{ conn: WsConnection; hello: BridgeHello }> {
		if (this._active) return this._active;
		const ms = this._opts.connectTimeoutMs ?? 3000;
		await new Promise<void>((resolve, reject) => {
			const timer = setTimeout(() => {
				this._waiters = this._waiters.filter((w) => w !== done);
				reject(
					new BridgeRequestError(
						'unsupported',
						`no ather3d scene connected. In your app (dev only): \`if (import.meta.env.DEV) (await import('@ather3d/devtools-bridge')).connectDevtools({ scene, renderer, url: 'ws://127.0.0.1:${this.port}' })\`, or start the server with --scene demo.`,
					),
				);
			}, ms);
			const done = (): void => {
				clearTimeout(timer);
				resolve();
			};
			this._waiters.push(done);
		});
		return this._active!;
	}

	async abilities(): Promise<readonly string[]> {
		return (await this._waitForBridge()).hello.abilities ?? [];
	}

	async call<M extends BridgeMethod>(method: M, params: BridgeParams<M>): Promise<BridgeResult<M>> {
		const { conn } = await this._waitForBridge();
		const id = this._seq++;
		// Baking says itself how long it may take; a look at physics or a big scene's ground can take a while.
		const ms = this._opts.requestTimeoutMs ?? (method === 'scene.bake' ? ((params as { maxSeconds?: number }).maxSeconds ?? 60) * 1000 + 60_000 : method === 'scene.query' ? 60_000 : 15_000);
		return new Promise<BridgeResult<M>>((resolve, reject) => {
			const timer = setTimeout(() => {
				this._pending.delete(id);
				reject(new BridgeRequestError('internal', `bridge did not answer ${method} within ${ms} ms`));
			}, ms);
			this._pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
			conn.send(JSON.stringify({ type: 'request', id, method, params } as ServerToBridge));
		});
	}
}
