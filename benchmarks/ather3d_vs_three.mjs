import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { gzipSync, brotliCompressSync } from 'node:zlib';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';

const __dirname = path.dirname( fileURLToPath( import.meta.url ) );
const root = path.resolve( __dirname, '..' );

// Optional: three-mesh-bvh (what production Three.js apps use for fast raycasts), installed by
// `npm run audit:setup` into the gitignored upstream/ folder so it never touches a manifest.
const threeSrc = path.join( root, 'upstream/three.js/src/Three.js' );
const meshBvhSrc = path.join( root, 'upstream/bench-deps/node_modules/three-mesh-bvh/src/index.js' );
const hasMeshBvh = existsSync( meshBvhSrc );

// 1. Bundle `examples/minimal-pbr-cube.ts` via esbuild with code splitting (as Vite, Rollup and webpack do by
// default) and measure what the app loads up front: its entry chunk and every chunk that one imports statically.
// Chunks loaded on demand (such as the extra-map shader code) are reported separately.
const cubeDir = path.join( root, 'dist/cube' );
const metaFile = path.join( cubeDir, 'meta.json' );
execFileSync(
	path.join( root, 'node_modules/.bin/esbuild' ),
	[
		path.join( root, 'examples/minimal-pbr-cube.ts' ),
		'--bundle',
		'--minify',
		'--splitting',
		'--format=esm',
		'--target=es2022',
		`--outdir=${cubeDir}`,
		'--entry-names=[name].min',
		`--metafile=${metaFile}`,
	],
	{ stdio: 'inherit' },
);
const cubeOutputs = JSON.parse( readFileSync( metaFile, 'utf8' ) ).outputs;
const upFront = new Set();
const visitChunk = ( k ) => {

	if ( upFront.has( k ) ) return;
	upFront.add( k );
	for ( const imp of cubeOutputs[ k ].imports ) if ( imp.kind === 'import-statement' ) visitChunk( imp.path );

};
visitChunk( Object.keys( cubeOutputs ).find( ( k ) => cubeOutputs[ k ].entryPoint ) );
const sizes = ( keys ) => keys.reduce( ( s, k ) => {

	const code = readFileSync( path.resolve( k ) );
	return { min: s.min + code.length, gz: s.gz + gzipSync( code, { level: 9 } ).length, br: s.br + brotliCompressSync( code ).length };

}, { min: 0, gz: 0, br: 0 } );
const up = sizes( [ ...upFront ] );
console.log( '=== 1. BUNDLE SIZE: ather3d minimal-pbr-cube.ts (loaded up front) ===' );
console.log( `Minified: ${( up.min / 1024 ).toFixed( 2 )} KB | Gzip (lvl 9): ${( up.gz / 1024 ).toFixed( 2 )} KB | Brotli: ${( up.br / 1024 ).toFixed( 2 )} KB` );
for ( const k of Object.keys( cubeOutputs ).filter( ( k ) => ! upFront.has( k ) && k.endsWith( '.js' ) ) ) {

	const s = sizes( [ k ] );
	console.log( `  on demand, ${path.basename( k )}: ${( s.min / 1024 ).toFixed( 2 )} KB minified, ${( s.gz / 1024 ).toFixed( 2 )} KB gzipped` );

}

// 2. Build a tiny benchmark module comparing ather3d BVH & dirty-epoch SceneGraph vs Three.js r188
const benchOut = path.join( root, 'dist/ather3d_bench.mjs' );
execFileSync(
	path.join( root, 'node_modules/.bin/esbuild' ),
	[
		'--bundle',
		'--platform=node',
		'--format=esm',
		`--outfile=${benchOut}`,
		// three-mesh-bvh imports 'three': resolve it to the same r188 source the benchmark uses.
		`--alias:three=${threeSrc}`,
	],
	{
		input: `
import { performance } from 'node:perf_hooks';
import { createSphereGeometry } from ${JSON.stringify( path.join( root, 'src/renderer/index.ts' ) )};
import { MeshBVH } from ${JSON.stringify( path.join( root, 'src/spatial/index.ts' ) )};
import { SceneGraph, SceneNode } from ${JSON.stringify( path.join( root, 'src/core/index.ts' ) )};
import { SphereGeometry, Mesh, MeshBasicMaterial, Raycaster, Vector3, Scene, Group, Object3D, Ray, FrontSide } from ${JSON.stringify( threeSrc )};
${hasMeshBvh ? `import { MeshBVH as ThreeMeshBVH, SAH } from ${JSON.stringify( meshBvhSrc )};` : 'const ThreeMeshBVH = null, SAH = null;'}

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

// BVH query cost depends on the ray, and a single ~1 µs query is close to the timer's own overhead,
// so BVH timings are averaged over a fixed set of rays: the axis ray plus 1,000 random rays from a
// radius-5 shell toward points inside the unit sphere (seeded, identical on every run).
let seed = 12345;
const rnd = () => ( ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296 );
const rays = [ [ 0, 0, 5, 0, 0, -1 ] ];
for ( let i = 0; i < 1000; i ++ ) {
	const th = rnd() * Math.PI * 2, ph = Math.acos( 2 * rnd() - 1 );
	const o = [ 5 * Math.sin( ph ) * Math.cos( th ), 5 * Math.sin( ph ) * Math.sin( th ), 5 * Math.cos( ph ) ];
	const t = [ ( rnd() - 0.5 ) * 1.2, ( rnd() - 0.5 ) * 1.2, ( rnd() - 0.5 ) * 1.2 ];
	const d = [ t[0] - o[0], t[1] - o[1], t[2] - o[2] ];
	const len = Math.hypot( d[0], d[1], d[2] );
	rays.push( [ o[0], o[1], o[2], d[0] / len, d[1] / len, d[2] / len ] );
}
const perRayMs = ( fn ) => medianMs( () => { for ( const r of rays ) fn( r ); }, 3, 15 ) / rays.length;
const aHitFor = ( r ) => bvh.raycastLocalFirst( r[0], r[1], r[2], r[3], r[4], r[5], Infinity, hit ) ? hit.distance : null;
const aRayMs = perRayMs( aHitFor );
aHitFor( rays[0] ); // leaves the axis-ray hit in \`hit\` for the printout below

const tGeo = new SphereGeometry( 1, 224, 224 );
const tMesh = new Mesh( tGeo, new MeshBasicMaterial() );
tMesh.updateMatrixWorld( true );
const tRc = new Raycaster( new Vector3( 0, 0, 5 ), new Vector3( 0, 0, -1 ) );
const tHits = [];
const tRayMs = medianMs( () => { tHits.length = 0; tRc.intersectObject( tMesh, false, tHits ); }, 2, 10 );
console.log( '\\n=== 2. 100k-TRIANGLE RAYCAST (99,904 tris) ===' );
console.log( \`Three.js r188 Raycaster (brute force): \${tRayMs.toFixed( 3 )} ms (hit=\${tHits[0]?.distance?.toFixed(4)})\` );
console.log( \`ather3d SAH MeshBVH (flat TypedArray): \${aRayMs.toFixed( 5 )} ms per ray, mean of \${rays.length} rays (axis hit=\${hit.distance.toFixed(4)}) -> \${(tRayMs / aRayMs).toFixed( 0 )}x faster\` );
console.log( '(brute force scans every triangle, so its cost barely depends on the ray; it is timed on the axis ray only)' );

// BVH vs BVH: ather3d MeshBVH against three-mesh-bvh, both built with SAH and queried for the
// first hit in local space. Sub-microsecond queries are timed in batches, not one call at a time.
if ( ThreeMeshBVH ) {
	// Same ray set as above.
	// Build time only: geometries are generated up front, one fresh copy per build, since both
	// libraries may reorder the index buffer in place.
	const aGeos = Array.from( { length: 8 }, () => createSphereGeometry( 1, 224, 224 ) );
	const tGeos = Array.from( { length: 8 }, () => new SphereGeometry( 1, 224, 224 ) );
	const aBuildMs = medianMs( () => new MeshBVH( aGeos.pop() ), 1, 7 );
	const tBuildMs = medianMs( () => new ThreeMeshBVH( tGeos.pop(), { strategy: SAH } ), 1, 7 );
	const tBvh = new ThreeMeshBVH( new SphereGeometry( 1, 224, 224 ), { strategy: SAH } );

	const tRay = new Ray();
	const tHitFor = ( r ) => {
		tRay.origin.set( r[0], r[1], r[2] );
		tRay.direction.set( r[3], r[4], r[5] );
		return tBvh.raycastFirst( tRay, FrontSide );
	};

	// Cross-check: both libraries must report the same nearest hit for every ray.
	let mismatches = 0, hits = 0;
	for ( const r of rays ) {
		const a = aHitFor( r );
		const t = tHitFor( r );
		const td = t ? t.distance : null;
		if ( a !== null ) hits ++;
		if ( ( a === null ) !== ( td === null ) || ( a !== null && Math.abs( a - td ) > 1e-4 ) ) mismatches ++;
	}

	const aPerRay = perRayMs( aHitFor );
	const tPerRay = perRayMs( tHitFor );

	console.log( '\\n=== 2b. BVH vs BVH: three-mesh-bvh (SAH) vs ather3d MeshBVH (SAH) ===' );
	console.log( \`rays: \${rays.length} (\${hits} hit the sphere), nearest-hit mismatches: \${mismatches}\` );
	console.log( \`BVH build (99,904 tris):  three-mesh-bvh \${tBuildMs.toFixed( 2 )} ms | ather3d \${aBuildMs.toFixed( 2 )} ms\` );
	console.log( \`first-hit raycast, per ray: three-mesh-bvh \${( tPerRay * 1000 ).toFixed( 2 )} µs | ather3d \${( aPerRay * 1000 ).toFixed( 2 )} µs -> \${( tPerRay / aPerRay ).toFixed( 2 )}x\` );
} else {
	console.log( '\\n(three-mesh-bvh not installed: run \`npm run audit:setup\` to add the BVH-vs-BVH comparison)' );
}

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
