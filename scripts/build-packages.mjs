// Compiles the companion packages for npm: packages/<name>/{src,generated} → packages/<name>/dist (ES2024 JS, .d.ts,
// source maps), in dependency order. Each package type-checks against the *built* typings of what it depends on
// (dist/lib for ather3d, then each companion's dist), so its output holds only its own files.
// Usage: node scripts/build-packages.mjs [name…]   (default: all three)
import { chmodSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORDER = ['devtools-bridge', 'codemode', 'mcp'];
// A package is built after the ones it depends on, which come before it in ORDER.
const wanted = process.argv.slice(2).map((n) => n.replace(/^@ather3d\//, ''));
for (const n of wanted) if (!ORDER.includes(n)) throw new Error(`unknown package ${n} (expected one of ${ORDER.join(', ')})`);
const last = wanted.length ? Math.max(...wanted.map((n) => ORDER.indexOf(n))) : ORDER.length - 1;
const tsc = path.join(root, 'node_modules/typescript/bin/tsc');

// Always rebuild the engine first: each package type-checks against its typings in dist/lib, and an old
// dist/lib would let a package pass against an engine API that has since changed.
execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs')], { stdio: 'inherit' });

const walk = (dir) => readdirSync(dir).flatMap((f) => (statSync(path.join(dir, f)).isDirectory() ? walk(path.join(dir, f)) : [path.join(dir, f)]));
for (const name of ORDER.slice(0, last + 1)) {
	const dir = path.join(root, 'packages', name);
	const out = path.join(dir, 'dist');
	rmSync(out, { recursive: true, force: true });
	execFileSync(process.execPath, [tsc, '-p', path.join(dir, 'tsconfig.build.json')], { stdio: 'inherit' });
	// tsc rewrites relative `.ts` imports in JS; declaration files keep them, so rewrite those too.
	for (const file of walk(out).filter((f) => f.endsWith('.d.ts') || f.endsWith('.js'))) {
		const text = readFileSync(file, 'utf8');
		const next = text.replace(/((?:from|import)\s*\(?\s*['"])(\.{1,2}\/[^'"]+)\.ts(['"])/g, '$1$2.js$3');
		if (next !== text) writeFileSync(file, next);
		if (/(?:from|import)\s*\(?\s*['"]\.{1,2}\/[^'"]+\.ts['"]/.test(next)) throw new Error(`unrewritten .ts import in ${file}`);
	}
	const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
	for (const bin of Object.values(pkg.bin ?? {})) {
		const file = path.join(dir, bin);
		if (!readFileSync(file, 'utf8').startsWith('#!/usr/bin/env node')) throw new Error(`${file} lost its shebang`);
		chmodSync(file, 0o755);
	}
	console.log(`built packages/${name}/dist (${walk(out).length} files)`);
}
