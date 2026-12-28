// Real-GPU check: bundles tests/gpu/check.ts, serves it on localhost, opens it in headless Chrome
// with WebGPU enabled, and prints the results it posts back. Exits non-zero on any failure.
//
// Needs Chrome or Chromium with GPU access, so it is not part of `npm test`.
// Set CHROME_PATH to pick a browser, and CHROME_FLAGS to pass extra flags (space-separated).
// `--software` runs everything on Chrome's SwiftShader instead of the GPU, as on a machine without one.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const software = process.argv.includes('--software');
// `--backend=webgpu` or `--backend=webgl2` checks one of them, so that two runs can share the wait.
const only = process.argv.find((a) => a.startsWith('--backend='))?.slice(10);
// `--stage=post` runs only the parts whose names contain that, while working on one.
const stage = process.argv.find((a) => a.startsWith('--stage='))?.slice(8);
const backends = only ? [only] : ['webgpu', 'webgl2'];
// The software renderer takes several minutes, and its frame times say nothing.
const TIMEOUT_MS = software ? 900_000 : 120_000;

function findChrome() {
	if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
	const known = [
		'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
		'/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
		'/Applications/Chromium.app/Contents/MacOS/Chromium',
		'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
		'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
	];
	for (const p of known) if (existsSync(p)) return p;
	for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
		const r = spawnSync('which', [name], { encoding: 'utf8' });
		if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
	}
	return null;
}

const chrome = findChrome();
if (!chrome) {
	console.error('check:gpu needs Chrome or Chromium. Install one or set CHROME_PATH.');
	process.exit(1);
}

const script = buildSync({
	stdin: {
		contents: `import { runChecks } from './tests/gpu/check.ts';
			const report = await runChecks({ backends: ${JSON.stringify(backends)}, decoders: ${only !== 'webgl2'}, timings: ${!software}, stage: ${JSON.stringify(stage)} }).catch((e) => ({ results: {}, errors: ['fatal: ' + (e?.stack ?? e)] }));
			await fetch('/result', { method: 'POST', body: JSON.stringify(report) });`,
		resolveDir: root,
		loader: 'ts',
	},
	bundle: true,
	format: 'esm',
	target: 'es2022',
	platform: 'browser',
	write: false,
	logLevel: 'silent',
}).outputFiles[0].text;
const page = '<!doctype html><html><body><script type="module" src="/check.js"></script></body></html>';

const profile = mkdtempSync(path.join(tmpdir(), 'ather3d-gpu-'));
let browser = null;
let server = null;

async function cleanup() {
	server?.close();
	if (browser && browser.exitCode === null && browser.signalCode === null) {
		const exited = new Promise((r) => browser.once('exit', r));
		browser.kill();
		await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
	}
	// Chrome's helper processes may still be flushing the profile for a moment after exit.
	rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

const report = await new Promise((resolve, reject) => {
	const timer = setTimeout(() => reject(new Error(`no result from the browser after ${TIMEOUT_MS / 1000} s`)), TIMEOUT_MS);
	server = createServer((req, res) => {
		if (req.method === 'POST' && req.url === '/result') {
			let body = '';
			req.on('data', (c) => (body += c));
			req.on('end', () => {
				res.end();
				clearTimeout(timer);
				try {
					resolve(JSON.parse(body));
				} catch (e) {
					reject(e);
				}
			});
			return;
		}
		// Stand-in decoder files for the glTF decoder helpers' check (tests/fake-decoders.js).
		if (req.url === '/decoders/fake-decoders.js' || req.url === '/decoders/fake.wasm') {
			res.writeHead(200, { 'content-type': req.url.endsWith('.js') ? 'text/javascript' : 'application/wasm' });
			res.end(req.url.endsWith('.js') ? readFileSync(path.join(root, 'tests/fake-decoders.js')) : new Uint8Array(64));
			return;
		}
		const js = req.url === '/check.js';
		res.writeHead(js || req.url === '/' ? 200 : 404, { 'content-type': js ? 'text/javascript' : 'text/html' });
		res.end(js ? script : req.url === '/' ? page : '');
	});
	server.listen(0, '127.0.0.1', () => {
		const { port } = server.address();
		const flags = [
			'--headless=new',
			'--enable-unsafe-webgpu',
			`--user-data-dir=${profile}`,
			'--no-first-run',
			'--no-default-browser-check',
			'--disable-extensions',
			...(software ? ['--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader'] : []),
			...(process.env.CHROME_FLAGS ? process.env.CHROME_FLAGS.split(' ').filter(Boolean) : []),
			`http://127.0.0.1:${port}/`,
		];
		browser = spawn(chrome, flags, { stdio: 'ignore' });
		browser.on('error', (e) => {
			clearTimeout(timer);
			reject(e);
		});
	});
}).catch(async (e) => {
	await cleanup();
	console.error(`check:gpu could not run: ${e.message}`);
	process.exit(1);
});
await cleanup();

const info = report.adapter ?? {};
console.log(`GPU: ${[info.vendor, info.architecture, info.description].filter(Boolean).join(' ') || 'unknown adapter'}`);
console.log(`Shader variants compiled on WebGPU and WebGL 2: ${report.compiledVariants}`);
for (const backend of ['webgpu', 'webgl2']) {
	const checks = Object.entries(report.results[backend] ?? {});
	const passed = checks.filter(([, r]) => r.ok).length;
	console.log(`\n${backend}: ${passed}/${checks.length} checks passed`);
	for (const [name, r] of checks) console.log(`  ${r.ok ? '✔' : '✖'} ${name}  ${JSON.stringify(r.detail)}`);
}
const timing = Object.entries(report.deformTiming ?? {});
if (timing.length > 0) {
	console.log('\nDeforming a 50,000-vertex, 60-joint mesh (ms per frame: main thread in render() / until the GPU finished):');
	for (const [name, t] of timing) console.log(`  ${name.padEnd(12)} ${t.renderMs.toFixed(2)} / ${t.untilIdleMs.toFixed(2)}`);
}
for (const [name, rows] of Object.entries(report.maps ?? {})) console.log(`\n${name} (# dark … . bright):\n${rows.join('\n')}`);
if (report.errors.length > 0) {
	console.error(`\nather3d GPU check failed (${report.errors.length} error${report.errors.length === 1 ? '' : 's'}):`);
	for (const e of report.errors) console.error(`  - ${e}`);
	process.exit(1);
}
console.log('\nather3d GPU check passed.');
