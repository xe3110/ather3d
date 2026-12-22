import { createRequire } from 'node:module';
import { gzipSync, brotliCompressSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname( fileURLToPath( import.meta.url ) );
const threeRoot = path.resolve( __dirname, '../upstream/three.js' );
const require = createRequire( path.join( threeRoot, 'package.json' ) );

const { rollup } = require( 'rollup' );
const terser = require( '@rollup/plugin-terser' );
const MagicStringMod = require( 'magic-string' );
const MagicString = MagicStringMod.default || MagicStringMod;

function glslPlugin() {

	return {
		name: 'glsl-minify',
		transform( code, id ) {

			if ( /\.glsl\.js$/.test( id ) === false ) return null;
			const ms = new MagicString( code );
			ms.replace( /\/\* glsl \*\/\`(.*?)\`/sg, ( _m, p1 ) => JSON.stringify(
				p1.trim().replace( /\r/g, '' ).replace( /[ \t]*\/\/.*\n/g, '' ).replace( /[ \t]*\/\*[\s\S]*?\*\//g, '' ).replace( /\n{2,}/g, '\n' )
			) );
			return { code: ms.toString(), map: null };

		}
	};

}

function virtualEntry( name, source ) {

	return {
		name: 'virtual-entry',
		resolveId( id ) {

			if ( id === name ) return id;
			return null;

		},
		load( id ) {

			if ( id === name ) return source;
			return null;

		}
	};

}

const cases = [
	{
		label: 'Vector3 only (src/Three.js)',
		entry: 'virtual:vec3',
		code: `import { Vector3 } from ${JSON.stringify( path.join( threeRoot, 'src/Three.js' ) )}; console.log( new Vector3(1,2,3).length() );`
	},
	{
		label: 'WebGLRenderer + Basic Cube',
		entry: 'virtual:basic-cube',
		code: `import { Scene, PerspectiveCamera, WebGLRenderer, BoxGeometry, MeshBasicMaterial, Mesh } from ${JSON.stringify( path.join( threeRoot, 'src/Three.js' ) )};
		const s = new Scene(); const c = new PerspectiveCamera(75, 1, 0.1, 100); const r = new WebGLRenderer();
		s.add( new Mesh( new BoxGeometry(), new MeshBasicMaterial({ color: 0xff0000 }) ) ); r.render( s, c );`
	},
	{
		label: 'WebGLRenderer + Shadowed PBR Cube',
		entry: 'virtual:pbr-cube',
		code: `import { Scene, PerspectiveCamera, WebGLRenderer, BoxGeometry, MeshStandardMaterial, Mesh, DirectionalLight } from ${JSON.stringify( path.join( threeRoot, 'src/Three.js' ) )};
		const s = new Scene(); const c = new PerspectiveCamera(75, 1, 0.1, 100); const r = new WebGLRenderer();
		r.shadowMap.enabled = true; const l = new DirectionalLight(0xffffff, 1); l.castShadow = true; s.add(l);
		const m = new Mesh( new BoxGeometry(), new MeshStandardMaterial({ roughness: 0.4, metalness: 0.2 }) ); m.castShadow = true; m.receiveShadow = true; s.add( m ); r.render( s, c );`
	},
	{
		label: 'WebGPURenderer + Standard Cube (src/Three.WebGPU.js)',
		entry: 'virtual:webgpu-cube',
		code: `import { Scene, PerspectiveCamera, WebGPURenderer, BoxGeometry, MeshStandardNodeMaterial, Mesh, DirectionalLight } from ${JSON.stringify( path.join( threeRoot, 'src/Three.WebGPU.js' ) )};
		const s = new Scene(); const c = new PerspectiveCamera(75, 1, 0.1, 100); const r = new WebGPURenderer();
		r.shadowMap.enabled = true; const l = new DirectionalLight(0xffffff, 1); l.castShadow = true; s.add(l);
		const m = new Mesh( new BoxGeometry(), new MeshStandardNodeMaterial({ roughness: 0.4, metalness: 0.2 }) ); m.castShadow = true; m.receiveShadow = true; s.add( m ); r.render( s, c );`
	}
];

function kb( bytes ) {

	return `${( bytes / 1024 ).toFixed( 2 )} KB`;

}

console.log( '| Scenario | Minified | Gzip (lvl 9) | Brotli |' );
console.log( '| --- | ---: | ---: | ---: |' );

for ( const c of cases ) {

	const bundle = await rollup( {
		input: c.entry,
		treeshake: true,
		plugins: [ virtualEntry( c.entry, c.code ), glslPlugin(), terser() ],
		onwarn() {}
	} );
	const { output } = await bundle.generate( { format: 'esm' } );
	await bundle.close();
	const code = Buffer.from( output[ 0 ].code, 'utf8' );
	const gz = gzipSync( code, { level: 9 } );
	const br = brotliCompressSync( code );
	console.log( `| ${c.label} | ${kb( code.length )} | ${kb( gz.length )} | ${kb( br.length )} |` );

}
