import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { gzipSync, brotliCompressSync } from 'node:zlib';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname( fileURLToPath( import.meta.url ) );
const root = path.resolve( __dirname, '..' );

// 1. Bundle `examples/minimal-pbr-cube.ts` via esbuild and measure exact size
const outFile = path.join( root, 'dist/minimal-pbr-cube.min.js' );
execFileSync(
	path.join( root, 'node_modules/.bin/esbuild' ),
	[
		path.join( root, 'examples/minimal-pbr-cube.ts' ),
		'--bundle',
		'--minify',
		'--format=esm',
		'--target=es2022',
		`--outfile=${outFile}`,
	],
	{ stdio: 'inherit' },
);
const code = readFileSync( outFile );
const gz = gzipSync( code, { level: 9 } );
const br = brotliCompressSync( code );
console.log( '=== 1. BUNDLE SIZE: ather3d minimal-pbr-cube.ts ===' );
console.log( `Minified: ${( code.length / 1024 ).toFixed( 2 )} KB | Gzip (lvl 9): ${( gz.length / 1024 ).toFixed( 2 )} KB | Brotli: ${( br.length / 1024 ).toFixed( 2 )} KB` );

// 2. Build a tiny benchmark module comparing ather3d BVH & dirty-epoch SceneGraph vs Three.js r188
const benchOut = path.join( root, 'dist/ather3d_bench.mjs' );
execFileSync(
	path.join( root, 'node_modules/.bin/esbuild' ),
	[
		'--bundle',
		'--platform=node',
		'--format=esm',
		`--outfile=${benchOut}`,
	],
	{
		input: `
import { performance } from 'node:perf_hooks';
import { createSphereGeometry } from ${JSON.stringify( path.join( root, 'src/renderer/index.ts' ) )};
import { MeshBVH } from ${JSON.stringify( path.join( root, 'src/spatial/index.ts' ) )};
import { SceneGraph, SceneNode } from ${JSON.stringify( path.join( root, 'src/core/index.ts' ) )};
import { SphereGeometry, Mesh, MeshBasicMaterial, Raycaster, Vector3, Scene, Group, Object3D } from ${JSON.stringify( path.join( root, 'upstream/three.js/src/Three.js' ) )};

function medianMs( fn, warmup = 3, iters = 20 ) {
	for ( let i = 0; i < warmup; i ++ ) fn();
	const arr = [];
	for ( let i = 0; i < iters; i ++ ) {
		const t0 = performance.now();
		fn();
		arr.push( performance.now() - t0 );
	}
	arr.sort( ( a, b ) => a - b );
	return arr[ Math.floor( arr.length / 2 ) ];
}

// 100k-triangle raycast: ather3d SAH BVH vs Three.js brute force
const aSphere = createSphereGeometry( 1, 224, 224 );
const bvh = new MeshBVH( aSphere );
const hit = { node: null, triangleIndex: -1, distance: 0, point: [0,0,0], u: 0, v: 0 };
const aRayMs = medianMs( () => bvh.raycastLocalFirst( 0, 0, 5, 0, 0, -1, Infinity, hit ), 5, 50 );

const tGeo = new SphereGeometry( 1, 224, 224 );
const tMesh = new Mesh( tGeo, new MeshBasicMaterial() );
tMesh.updateMatrixWorld( true );
const tRc = new Raycaster( new Vector3( 0, 0, 5 ), new Vector3( 0, 0, -1 ) );
const tHits = [];
const tRayMs = medianMs( () => { tHits.length = 0; tRc.intersectObject( tMesh, false, tHits ); }, 2, 10 );
console.log( '\\n=== 2. 100k-TRIANGLE RAYCAST (99,904 tris) ===' );
console.log( \`Three.js r188 Raycaster (brute force): \${tRayMs.toFixed( 3 )} ms (hit=\${tHits[0]?.distance?.toFixed(4)})\` );
console.log( \`ather3d SAH MeshBVH (flat TypedArray): \${aRayMs.toFixed( 4 )} ms (hit=\${hit.distance.toFixed(4)}) -> \${(tRayMs / aRayMs).toFixed( 0 )}x faster!\` );

// 10,001-node hierarchy transform update (10 dirty leaves)
const aScene = new SceneGraph();
const aLeaves = [];
for ( let g = 0; g < 100; g ++ ) {
	const grp = new SceneNode();
	aScene.add( grp );
	for ( let c = 0; c < 99; c ++ ) {
		const n = new SceneNode();
		grp.add( n );
		aLeaves.push( n );
	}
}
aScene.update();
const aMatMs = medianMs( () => {
	for ( let i = 0; i < 10; i ++ ) aLeaves[ i ].setPosition( aLeaves[ i ].position[0] + 0.001, 0, 0 );
	aScene.update();
}, 5, 30 );
const aVisited = (() => {
	for ( let i = 0; i < 10; i ++ ) aLeaves[ i ].setPosition( aLeaves[ i ].position[0] + 0.001, 0, 0 );
	return aScene.update();
})();

const tScene = new Scene();
const tLeaves = [];
for ( let g = 0; g < 100; g ++ ) {
	const grp = new Group();
	tScene.add( grp );
	for ( let c = 0; c < 99; c ++ ) {
		const n = new Object3D();
		grp.add( n );
		tLeaves.push( n );
	}
}
tScene.updateMatrixWorld();
const tMatMs = medianMs( () => {
	for ( let i = 0; i < 10; i ++ ) tLeaves[ i ].position.x += 0.001;
	tScene.updateMatrixWorld();
}, 5, 30 );

console.log( '\\n=== 3. 10,001-NODE MATRIX UPDATE (10 DIRTY LEAVES) ===' );
console.log( \`Three.js r188 updateMatrixWorld: \${tMatMs.toFixed( 3 )} ms (visited: 10001 nodes)\` );
console.log( \`ather3d dirty-epoch update:     \${aMatMs.toFixed( 4 )} ms (visited: \${aVisited} nodes) -> \${(tMatMs / aMatMs).toFixed( 1 )}x faster!\` );
`,
		stdio: [ 'pipe', 'inherit', 'inherit' ],
	},
);
execFileSync( 'node', [ benchOut ], { stdio: 'inherit' } );
