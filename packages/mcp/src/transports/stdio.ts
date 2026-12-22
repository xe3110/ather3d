/// <reference types="node" />
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { RPC, type McpServer } from '../server.ts';

/**
 * MCP stdio transport: newline-delimited JSON-RPC on stdin/stdout. Nothing but
 * protocol messages is ever written to stdout (logs go to stderr).
 */
export function serveStdio(server: McpServer, input: Readable = process.stdin, output: Writable = process.stdout): Promise<void> {
	const rl = createInterface({ input, crlfDelay: Infinity });
	const write = (msg: unknown): void => {
		output.write(JSON.stringify(msg) + '\n');
	};
	const inflight = new Set<Promise<void>>();
	rl.on('line', (line) => {
		if (!line.trim()) return;
		let msg: unknown;
		try {
			msg = JSON.parse(line);
		} catch {
			write({ jsonrpc: '2.0', id: null, error: { code: RPC.parse, message: 'parse error' } });
			return;
		}
		// Requests run concurrently so `notifications/cancelled` can abort a long execute_codemode.
		const p = server.handle(msg).then(
			(res) => {
				if (res !== null) write(res);
			},
			(e: unknown) => write({ jsonrpc: '2.0', id: null, error: { code: RPC.internal, message: String(e) } }),
		);
		inflight.add(p);
		void p.finally(() => inflight.delete(p));
	});
	return new Promise((resolve) => rl.on('close', () => void Promise.allSettled([...inflight]).then(() => resolve())));
}
