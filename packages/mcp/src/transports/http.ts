/// <reference types="node" />
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { RPC, SUPPORTED_PROTOCOL_VERSIONS, type McpServer } from '../server.ts';
import { isAllowedOrigin } from '../ws.ts';

export interface HttpTransportOptions {
	readonly port: number;
	readonly host?: string;
	/** Path of the single MCP endpoint. Default `/mcp`. */
	readonly path?: string;
	readonly allowedOrigins?: readonly string[];
	readonly maxBodyBytes?: number;
}

/**
 * MCP Streamable HTTP transport (single endpoint, POST → JSON or one-shot SSE
 * response, `Mcp-Session-Id` sessions, DELETE to end a session). Binds to loopback
 * and validates `Origin` (DNS-rebinding protection) as the spec requires.
 */
export async function serveHttp(createSession: () => McpServer, options: HttpTransportOptions): Promise<Server> {
	const endpoint = options.path ?? '/mcp';
	const maxBody = options.maxBodyBytes ?? 4 * 1024 * 1024;
	const sessions = new Map<string, McpServer>();

	const send = (res: ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}): void => {
		if (body === undefined) {
			res.writeHead(status, headers).end();
			return;
		}
		res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
	};
	const rpcError = (res: ServerResponse, status: number, code: number, message: string): void => send(res, status, { jsonrpc: '2.0', id: null, error: { code, message } });

	const readBody = (req: IncomingMessage): Promise<string> =>
		new Promise((resolve, reject) => {
			let size = 0;
			const chunks: Buffer[] = [];
			req.on('data', (c: Buffer) => {
				size += c.length;
				if (size > maxBody) {
					reject(new Error('body too large'));
					req.destroy();
				} else chunks.push(c);
			});
			req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
			req.on('error', reject);
		});

	const server = createServer(async (req, res) => {
		try {
			const url = new URL(req.url ?? '/', 'http://localhost');
			if (url.pathname !== endpoint) return send(res, 404, { error: `MCP endpoint is ${endpoint}` });
			if (!isAllowedOrigin(req.headers.origin, options.allowedOrigins ?? [])) return rpcError(res, 403, RPC.invalidRequest, 'origin not allowed');
			const version = req.headers['mcp-protocol-version'];
			if (typeof version === 'string' && !(SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(version)) {
				return rpcError(res, 400, RPC.invalidRequest, `unsupported MCP-Protocol-Version ${version}`);
			}
			const sessionId = req.headers['mcp-session-id'];

			if (req.method === 'DELETE') {
				if (typeof sessionId === 'string' && sessions.delete(sessionId)) return send(res, 204);
				return send(res, 404);
			}
			if (req.method === 'GET') return send(res, 405, undefined, { allow: 'POST, DELETE' }); // no server-initiated stream
			if (req.method !== 'POST') return send(res, 405, undefined, { allow: 'POST, DELETE' });

			let body: unknown;
			try {
				body = JSON.parse(await readBody(req));
			} catch (e) {
				return rpcError(res, (e as Error).message === 'body too large' ? 413 : 400, RPC.parse, (e as Error).message === 'body too large' ? 'body too large' : 'parse error');
			}
			const messages = Array.isArray(body) ? body : [body];
			const isInit = messages.some((m) => (m as { method?: string })?.method === 'initialize');

			let session: McpServer | undefined;
			const headers: Record<string, string> = {};
			if (isInit) {
				session = createSession();
				const id = randomUUID();
				sessions.set(id, session);
				headers['mcp-session-id'] = id;
			} else if (typeof sessionId === 'string') {
				session = sessions.get(sessionId);
				if (!session) return rpcError(res, 404, RPC.invalidRequest, 'unknown or expired Mcp-Session-Id: re-initialize');
			} else {
				return rpcError(res, 400, RPC.invalidRequest, 'missing Mcp-Session-Id header (send initialize first)');
			}

			const hasRequests = messages.some((m) => typeof m === 'object' && m !== null && 'method' in m && 'id' in m);
			const result = await session.handle(body);
			if (!hasRequests || result === null) return send(res, 202, undefined, headers);

			const accept = String(req.headers.accept ?? '');
			if (!accept.includes('application/json') && accept.includes('text/event-stream')) {
				res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', ...headers });
				res.end(`event: message\ndata: ${JSON.stringify(result)}\n\n`);
				return;
			}
			return send(res, 200, result, headers);
		} catch (e) {
			if (!res.headersSent) rpcError(res, 500, RPC.internal, (e as Error).message);
		}
	});

	await new Promise<void>((resolve, reject) => {
		server.once('error', reject);
		server.listen(options.port, options.host ?? '127.0.0.1', () => {
			server.off('error', reject);
			resolve();
		});
	});
	return server;
}
