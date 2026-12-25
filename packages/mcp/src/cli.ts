#!/usr/bin/env node
/// <reference types="node" />
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLocalEndpoint } from '@ather3d/devtools-bridge';
import type { SceneEndpoint } from '@ather3d/devtools-bridge/protocol';
import { createDemoSession } from './demo.ts';
import { McpServer, SERVER_NAME, SERVER_VERSION } from './server.ts';
import { serveHttp } from './transports/http.ts';
import { serveStdio } from './transports/stdio.ts';
import { BridgeHub } from './ws.ts';

export interface CliOptions {
	transport: 'stdio' | 'http';
	port: number;
	host: string;
	wsPort: number;
	enableCodeMode: boolean;
	readOnly: boolean;
	scene: 'bridge' | 'demo';
	assetRoot: string;
	allowOrigins: string[];
}

const HELP = `${SERVER_NAME} ${SERVER_VERSION} — MCP server for live ather3d scenes

Usage: npx @ather3d/mcp [options]

  --transport stdio|http   MCP transport (default stdio)
  --port <n>               HTTP port for --transport http (default 3333, endpoint /mcp)
  --host <addr>            bind address for HTTP + WebSocket (default 127.0.0.1)
  --ws-port <n>            WebSocket port the browser devtools bridge connects to (default 7357)
  --enable-codemode        expose execute_codemode (sandboxed script execution)
  --read-only              hide mutation tools; CodeMode runs as dry-run only
  --scene bridge|demo      bridge = live browser scene via WebSocket (default); demo = headless in-process scene
  --asset-root <dir>       directory inspect_asset may read (default: cwd)
  --allow-origin <origin>  extra allowed Origin for HTTP/WebSocket (repeatable; loopback is always allowed)
  -h, --help               show this help
`;

export function parseArgs(argv: readonly string[]): CliOptions | 'help' {
	const o: CliOptions = { transport: 'stdio', port: 3333, host: '127.0.0.1', wsPort: 7357, enableCodeMode: false, readOnly: false, scene: 'bridge', assetRoot: process.cwd(), allowOrigins: [] };
	const value = (i: number, flag: string): string => {
		const v = argv[i + 1];
		if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs a value`);
		return v;
	};
	const port = (v: string, flag: string): number => {
		const n = Number(v);
		if (!Number.isInteger(n) || n < 0 || n > 65535) throw new Error(`${flag} must be a port number`);
		return n;
	};
	for (let i = 0; i < argv.length; i++) {
		const raw = argv[i]!;
		const [flag, inline] = raw.includes('=') ? [raw.slice(0, raw.indexOf('=')), raw.slice(raw.indexOf('=') + 1)] : [raw, undefined];
		const take = (): string => inline ?? value(i++, flag);
		switch (flag) {
			case '-h':
			case '--help':
				return 'help';
			case '--transport': {
				const t = take();
				if (t !== 'stdio' && t !== 'http') throw new Error('--transport must be stdio or http');
				o.transport = t;
				break;
			}
			case '--port': o.port = port(take(), flag); break;
			case '--host': o.host = take(); break;
			case '--ws-port': o.wsPort = port(take(), flag); break;
			case '--enable-codemode': o.enableCodeMode = true; break;
			case '--read-only': o.readOnly = true; break;
			case '--scene': {
				const s = take();
				if (s !== 'bridge' && s !== 'demo') throw new Error('--scene must be bridge or demo');
				o.scene = s;
				break;
			}
			case '--asset-root': o.assetRoot = path.resolve(take()); break;
			case '--allow-origin': o.allowOrigins.push(take()); break;
			default:
				throw new Error(`unknown option ${raw}`);
		}
	}
	return o;
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
	const log = (m: string): void => void process.stderr.write(`[ather3d-mcp] ${m}\n`);
	let opts: CliOptions | 'help';
	try {
		opts = parseArgs(argv);
	} catch (e) {
		process.stderr.write(`${(e as Error).message}\n\n${HELP}`);
		process.exitCode = 2;
		return;
	}
	if (opts === 'help') {
		process.stdout.write(HELP);
		return;
	}
	const o = opts;

	let endpoint: SceneEndpoint;
	if (o.scene === 'demo') {
		endpoint = createLocalEndpoint(await createDemoSession({ readOnly: o.readOnly }), 'headless demo scene (in-process)');
	} else {
		const hub = new BridgeHub({ port: o.wsPort, host: o.host, allowedOrigins: o.allowOrigins, log });
		await hub.listen();
		log(`devtools bridge listening on ws://${o.host}:${hub.port}`);
		endpoint = hub;
	}
	const create = (): McpServer => new McpServer({ endpoint, readOnly: o.readOnly, enableCodeMode: o.enableCodeMode, assetRoot: o.assetRoot, log });
	log(`scene=${o.scene} codemode=${o.enableCodeMode ? 'on' : 'off'} read-only=${o.readOnly} asset-root=${o.assetRoot}`);

	if (o.transport === 'http') {
		const server = await serveHttp(create, { port: o.port, host: o.host, allowedOrigins: o.allowOrigins });
		const addr = server.address();
		log(`MCP Streamable HTTP on http://${o.host}:${typeof addr === 'object' && addr ? addr.port : o.port}/mcp`);
	} else {
		await serveStdio(create());
		process.exit(0);
	}
}

/**
 * True only when this module is the program Node was started with: the published
 * dist/src/cli.js (directly, without its extension, or through npm's ather3d-mcp
 * link), the source cli.ts, or the repo bundle dist/mcp-cli.mjs. Both checks must
 * hold. The file must be the one Node ran, so a consumer's own cli.js that imports
 * this package never starts a server. Its name must be a CLI name, so a bundle
 * that merely includes this module (the test bundle, say) doesn't either.
 */
const isEntry = (() => {
	const arg = process.argv[1];
	if (!arg) return false;
	const real = (p: string): string | null => {
		try {
			return realpathSync(p);
		} catch {
			return null;
		}
	};
	let self: string;
	try {
		self = real(fileURLToPath(import.meta.url)) ?? '';
	} catch {
		return false;
	}
	if (!/^(?:mcp-)?cli\.(?:ts|mjs|js)$/.test(path.basename(self))) return false;
	const ran = path.resolve(arg);
	return [ran, ran + '.js', ran + '.mjs', ran + '.ts'].some((p) => real(p) === self);
})();
if (isEntry) {
	main().catch((e: unknown) => {
		process.stderr.write(`[ather3d-mcp] fatal: ${(e as Error).stack ?? e}\n`);
		process.exit(1);
	});
}
