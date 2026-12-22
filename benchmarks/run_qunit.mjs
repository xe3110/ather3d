// Lightweight QUnit-compatible Node runner for executing Three.js unit tests directly (no browser needed).
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SmartComparer } from '../upstream/three.js/test/unit/utils/SmartComparer.js';

let currentSuite = [];
const tests = [];

function formatVal( v ) {

	try {

		return JSON.stringify( v );

	} catch {

		return String( v );

	}

}

function deepEq( a, b, seen = new WeakMap() ) {

	if ( Object.is( a, b ) ) return true;
	if ( typeof a !== 'object' || a === null || typeof b !== 'object' || b === null ) return false;
	if ( seen.has( a ) ) return seen.get( a ) === b;
	seen.set( a, b );
	if ( Array.isArray( a ) !== Array.isArray( b ) ) return false;
	if ( ArrayBuffer.isView( a ) && ArrayBuffer.isView( b ) ) {

		if ( a.length !== b.length || a.constructor !== b.constructor ) return false;
		for ( let i = 0; i < a.length; i ++ ) if ( ! Object.is( a[ i ], b[ i ] ) ) return false;
		return true;

	}

	const ka = Object.keys( a ).filter( k => a[ k ] !== undefined );
	const kb = Object.keys( b ).filter( k => b[ k ] !== undefined );
	if ( ka.length !== kb.length ) return false;
	for ( const k of ka ) {

		if ( ! Object.prototype.hasOwnProperty.call( b, k ) ) return false;
		if ( ! deepEq( a[ k ], b[ k ], seen ) ) return false;

	}

	return true;

}

globalThis.ProgressEvent = globalThis.ProgressEvent || class ProgressEvent extends Event {

	constructor( type, init = {} ) {

		super( type );
		Object.assign( this, init );

	}

};

globalThis.QUnit = {
	module( name, fn ) {

		currentSuite.push( name );
		if ( fn ) fn();
		currentSuite.pop();

	},
	test( name, fn ) {

		tests.push( { name: [ ...currentSuite, name ].join( ' > ' ), fn, todo: false } );

	},
	todo( name, fn ) {

		tests.push( { name: [ ...currentSuite, name ].join( ' > ' ), fn, todo: true } );

	}
};

const files = process.argv.slice( 2 );
if ( files.length === 0 ) {

	console.error( 'Usage: node run_qunit.mjs <test-file.tests.js> ...' );
	process.exit( 1 );

}

for ( const f of files ) {

	await import( pathToFileURL( path.resolve( f ) ).href );

}

let passed = 0;
let failed = 0;
let todos = 0;

for ( const t of tests ) {

	if ( t.todo ) {

		todos ++;
		continue;

	}

	let expected = null;
	let count = 0;
	const errors = [];
	const assert = {
		expect( n ) {

			expected = n;

		},
		async() {

			let resolveDone;
			const p = new Promise( r => { resolveDone = r; } );
			assert._pending = assert._pending || [];
			assert._pending.push( p );
			return () => resolveDone();

		},
		ok( cond, msg = 'expected truthy' ) {

			count ++;
			if ( ! cond ) errors.push( msg );

		},
		notOk( cond, msg = 'expected falsy' ) {

			count ++;
			if ( cond ) errors.push( msg );

		},
		strictEqual( a, b, msg = '' ) {

			count ++;
			if ( ! Object.is( a, b ) ) errors.push( `${msg} (actual=${formatVal( a )}, expected=${formatVal( b )})` );

		},
		notStrictEqual( a, b, msg = '' ) {

			count ++;
			if ( Object.is( a, b ) ) errors.push( `${msg} (did not expect ${formatVal( b )})` );

		},
		equal( a, b, msg = '' ) {

			count ++;
			// eslint-disable-next-line eqeqeq
			if ( a != b ) errors.push( `${msg} (actual=${formatVal( a )}, expected=${formatVal( b )})` );

		},
		deepEqual( a, b, msg = '' ) {

			count ++;
			if ( ! deepEq( a, b ) ) errors.push( `${msg} (actual=${formatVal( a )}, expected=${formatVal( b )})` );

		},
		smartEqual( a, b, msg = '' ) {

			count ++;
			const cmp = new SmartComparer();
			if ( ! cmp.areEqual( a, b ) ) errors.push( `${msg}: ${cmp.getDiagnostic()}` );

		},
		numEqual( a, b, msg = '' ) {

			count ++;
			if ( Math.abs( a - b ) > 1e-4 ) errors.push( `${msg} (actual=${formatVal( a )}, expected=${formatVal( b )})` );

		},
		propEqual( a, b, msg = '' ) {

			count ++;
			if ( ! deepEq( { ...a }, { ...b } ) ) errors.push( `${msg} (actual=${formatVal( a )}, expected=${formatVal( b )})` );

		},
		notDeepEqual( a, b, msg = '' ) {

			count ++;
			if ( deepEq( a, b ) ) errors.push( `${msg} (values unexpectedly deep-equal: ${formatVal( a )})` );

		},
		throws( fn, expectedRe, msg = '' ) {

			count ++;
			let threw = false;
			try {

				fn();

			} catch ( err ) {

				threw = true;
				if ( expectedRe instanceof RegExp && ! expectedRe.test( err.message ) ) {

					errors.push( `${msg} (error "${err.message}" did not match ${expectedRe})` );

				}

			}

			if ( ! threw ) errors.push( `${msg} (expected function to throw)` );

		}
	};

	try {

		const maybePromise = t.fn( assert );
		if ( maybePromise && typeof maybePromise.then === 'function' ) await maybePromise;
		if ( assert._pending ) await Promise.all( assert._pending );
		if ( expected !== null && count !== expected ) {

			errors.push( `expected ${expected} assertions, ran ${count}` );

		}

	} catch ( err ) {

		errors.push( `threw ${err.name}: ${err.message}` );

	}

	if ( errors.length === 0 ) {

		passed ++;
		console.log( `PASS  ${t.name}` );

	} else {

		failed ++;
		console.log( `FAIL  ${t.name}` );
		for ( const e of errors ) console.log( `      -> ${e}` );

	}

}

console.log( `\nSummary: ${passed} passed, ${failed} failed, ${todos} todo` );
process.exit( failed > 0 ? 1 : 0 );
