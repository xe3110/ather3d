import { performance } from 'node:perf_hooks';
import {
	Scene,
	Group,
	Object3D,
	Mesh,
	BoxGeometry,
	SphereGeometry,
	MeshBasicMaterial,
	InstancedMesh,
	BatchedMesh,
	ArrayCamera,
	PerspectiveCamera,
	Matrix4,
	Vector3,
	Raycaster,
	PropertyBinding,
	Skeleton,
	Bone,
	DataTexture,
	FileLoader,
	LoadingManager,
	Cache
} from '../upstream/three.js/src/Three.js';

function benchMs( label, fn, warmup = 3, iters = 15 ) {

	for ( let i = 0; i < warmup; i ++ ) fn();
	const times = [];
	for ( let i = 0; i < iters; i ++ ) {

		const t0 = performance.now();
		fn();
		times.push( performance.now() - t0 );

	}

	times.sort( ( a, b ) => a - b );
	const median = times[ Math.floor( times.length / 2 ) ];
	console.log( `[BENCH] ${label}: median=${median.toFixed( 3 )} ms (min=${times[ 0 ].toFixed( 3 )}, max=${times[ times.length - 1 ].toFixed( 3 )})` );
	return median;

}

console.log( '=== 1. RAYCASTER BRUTE-FORCE SCALING ===' );
for ( const [ w, h ] of [ [ 70, 72 ], [ 158, 158 ], [ 224, 224 ] ] ) {

	const geom = new SphereGeometry( 1, w, h );
	const tris = geom.index.count / 3;
	const mesh = new Mesh( geom, new MeshBasicMaterial() );
	mesh.updateMatrixWorld( true );
	const rc = new Raycaster( new Vector3( 0, 0, 5 ), new Vector3( 0, 0, - 1 ) );
	const hits = [];
	benchMs( `Raycaster Sphere ~${tris.toLocaleString()} tris`, () => {

		hits.length = 0;
		rc.intersectObject( mesh, false, hits );

	}, 2, 10 );
	console.log( `  -> hits=${hits.length}, firstDist=${hits[ 0 ]?.distance?.toFixed( 4 )}` );

}

console.log( '\n=== 2. OBJECT3D.updateMatrixWorld() FULL-TREE OVERHEAD (10,000 NODES) ===' );
const root = new Scene();
const leaves = [];
let nodeCount = 1;
for ( let g = 0; g < 100; g ++ ) {

	const group = new Group();
	root.add( group );
	nodeCount ++;
	for ( let c = 0; c < 99; c ++ ) {

		const m = new Object3D();
		group.add( m );
		leaves.push( m );
		nodeCount ++;

	}

}

root.updateMatrixWorld();
benchMs( `updateMatrixWorld (${nodeCount} nodes, 0 dirty)`, () => {

	root.updateMatrixWorld();

}, 5, 30 );
benchMs( `updateMatrixWorld (${nodeCount} nodes, 10 dirty leaves)`, () => {

	for ( let i = 0; i < 10; i ++ ) leaves[ i ].position.x += 0.001;
	root.updateMatrixWorld();

}, 5, 30 );

console.log( '\n=== 3. PropertyBinding.findNode() O(T * N) STARTUP COST ===' );
const rigRoot = new Group();
rigRoot.name = 'RigRoot';
let parent = rigRoot;
const names = [];
for ( let i = 0; i < 1000; i ++ ) {

	const n = new Object3D();
	n.name = `Node_${i}`;
	if ( i % 10 === 0 ) {

		rigRoot.add( n );
		parent = n;

	} else {

		parent.add( n );
		parent = n;

	}

	names.push( n.name );

}

// Measure binding 500 tracks targeting the second half of the tree
const targetNames = names.slice( 500 );
let found = 0;
benchMs( 'PropertyBinding.findNode (500 tracks on 1,000-node rig)', () => {

	found = 0;
	for ( let i = 0; i < targetNames.length; i ++ ) {

		if ( PropertyBinding.findNode( rigRoot, targetNames[ i ] ) !== null ) found ++;

	}

}, 2, 10 );
console.log( `  -> found=${found}/500` );

console.log( '\n=== 4. CONFIRMED DEFECT REPROS ===' );

// 4a. InstancedMesh with zero-scale hidden instances (det === 0)
const inst = new InstancedMesh( new BoxGeometry( 1, 1, 1 ), new MeshBasicMaterial(), 100 );
const zeroMat = new Matrix4().makeScale( 0, 0, 0 );
for ( let i = 0; i < 100; i ++ ) inst.setMatrixAt( i, zeroMat );
inst.updateMatrixWorld( true );
inst.computeBoundingSphere();
const rcInst = new Raycaster( new Vector3( 0, 0, 5 ), new Vector3( 0, 0, - 1 ) );
const instHits = [];
rcInst.intersectObject( inst, false, instHits );
console.log( `[REPRO 4a] InstancedMesh zero-scale hidden instances raycast hits: ${instHits.length}` );

// 4b. BatchedMesh.raycast with undefined material & zero-scale
const batch = new BatchedMesh( 2, 24, 36, new MeshBasicMaterial() );
const bg = batch.addGeometry( new BoxGeometry( 1, 1, 1 ) );
const bi = batch.addInstance( bg );
batch.setMatrixAt( bi, new Matrix4().makeTranslation( 10, 0, 0 ) );
batch.updateMatrixWorld( true );
batch.material = undefined;
let batchMatCrash = 'no error';
try {

	const rcB = new Raycaster( new Vector3( 10, 0, 5 ), new Vector3( 0, 0, - 1 ) );
	rcB.intersectObject( batch, false, [] );

} catch ( e ) {

	batchMatCrash = `${e.name}: ${e.message}`;

}

console.log( `[REPRO 4b] BatchedMesh.raycast() with material=undefined: ${batchMatCrash}` );

// 4c. BatchedMesh.toJSON() dead fields _drawRanges / _reservedRanges
batch.material = new MeshBasicMaterial();
const batchJson = batch.toJSON();
console.log( `[REPRO 4c] BatchedMesh.toJSON() drawRanges=${batchJson.object.drawRanges}, reservedRanges=${batchJson.object.reservedRanges}` );

// 4d. BatchedMesh._updateDrawParameters with ArrayCamera space mismatch
const batchCam = new BatchedMesh( 1, 24, 36, new MeshBasicMaterial() );
const bcg = batchCam.addGeometry( new BoxGeometry( 1, 1, 1 ) );
const bci = batchCam.addInstance( bcg );
batchCam.setMatrixAt( bci, new Matrix4().identity() );
batchCam.position.set( 0, 0, - 5 );
batchCam.updateMatrixWorld( true );
batchCam.perObjectFrustumCulled = true;
const subCam = new PerspectiveCamera( 60, 1, 0.1, 10 );
subCam.position.set( 0, 0, 0 );
subCam.lookAt( 0, 0, - 5 );
subCam.updateMatrixWorld( true );
subCam.updateProjectionMatrix();
const arrCam = new ArrayCamera( [ subCam ] );
arrCam.position.set( 0, 0, 0 );
arrCam.updateMatrixWorld( true );
// Place mesh at z = -5 (INSIDE subCam [0.1, 10]), while local origin is z = 0 (OUTSIDE subCam near=0.1)
batchCam._updateDrawParameters( arrCam, batchCam.geometry, batchCam.material );
console.log( `[REPRO 4d] BatchedMesh ArrayCamera visible count (expect 1, inside frustum at z=-5): ${batchCam._multiDrawCount}` );

// 4e. Skeleton.update() unconditionally bumps boneTexture.version even when no bone changed
const b0 = new Bone();
const skel = new Skeleton( [ b0 ] );
skel.computeBoneTexture();
const v0 = skel.boneTexture.version;
skel.update();
const v1 = skel.boneTexture.version;
console.log( `[REPRO 4e] Skeleton.update() unchanged bones -> boneTexture.version ${v0} -> ${v1}` );

// 4f. Object3D.dispose() leaves geometry/material/children untouched
const parentObj = new Group();
const g = new BoxGeometry();
const mat = new MeshBasicMaterial();
let geomDisposed = false, matDisposed = false, childDisposed = false;
g.addEventListener( 'dispose', () => { geomDisposed = true; } );
mat.addEventListener( 'dispose', () => { matDisposed = true; } );
const childMesh = new Mesh( g, mat );
childMesh.addEventListener( 'dispose', () => { childDisposed = true; } );
parentObj.add( childMesh );
parentObj.dispose();
console.log( `[REPRO 4f] Object3D.dispose() -> childDisposed=${childDisposed}, geomDisposed=${geomDisposed}, matDisposed=${matDisposed}` );

// 4g. FileLoader duplicate URL coalescing: aborting loaderA aborts loaderB + managerB never notified + headers lost
Cache.enabled = false;
const origFetch = globalThis.fetch;
let capturedSignal = null;
let capturedResolve = null;
globalThis.fetch = ( req ) => new Promise( ( resolve, reject ) => {

	capturedSignal = req.signal;
	req.signal.addEventListener( 'abort', () => reject( new DOMException( 'Aborted', 'AbortError' ) ) );
	capturedResolve = resolve;

} );
const mgrA = new LoadingManager();
const mgrB = new LoadingManager();
let mgrBStarted = false;
mgrB.itemStart = () => { mgrBStarted = true; };
const loaderA = new FileLoader( mgrA );
const loaderB = new FileLoader( mgrB );
let aErr = null, bErr = null;
loaderA.load( 'https://example.invalid/shared.bin', () => {}, undefined, ( e ) => { aErr = e.name; } );
loaderB.load( 'https://example.invalid/shared.bin', () => {}, undefined, ( e ) => { bErr = e.name; } );
loaderA.abort();
await new Promise( r => setTimeout( r, 10 ) );
console.log( `[REPRO 4g] FileLoader coalesced abort -> aErr=${aErr}, bErr=${bErr}, mgrBStarted=${mgrBStarted}` );
globalThis.fetch = origFetch;
