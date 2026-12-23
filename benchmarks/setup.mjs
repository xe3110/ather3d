// Prepares the comparative audit benchmarks (npm run audit:bench-vs-three).
// Everything goes into the gitignored upstream/ folder, so no Three.js package ever enters a
// manifest of ather3d or its companions (see scripts/check-independence.mjs):
//   upstream/three.js                       Three.js r188 source, shallow clone
//   upstream/bench-deps/node_modules/...    three-mesh-bvh, for the BVH-vs-BVH comparison
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );
const THREE_TAG = 'r188';
const MESH_BVH_VERSION = '0.10.1';

const threeDir = path.join( root, 'upstream/three.js' );
if ( existsSync( path.join( threeDir, 'src/Three.js' ) ) ) {
	console.log( `upstream/three.js already present` );
} else {
	console.log( `cloning Three.js ${THREE_TAG} into upstream/three.js ...` );
	mkdirSync( path.dirname( threeDir ), { recursive: true } );
	execFileSync( 'git', [ 'clone', '--depth', '1', '--branch', THREE_TAG, 'https://github.com/mrdoob/three.js.git', threeDir ], { stdio: 'inherit' } );
}

const depsDir = path.join( root, 'upstream/bench-deps' );
if ( existsSync( path.join( depsDir, 'node_modules/three-mesh-bvh/package.json' ) ) ) {
	console.log( 'upstream/bench-deps/three-mesh-bvh already present' );
} else {
	console.log( `installing three-mesh-bvh@${MESH_BVH_VERSION} into upstream/bench-deps ...` );
	mkdirSync( depsDir, { recursive: true } );
	writeFileSync( path.join( depsDir, 'package.json' ), '{"private":true}\n' );
	// --legacy-peer-deps: its `three` peer is satisfied by the r188 source above (esbuild alias),
	// not by an npm copy of three.
	execFileSync(
		'npm',
		[ 'install', `three-mesh-bvh@${MESH_BVH_VERSION}`, '--legacy-peer-deps', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock' ],
		{ cwd: depsDir, stdio: 'inherit' },
	);
}
console.log( 'benchmark setup complete: run npm run audit:bench-vs-three' );
