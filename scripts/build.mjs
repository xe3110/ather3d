// Compiles src/ → dist/lib (ES2024 JS + .d.ts + source maps) for npm.
// tsc rewrites relative `.ts` imports to `.js` in emitted JS; declaration files keep `.ts`,
// so they are rewritten here to keep consumer typings resolvable without allowImportingTsExtensions.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist/lib');
rmSync(out, { recursive: true, force: true });
execFileSync(process.execPath, [path.join(root, 'node_modules/typescript/bin/tsc'), '-p', path.join(root, 'tsconfig.build.json')], { stdio: 'inherit' });

const walk = (dir) => readdirSync(dir).flatMap((f) => (statSync(path.join(dir, f)).isDirectory() ? walk(path.join(dir, f)) : [path.join(dir, f)]));
let rewritten = 0;
for (const file of walk(out).filter((f) => f.endsWith('.d.ts') || f.endsWith('.js'))) {
	const text = readFileSync(file, 'utf8');
	const next = text.replace(/((?:from|import)\s*\(?\s*['"])(\.{1,2}\/[^'"]+)\.ts(['"])/g, '$1$2.js$3');
	if (next !== text) {
		writeFileSync(file, next);
		rewritten++;
	}
	if (/(?:from|import)\s*\(?\s*['"]\.{1,2}\/[^'"]+\.ts['"]/.test(next)) throw new Error(`unrewritten .ts import in ${file}`);
}
console.log(`built dist/lib (${walk(out).length} files, ${rewritten} declaration files rewritten)`);
