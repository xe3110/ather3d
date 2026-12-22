// Reproducible before/after benchmark suite for the 5 upstream Three.js PRs on branch `fix/audit-top-5`.
import { performance } from 'node:perf_hooks';
import {
	BatchedMesh,
	BoxGeometry,
	MeshBasicMaterial,
	Matrix4,
	ArrayCamera,
	PerspectiveCamera,
	InstancedMesh,
	Raycaster,
	Vector3,
	Group,
	Object3D,
	PropertyBinding,
	Skeleton,
	Bone,
	FileLoader,
	LoadingManager,
	Cache
} from '../upstream/three.js/src/Three.js';

globalThis.ProgressEvent = globalThis.ProgressEvent || class ProgressEvent extends Event {

	constructor( type, init = {} ) {

		super( type );
		Object.assign( this, init );

	}

};

function benchMedian( fn, warmup = 3, iters = 20 ) {

	for ( let i = 0; i < warmup; i ++ ) fn();
	const times = [];
	for ( let i = 0; i < iters; i ++ ) {

		const t0 = performance.now();
		fn();
		times.push( performance.now() - t0 );

	}

	times.sort( ( a, b ) => a - b );
	return times[ Math.floor( times.length / 2 ) ];

}

console.log( '=== PR #1: BatchedMesh + FrustumArray ArrayCamera (local-frame culling & sort) ===' );
const bm = new BatchedMesh( 10000, 24, 36, new MeshBasicMaterial() );
const bg = bm.addGeometry( new BoxGeometry( 0.5, 0.5, 0.5 ) );
for ( let i = 0; i < 10000; i ++ ) {

	const id = bm.addInstance( bg );
	bm.setMatrixAt( id, new Matrix4().makeTranslation( ( i % 100 ) - 50, Math.floor( i / 100 ) - 50, - 10 ) );

}

bm.position.set( 0, 0, 5 );
bm.updateMatrixWorld( true );
bm.perObjectFrustumCulled = true;
bm.sortObjects = true;
const sub0 = new PerspectiveCamera( 60, 1, 0.1, 100 );
sub0.updateMatrixWorld( true );
sub0.updateProjectionMatrix();
const arrCam = new ArrayCamera( [ sub0, sub0.clone() ] );
arrCam.cameras[ 1 ].updateMatrixWorld( true );
arrCam.cameras[ 1 ].updateProjectionMatrix();
const pr1Ms = benchMedian( () => {

	bm._updateDrawParameters( arrCam, bm.geometry, bm.material );

} );
console.log( `BatchedMesh ArrayCamera (10k instances, 2 sub-cameras, sorted+culled): median=${pr1Ms.toFixed( 3 )} ms, visible=${bm._multiDrawCount}` );

// Check zero-culled correctness
const bmBehind = new BatchedMesh( 1, 24, 36, new MeshBasicMaterial() );
const bgBehind = bmBehind.addGeometry( new BoxGeometry( 0.5, 0.5, 0.5 ) );
const idBehind = bmBehind.addInstance( bgBehind );
bmBehind.setMatrixAt( idBehind, new Matrix4().makeTranslation( 0, 0, - 5 ) );
bmBehind.position.set( 0, 0, 10 );
bmBehind.updateMatrixWorld( true );
bmBehind.perObjectFrustumCulled = true;
bmBehind._updateDrawParameters( arrCam, bmBehind.geometry, bmBehind.material );
console.log( `BatchedMesh ArrayCamera behind-camera visible count: ${bmBehind._multiDrawCount} (expected 0)` );

console.log( '\n=== PR #2: FileLoader coalesced abort, headers, and LoadingManager ===' );
Cache.enabled = false;
const origFetch = globalThis.fetch;
globalThis.fetch = async () => new Response(
	new ReadableStream( {
		start( c ) {

			c.enqueue( new TextEncoder().encode( 'ok' ) );
			c.close();

		}
	} ),
	{ status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }
);
const fl = new FileLoader().setResponseType( 'blob' );
const blob = await fl.loadAsync( 'https://example.invalid/pr2-hdr.txt' );
console.log( `FileLoader streamed blob.type: "${blob.type}" (expected "text/plain;charset=utf-8")` );
let resFn;
globalThis.fetch = ( req ) => new Promise( ( resolve, reject ) => {

	req.signal.addEventListener( 'abort', () => reject( new DOMException( 'Aborted', 'AbortError' ) ) );
	resFn = resolve;

} );
const mA = new LoadingManager();
const mB = new LoadingManager();
let bStarts = 0;
let bEnds = 0;
mB.itemStart = () => { bStarts ++; };
mB.itemEnd = () => { bEnds ++; };
const lA = new FileLoader( mA );
const lB = new FileLoader( mB );
let aErr = null;
let bData = null;
await new Promise( ( resolve ) => {

	lA.load( 'https://example.invalid/pr2-coal.txt', () => {}, undefined, ( e ) => { aErr = e.name; } );
	lB.load( 'https://example.invalid/pr2-coal.txt', ( d ) => { bData = d; resolve(); } );
	lA.abort();
	resFn( new Response( 'shared', { status: 200 } ) );

} );
globalThis.fetch = origFetch;
console.log( `FileLoader coalesced abort: aErr=${aErr}, bData=${bData}, mB starts/ends=${bStarts}/${bEnds}` );

console.log( '\n=== PR #3: InstancedMesh.raycast() zero-scale hidden instances ===' );
const im = new InstancedMesh( new BoxGeometry(), new MeshBasicMaterial(), 10000 );
const zero = new Matrix4().makeScale( 0, 0, 0 );
for ( let i = 0; i < 10000; i ++ ) im.setMatrixAt( i, zero );
im.setMatrixAt( 0, new Matrix4().makeTranslation( 0, 0, 0 ) );
im.updateMatrixWorld( true );
im.computeBoundingSphere();
const rc = new Raycaster( new Vector3( 0, 0, 5 ), new Vector3( 0, 0, - 1 ) );
const hits = [];
const t0Inst = performance.now();
for ( let k = 0; k < 50; k ++ ) {

	hits.length = 0;
	rc.intersectObject( im, false, hits );

}

const totalInstMs = performance.now() - t0Inst;
console.log( `InstancedMesh (10k instances, 9,999 zero-scale): ${totalInstMs.toFixed( 2 )} ms / 50 rays (${( totalInstMs / 50 ).toFixed( 3 )} ms/ray), hits=${hits.length}` );

console.log( '\n=== PR #4: PropertyBinding.findNode() uncached vs buildNodeCache ===' );
const rig = new Group();
rig.name = 'RigRoot';
let p = rig;
const names = [];
for ( let i = 0; i < 1000; i ++ ) {

	const n = new Object3D();
	n.name = `Node_${i}`;
	if ( i % 10 === 0 ) {

		rig.add( n );
		p = n;

	} else {

		p.add( n );
		p = n;

	}

	names.push( n.name );

}

const targetNames = names.slice( 500 );
const uncachedMs = benchMedian( () => {

	let found = 0;
	for ( let i = 0; i < targetNames.length; i ++ ) {

		if ( PropertyBinding.findNode( rig, targetNames[ i ] ) !== null ) found ++;

	}

	if ( found !== 500 ) throw new Error( 'mismatch' );

}, 2, 10 );
const cachedMs = benchMedian( () => {

	const cache = PropertyBinding.buildNodeCache( rig );
	let found = 0;
	for ( let i = 0; i < targetNames.length; i ++ ) {

		if ( PropertyBinding.findNode( rig, targetNames[ i ], cache ) !== null ) found ++;

	}

	if ( found !== 500 ) throw new Error( 'mismatch' );

}, 2, 10 );
console.log( `500 tracks / 1,000-node rig: uncached=${uncachedMs.toFixed( 3 )} ms vs buildNodeCache=${cachedMs.toFixed( 3 )} ms (${( uncachedMs / cachedMs ).toFixed( 1 )}x faster)` );

console.log( '\n=== PR #5: Skeleton.update() redundant boneTexture uploads (64 bones, 1,000 idle frames) ===' );
const bones = [];
for ( let i = 0; i < 64; i ++ ) {

	const b = new Bone();
	b.updateMatrixWorld( true );
	bones.push( b );

}

const skel = new Skeleton( bones );
skel.computeBoneTexture();
skel.update(); // initial sync
const vStart = skel.boneTexture.version;
for ( let f = 0; f < 1000; f ++ ) skel.update();
const redundantUploads = skel.boneTexture.version - vStart;
console.log( `Skeleton idle 1,000 frames: redundant boneTexture uploads=${redundantUploads} (before: 1000)` );
