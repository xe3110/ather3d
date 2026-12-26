// Publish check for the companion packages: builds and packs ather3d and the three @ather3d/* packages, installs the
// tarballs into an empty project (offline: nothing else is fetched), then imports every export, checks each peer range
// accepts the versions being published, and runs the installed `ather3d-mcp` command over stdio.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGES = ['devtools-bridge', 'codemode', 'mcp'];
const errors = [];
const npm = (args, cwd) => execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const work = mkdtempSync(path.join(tmpdir(), 'ather3d-packages-'));
try {
	execFileSync(process.execPath, [path.join(root, 'scripts/build-packages.mjs')], { stdio: 'inherit' }); // builds the engine too

	// Peer ranges must accept what is being published (a caret on 0.x pins the minor version).
	const versions = { ather3d: JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version };
	const manifests = PACKAGES.map((p) => JSON.parse(readFileSync(path.join(root, 'packages', p, 'package.json'), 'utf8')));
	for (const m of manifests) versions[m.name] = m.version;
	const satisfies = (v, range) => {
		const [maj, min, pat] = v.split('.').map(Number);
		const m = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(range) ?? /^>=(\d+)\.?(\d+)?\.?(\d+)?$/.exec(range);
		if (!m) return null;
		const [a, b, c] = m.slice(1).map((x) => Number(x ?? 0));
		const atLeast = maj > a || (maj === a && (min > b || (min === b && pat >= c)));
		if (range.startsWith('>=')) return atLeast;
		return atLeast && (a > 0 ? maj === a : b > 0 ? maj === 0 && min === b : min === 0 && pat === c);
	};
	for (const m of manifests)
		for (const [dep, range] of Object.entries(m.peerDependencies ?? {})) {
			if (!(dep in versions)) continue;
			if (!satisfies(versions[dep], range)) errors.push(`${m.name}: peer ${dep}@${range} does not accept ${versions[dep]}`);
		}

	// Each command's file must be in the repo (npm only rewrites a path such as ./bin/x.js to bin/x.js).
	for (const [i, m] of manifests.entries())
		for (const [name, file] of Object.entries(m.bin ?? {}))
			if (!existsSync(path.join(root, 'packages', PACKAGES[i], file))) errors.push(`${m.name}: command ${name} file ${file} does not exist`);

	if (errors.length) throw new Error('stop');
	const tarballs = [JSON.parse(npm(['pack', '--json', '--pack-destination', work], root))[0].filename];
	for (const p of PACKAGES) tarballs.push(JSON.parse(npm(['pack', '--json', '--pack-destination', work, '--ignore-scripts'], path.join(root, 'packages', p)))[0].filename);
	// Each packed package keeps its commands.
	for (const [i, m] of manifests.entries()) {
		if (!m.bin) continue;
		const packed = JSON.parse(execFileSync('tar', ['-xOzf', path.join(work, tarballs[i + 1]), 'package/package.json'], { encoding: 'utf8' }));
		for (const name of Object.keys(m.bin)) if (!packed.bin?.[name]) errors.push(`${m.name}: the packed package lost its ${name} command`);
	}
	const app = path.join(work, 'app');
	execFileSync(process.execPath, ['-e', `require('fs').mkdirSync(${JSON.stringify(app)})`]);
	writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: 'consumer', private: true, type: 'module' }));
	try {
		npm(['install', '--offline', '--no-audit', '--no-fund', ...tarballs.map((t) => path.join(work, t))], app);
	} catch (e) {
		errors.push(`npm could not install the tarballs together: ${String(e.stderr || e.message).split('\n').filter((l) => /ERESOLVE|peer|Could not/i.test(l)).slice(0, 4).join(' | ')}`);
		throw new Error('stop');
	}

	writeFileSync(
		path.join(app, 'imports.mjs'),
		`import * as bridge from '@ather3d/devtools-bridge';
import * as protocol from '@ather3d/devtools-bridge/protocol';
import * as codemode from '@ather3d/codemode';
import * as mcp from '@ather3d/mcp';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ok = typeof bridge.connectDevtools === 'function' && typeof bridge.createLocalEndpoint === 'function' && typeof protocol === 'object'
	&& typeof codemode.executeCodeMode === 'function' && typeof mcp.McpServer === 'function'
	&& require('@ather3d/mcp/api-schema.json').package === 'ather3d' && require.resolve('@ather3d/codemode/sdk.d.ts').endsWith('sdk.d.ts');
if (!ok) throw new Error('an export is missing');
`,
	);
	try {
		execFileSync(process.execPath, ['imports.mjs'], { cwd: app, stdio: 'pipe' });
	} catch (e) {
		errors.push(`importing the installed packages failed: ${String(e.stderr || e.message).trim().split('\n').slice(-3).join(' ')}`);
	}

	// The installed engine loads its on-demand map chunk (dist/lib/shading/extra-maps.js) by itself.
	writeFileSync(
		path.join(app, 'maps.mjs'),
		`import { compileToWGSL, createStandardPBRMaterial, useExtraMaps } from 'ather3d/shading';
const bumped = () => compileToWGSL(createStandardPBRMaterial({ textures: [{ slot: 'bump' }] })).includes('perturbBump');
if (bumped()) throw new Error('map code was there before it loaded');
await useExtraMaps();
if (!bumped()) throw new Error('map code did not load');
`,
	);
	try {
		execFileSync(process.execPath, ['maps.mjs'], { cwd: app, stdio: 'pipe' });
	} catch (e) {
		errors.push(`the installed ather3d didn't load its on-demand map code: ${String(e.stderr || e.message).trim().split('\n').slice(-3).join(' ')}`);
	}

	// Talk to an MCP server over stdio: send the messages, collect replies until one has `untilId`.
	const converse = (command, args, messages, untilId, { timeoutMs = 20000, env } = {}) =>
		new Promise((resolve) => {
			const child = spawn(command, args, { cwd: app, stdio: ['pipe', 'pipe', 'pipe'], shell: process.platform === 'win32', ...(env ? { env: { ...process.env, ...env } } : {}) });
			const byId = {};
			let buf = '';
			let stderr = '';
			let done = false;
			const finish = (failure) => {
				if (done) return;
				done = true;
				clearTimeout(timer);
				child.stdin.end();
				child.kill();
				resolve({ byId, failure, stderr });
			};
			const timer = setTimeout(() => finish(`no reply with id ${untilId} within ${timeoutMs} ms`), timeoutMs);
			child.on('error', (e) => finish(`could not start ${path.basename(command)}: ${e.message}`));
			child.on('close', () => finish(untilId in byId ? undefined : `exited before replying to id ${untilId}`));
			child.stderr.on('data', (c) => (stderr += c));
			child.stdout.on('data', (c) => {
				buf += c;
				const parts = buf.split('\n');
				buf = parts.pop();
				for (const line of parts) {
					let msg;
					try {
						msg = JSON.parse(line);
					} catch {
						continue; // not a JSON-RPC message
					}
					if (msg && msg.id !== undefined) byId[msg.id] = msg;
				}
				if (untilId in byId) finish();
			});
			child.stdin.on('error', () => {});
			for (const m of messages) child.stdin.write(JSON.stringify(m) + '\n');
		});
	const initialize = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check-packages', version: '1' } } };
	const initialized = { jsonrpc: '2.0', method: 'notifications/initialized' };

	// The installed CLI answers initialize and runs a CodeMode dry run.
	const bin = path.join(app, 'node_modules/.bin', process.platform === 'win32' ? 'ather3d-mcp.cmd' : 'ather3d-mcp');
	const run = await converse(bin, ['--scene', 'demo', '--enable-codemode'], [initialize, initialized, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'execute_codemode', arguments: { code: 'return scene.nodes().length;', dryRun: true } } }], 2);
	if (run.failure) errors.push(`installed ather3d-mcp: ${run.failure}${run.stderr ? ` (stderr: ${run.stderr.trim().split('\n').slice(-2).join(' ')})` : ''}`);
	if (run.byId[1]?.result?.serverInfo?.name !== '@ather3d/mcp') errors.push('installed ather3d-mcp did not answer initialize');
	if (typeof run.byId[2]?.result?.structuredContent?.result !== 'number') errors.push(`installed ather3d-mcp could not run CodeMode: ${JSON.stringify(run.byId[2]?.result ?? run.byId[2]?.error)}`);

	// Started by its path without the extension, the CLI still runs.
	const cliNoExt = path.join(app, 'node_modules/@ather3d/mcp/dist/src/cli');
	const bare = await converse(process.execPath, [cliNoExt, '--scene', 'demo'], [initialize], 1);
	if (bare.byId[1]?.result?.serverInfo?.name !== '@ather3d/mcp') errors.push(`node .../dist/src/cli (no extension) did not start the server: ${bare.failure ?? 'wrong reply'}`);

	// A consumer's own program named cli.js that imports the package must not start a server.
	writeFileSync(path.join(app, 'cli.js'), "import { McpServer } from '@ather3d/mcp';\nif (typeof McpServer !== 'function') process.exit(2);\nconsole.log('consumer ran');\n");
	const own = await converse(process.execPath, ['cli.js'], [initialize], 1, { timeoutMs: 5000 });
	if (own.byId[1]) errors.push("importing @ather3d/mcp from a consumer's cli.js started an MCP server");

	// Without @ather3d/codemode, --enable-codemode still serves every other tool.
	rmSync(path.join(app, 'node_modules/@ather3d/codemode'), { recursive: true, force: true });
	const noCm = await converse(bin, ['--scene', 'demo', '--enable-codemode'], [initialize, initialized, { jsonrpc: '2.0', id: 2, method: 'tools/list' }], 2);
	const names = noCm.byId[2]?.result?.tools?.map((t) => t.name) ?? [];
	if (!names.includes('inspect_node') || names.includes('execute_codemode')) errors.push(`without @ather3d/codemode, tools/list returned ${JSON.stringify(noCm.byId[2]?.error ?? names)}`);
	if (!errors.length) console.log(`packages check passed: ${tarballs.join(', ')} install offline, import, and run ather3d-mcp`);
} catch (e) {
	if (e.message !== 'stop') throw e;
} finally {
	rmSync(work, { recursive: true, force: true });
}
if (errors.length) {
	console.error('packages check FAILED:\n  ' + errors.join('\n  '));
	process.exit(1);
}
