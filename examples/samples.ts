// Small files in other programs' formats, written here by code, for the demo site's file formats route. Each is what a
// CAD program, a modeler or a chemist's database would save, only smaller.
type Vec3 = readonly [number, number, number];

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const real = (n: number): string => (Number.isInteger(n) ? `${n}.` : n.toFixed(6));

/** A STEP file: turned parts, given by the outline of half their section (radius, height), against the clock. */
export function flangeSTEP(): Uint8Array {
	const lines: string[] = [], add = (text: string): string => `#${lines.push(text)}`;
	const point = (p: Vec3): string => add(`CARTESIAN_POINT('',(${p.map(real).join()}))`), up = add(`DIRECTION('',(0.,0.,1.))`), down = add(`DIRECTION('',(0.,0.,-1.))`), side = add(`DIRECTION('',(1.,0.,0.))`);
	const origin = add(`AXIS2_PLACEMENT_3D('',${point([0, 0, 0])},${up},${side})`);
	const styles: string[] = [];
	const turned = (name: string, [cx, cy]: readonly [number, number], outline: ReadonlyArray<readonly [number, number]>, color: Vec3): string => {
		const axis = (z: number, way = up): string => add(`AXIS2_PLACEMENT_3D('',${point([cx, cy, z])},${way},${side})`);
		const rings = outline.map(([r, z]) => {
			const at = point([cx + r, cy, z]), corner = add(`VERTEX_POINT('',${at})`);
			return { at, corner, edge: add(`EDGE_CURVE('',${corner},${corner},${add(`CIRCLE('',${axis(z)},${real(r)})`)},.T.)`) };
		});
		const faces = outline.map(([r, z], i) => {
			const j = (i + 1) % outline.length, [r2, z2] = outline[j]!, p = rings[i]!, q = rings[j]!, on = (edge: string, way: boolean): string => add(`ORIENTED_EDGE('',*,*,${edge},${way ? '.T.' : '.F.'})`);
			if (z === z2) {
				const loop = (edge: string, way: boolean, outer: boolean): string => add(`${outer ? 'FACE_OUTER_BOUND' : 'FACE_BOUND'}('',${add(`EDGE_LOOP('',(${on(edge, way)}))`)},.T.)`);
				return add(`ADVANCED_FACE('',(${[loop(p.edge, true, r > r2), loop(q.edge, false, r2 > r)].join()}),${add(`PLANE('',${axis(z)})`)},${r2 < r ? '.T.' : '.F.'})`);
			}
			const long = Math.hypot(r2 - r, z2 - z), seam = add(`EDGE_CURVE('',${p.corner},${q.corner},${add(`LINE('',${p.at},${add(`VECTOR('',${add(`DIRECTION('',(${real((r2 - r) / long)},0.,${real((z2 - z) / long)}))`)},1.)`)})`)},.T.)`);
			const wider = (r2 - r) * (z2 - z) > 0, surface = r === r2 ? `CYLINDRICAL_SURFACE('',${axis(z)},${real(r)})` : `CONICAL_SURFACE('',${axis(z, wider ? up : down)},${real(r)},${real(Math.atan(Math.abs((r2 - r) / (z2 - z))))})`;
			return add(`ADVANCED_FACE('',(${add(`FACE_OUTER_BOUND('',${add(`EDGE_LOOP('',(${[on(p.edge, true), on(seam, true), on(q.edge, false), on(seam, false)].join()}))`)},.T.)`)}),${add(surface)},${z2 > z ? '.T.' : '.F.'})`);
		});
		const solid = add(`MANIFOLD_SOLID_BREP('${name}',${add(`CLOSED_SHELL('',(${faces.join()}))`)})`);
		const look = add(`SURFACE_STYLE_USAGE(.BOTH.,${add(`SURFACE_SIDE_STYLE('',(${add(`SURFACE_STYLE_FILL_AREA(${add(`FILL_AREA_STYLE('',(${add(`FILL_AREA_STYLE_COLOUR('',${add(`COLOUR_RGB('',${color.map(real).join()})`)})`)}))`)})`)}))`)})`);
		styles.push(add(`STYLED_ITEM('',(${add(`PRESENTATION_STYLE_ASSIGNMENT((${look}))`)}),${solid})`));
		return solid;
	};
	const solids = [turned('flange', [0, 0], [[14, 0], [50, 0], [50, 10], [30, 10], [24, 34], [24, 52], [21, 55], [14, 55]], [0.55, 0.62, 0.7])];
	for (let i = 0; i < 6; i++) {
		const a = (i * Math.PI) / 3, at = [40 * Math.cos(a), 40 * Math.sin(a)] as const;
		// A bolt with a hollow head, and its washer.
		solids.push(turned('bolt', at, [[2.5, 12], [2.5, 15], [2.5, 19], [5, 19], [6, 18], [6, 12]], [0.85, 0.62, 0.2]), turned('washer', at, [[2.5, 10], [7.5, 10], [7.5, 12], [2.5, 12]], [0.3, 0.32, 0.36]));
	}
	const units = [add(`(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))`), add(`(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))`), add(`(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())`)];
	const space = add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNIT_ASSIGNED_CONTEXT((${units.join()}))REPRESENTATION_CONTEXT('',''))`), shape = add(`ADVANCED_BREP_SHAPE_REPRESENTATION('',(${[origin, ...solids].join()}),${space})`);
	const app = add(`APPLICATION_CONTEXT('')`), product = add(`PRODUCT('Flange','Flange','',(${add(`PRODUCT_CONTEXT('',${app},'')`)}))`);
	const definition = add(`PRODUCT_DEFINITION('','',${add(`PRODUCT_DEFINITION_FORMATION('','',${product})`)},${add(`PRODUCT_DEFINITION_CONTEXT('',${app},'')`)})`);
	add(`SHAPE_DEFINITION_REPRESENTATION(${add(`PRODUCT_DEFINITION_SHAPE('','',${definition})`)},${shape})`);
	add(`MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(${styles.join()}),${space})`);
	return bytes(`ISO-10303-21;\nHEADER;FILE_DESCRIPTION((''),'2;1');FILE_NAME('','',(''),(''),'','','');FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));ENDSEC;\nDATA;\n${lines.map((l, i) => `#${i + 1}=${l};`).join('\n')}\nENDSEC;END-ISO-10303-21;`);
}

/** An IGES file: a bracket of blocks and cylinders joined and cut, and a drawing sheet with four views of it, one in perspective. */
export function bracketIGES(): Uint8Array {
	const eight = (...n: (number | string)[]): string => n.map((x) => `${x}`.padStart(8)).join(''), end = (n: number): string => `${n}`.padStart(7), rows: string[] = [], where: string[] = [];
	/** Adds a thing; returns the number that others know it by. */
	const add = (type: number, form: number, values: readonly (number | string)[], use = '00000000', move = 0): number => {
		const text = `${[type, ...values].join()};`.match(/.{1,64}/g)!, of = where.length + 1;
		where.push(`${eight(type, rows.length + 1, 0, 0, 0, 0, move, 0)}${use}D${end(of)}`, `${eight(type, 0, 0, text.length, form, '', '', '', 0)}D${end(of + 1)}`);
		for (const line of text) rows.push(`${line.padEnd(64)}${eight(of)}P${end(rows.length + 1)}`);
		return of;
	};
	const PART = '00010000', [join, cut] = [1, 3];
	const base = add(150, 0, [8, 5, 1], PART), wall = add(150, 0, [1, 5, 5, 0, 0, 0], PART), hub = add(154, 0, [1.6, 1.5, 5, 2.5, 0.9], PART);
	const holes = [add(154, 0, [4, 0.8, 5, 2.5, -1], PART), add(154, 0, [3, 0.35, 7.3, 0.7, -1], PART), add(154, 0, [3, 0.35, 7.3, 4.3, -1], PART), add(154, 0, [3, 1.1, -1, 2.5, 3.2, 1, 0, 0], PART)];
	// In Polish notation: what is joined or cut, then how.
	add(180, 0, [5 + holes.length * 2, -base, -wall, join, -hub, join, ...holes.flatMap((h) => [-h, cut])]);
	const r = Math.SQRT1_2, s = 1 / Math.sqrt(6), t = 1 / Math.sqrt(3);
	const front = add(124, 0, [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0]), corner = add(124, 0, [r, r, 0, 0, -s, s, 2 * s, 0, t, -t, t, 0]);
	const views = [add(410, 0, [1, 1]), add(410, 0, [2, 1], '00000000', front), add(410, 0, [3, 1], '00000000', corner), add(410, 1, [4, 1, 0.62, -0.68, 0.4, 4, 2.5, 1.5, 4 + 9.3, 2.5 - 10.2, 1.5 + 6, 0, 0, 1, 8, -8, 8, -8, 8, 0])];
	add(404, 0, [views.length, ...[[1, 8.5], [1, 1], [16, 1], [18.5, 11]].flatMap(([x, y], i) => [views[i]!, x!, y!]), 0], '00000100');
	return bytes([`${''.padEnd(72)}S      1`, `${'1H,,1H;,,,,,32,38,6,308,15,,1.,2,2HMM,1,0.01,,0.001,40.;'.padEnd(72)}G      1`, ...where, ...rows, `${`S      1G      1D${end(where.length)}P${end(rows.length)}`.padEnd(72)}T      1`].join('\n'));
}

/** An IFC file: a small house, with openings cut out of its walls, as an architect's program saves it. */
export function houseIFC(): Uint8Array {
	const lines: string[] = [], add = (text: string): string => `#${lines.push(text)}`, point = (...p: number[]): string => add(`IFCCARTESIANPOINT((${p.map(real).join()}))`), way = (...p: number[]): string => add(`IFCDIRECTION((${p.map(real).join()}))`);
	const up = way(0, 0, 1), along = way(1, 0, 0), across = way(0, 1, 0), place = (x: number, y: number, z: number, axis = up, side = along): string => add(`IFCAXIS2PLACEMENT3D(${point(x, y, z)},${axis},${side})`), home = place(0, 0, 0);
	const space = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-5,${home},$)`), units = add(`IFCUNITASSIGNMENT((${add('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)')}))`), project = add(`IFCPROJECT('p',$,'House',$,$,$,$,(${space}),${units})`), ground = add(`IFCLOCALPLACEMENT($,${home})`), storey = add(`IFCBUILDINGSTOREY('s',$,'Ground floor',$,$,${ground},$,$,.ELEMENT.,0.)`);
	add(`IFCRELAGGREGATES('a',$,$,$,${project},(${storey}))`);
	const parts: string[] = [];
	let n = 0;
	const shape = (solid: string): string => add(`IFCPRODUCTDEFINITIONSHAPE($,$,(${add(`IFCSHAPEREPRESENTATION(${space},'Body','SweptSolid',(${solid}))`)}))`), spot = (x: number, y: number, z: number): string => add(`IFCLOCALPLACEMENT(${ground},${place(x, y, z)})`);
	const paint = (solid: string, [r, g, b]: Vec3, clear = 0): void => void add(`IFCSTYLEDITEM(${solid},(${add(`IFCSURFACESTYLE($,.BOTH.,(${add(`IFCSURFACESTYLERENDERING(${add(`IFCCOLOURRGB($,${[r, g, b].map(real).join()})`)},${real(clear)},$,$,$,$,$,$,.FLAT.)`)}))`)}),$)`);
	/** A box, from the middle of its foot. */
	const box = (w: number, d: number, h: number): string => add(`IFCEXTRUDEDAREASOLID(${add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,$,${real(w)},${real(d)})`)},${home},${up},${real(h)})`);
	const block = (kind: string, name: string, at: Vec3, size: Vec3, color: Vec3, clear = 0): string => { const solid = box(...size), part = add(`${kind}('${n++}',$,'${name}',$,$,${spot(...at)},${shape(solid)},$,$${/WINDOW|DOOR/.test(kind) ? ',$,$,$,$' : ''})`); paint(solid, color, clear); parts.push(part); return part; };
	const opening = (wall: string, at: Vec3, size: Vec3): void => void add(`IFCRELVOIDSELEMENT('${n++}',$,$,$,${wall},${add(`IFCOPENINGELEMENT('${n++}',$,'Opening',$,$,${spot(...at)},${shape(box(...size))},$,.OPENING.)`)})`);
	const white: Vec3 = [0.9, 0.87, 0.8], glass: Vec3 = [0.45, 0.7, 0.85], wood: Vec3 = [0.42, 0.22, 0.1];
	block('IFCSLAB', 'Floor', [0, 0, -0.2], [7, 5.4, 0.2], [0.5, 0.5, 0.5]);
	const south = block('IFCWALL', 'South wall', [0, -2.4, 0], [6.4, 0.2, 2.6], white), north = block('IFCWALL', 'North wall', [0, 2.4, 0], [6.4, 0.2, 2.6], white), west = block('IFCWALL', 'West wall', [-3.1, 0, 0], [0.2, 4.6, 2.6], white), east = block('IFCWALL', 'East wall', [3.1, 0, 0], [0.2, 4.6, 2.6], white);
	for (const [wall, at, size] of [[south, [-1.9, -2.4, 0.9], [1.4, 0.2, 1.2]], [south, [1.9, -2.4, 0.9], [1.4, 0.2, 1.2]], [north, [0, 2.4, 0.9], [2.4, 0.2, 1.2]], [west, [-3.1, 0, 0.9], [0.2, 1.8, 1.2]], [east, [3.1, 0, 0.9], [0.2, 1.8, 1.2]]] as [string, Vec3, Vec3][]) {
		opening(wall, at, [Math.max(size[0], 0.6 * +(size[0] < 0.3)), Math.max(size[1], 0.6 * +(size[1] < 0.3)), size[2]]);
		block('IFCWINDOW', 'Window', at, [size[0] < 0.3 ? 0.04 : size[0], size[1] < 0.3 ? 0.04 : size[1], size[2]], glass, 0.55);
	}
	opening(south, [0, -2.4, 0], [1, 0.6, 2.1]);
	block('IFCDOOR', 'Door', [0, -2.36, 0], [1, 0.06, 2.1], wood);
	// The roof: a chevron pulled along the house; and what closes the walls below it.
	const pulled = (name: string, outline: readonly (readonly [number, number])[], x: number, long: number, color: Vec3): void => {
		const ring = outline.map(([a, b]) => point(a, b)), solid = add(`IFCEXTRUDEDAREASOLID(${add(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${add(`IFCPOLYLINE((${[...ring, ring[0]!].join()}))`)})`)},${place(x, 0, 0, along, across)},${up},${real(long)})`);
		paint(solid, color);
		parts.push(add(`IFCSLAB('${n++}',$,'${name}',$,$,${ground},${shape(solid)},$,.ROOF.)`));
	};
	pulled('Roof', [[-3, 2.35], [0, 4.6], [3, 2.35], [3, 2.6], [0, 4.85], [-3, 2.6]], -3.7, 7.4, [0.55, 0.16, 0.1]);
	for (const x of [-3.2, 3]) pulled('Gable', [[-2.5, 2.6], [2.5, 2.6], [2.5, 2.725], [0, 4.6], [-2.5, 2.725]], x, 0.2, white);
	block('IFCWALL', 'Chimney', [1.7, 0.9, 3.4], [0.5, 0.5, 1.7], [0.6, 0.3, 0.22]);
	add(`IFCRELCONTAINEDINSPATIALSTRUCTURE('c',$,$,$,(${parts.join()}),${storey})`);
	return bytes(`ISO-10303-21;\nHEADER;FILE_DESCRIPTION((''),'2;1');FILE_NAME('','',(''),(''),'','','');FILE_SCHEMA(('IFC4'));ENDSEC;\nDATA;\n${lines.map((l, i) => `#${i + 1}=${l};`).join('\n')}\nENDSEC;END-ISO-10303-21;`);
}

/** A PDB file: a buckyball, 60 atoms of carbon at the corners of a football. */
export function buckyballPDB(): Uint8Array {
	const g = (1 + Math.sqrt(5)) / 2, atoms: Vec3[] = [];
	for (const [a, b, c] of [[0, 1, 3 * g], [1, 2 + g, 2 * g], [g, 2, 2 * g + 1]] as Vec3[])
		for (let sign = 0; sign < 8; sign++) {
			if (!a && sign & 1) continue;
			const p: Vec3 = [sign & 1 ? -a : a, sign & 2 ? -b : b, sign & 4 ? -c : c];
			for (let k = 0; k < 3; k++) atoms.push([p[k % 3]!, p[(k + 1) % 3]!, p[(k + 2) % 3]!]);
		}
	// The edges are 2 long, and bonds 1.43 ångströms.
	const near = (a: Vec3, b: Vec3): boolean => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 2.1;
	return bytes([
		...atoms.map((p, i) => `HETATM${`${i + 1}`.padStart(5)}  C   C60 A   1    ${p.map((v) => (v * 0.715).toFixed(3).padStart(8)).join('')}  1.00  0.00           C`),
		...atoms.map((p, i) => `CONECT${[i, ...atoms.flatMap((q, j) => (j !== i && near(p, q) ? [j] : []))].map((j) => `${j + 1}`.padStart(5)).join('')}`),
		'END',
	].join('\n'));
}

/** An SVG drawing: gradients, a pattern, a soft shadow, a clip, and words along a curve. */
export const posterSVG = (): Uint8Array =>
	bytes(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 240">
<defs>
<linearGradient id="sky" x2="0" y2="1"><stop stop-color="#1c2c5e"/><stop offset=".6" stop-color="#c8607a"/><stop offset="1" stop-color="#ffc46b"/></linearGradient>
<radialGradient id="sun"><stop stop-color="#fffbe0"/><stop offset=".7" stop-color="#ffd76a"/><stop offset="1" stop-color="#ff9d4a"/></radialGradient>
<pattern id="waves" width="24" height="10" patternUnits="userSpaceOnUse"><rect width="24" height="10" fill="#143a5c"/><path d="M0 5Q6 0 12 5T24 5" fill="none" stroke="#7fc4d8" stroke-width="1.5"/></pattern>
<filter id="soft" x="-.3" y="-.3" width="1.6" height="1.6"><feGaussianBlur in="SourceAlpha" stdDeviation="4"/><feOffset dy="5"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<path id="arc" d="M50 112A110 88 0 0 1 270 112" fill="none"/>
</defs>
<rect width="320" height="240" rx="14" fill="url(#sky)"/>
<circle cx="160" cy="120" r="46" fill="url(#sun)"/>
<path d="M0 168L52 104L88 140L132 88L190 156L236 112L320 172V190H0z" fill="#33224a"/>
<rect y="180" width="320" height="46" fill="url(#waves)"/>
<g filter="url(#soft)"><path d="M118 184H206L192 204H132z" fill="#f4efe2"/><path d="M160 178V112L200 172z" fill="#e8543f"/><path d="M155 178V124L128 172z" fill="#f4efe2"/></g>
<text font-family="Georgia, serif" font-size="25" fill="#fff6dc"><textPath href="#arc" startOffset="50%" text-anchor="middle">Drawn from an SVG file</textPath></text>
</svg>`);

/** A LightWave file: balls and blocks, each with a pattern that its nodes work out. */
export function patternsLWO(): Uint8Array {
	const join = (...parts: Uint8Array[]): Uint8Array => {
		const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
		parts.reduce((o, p) => (out.set(p, o), o + p.length), 0);
		return out;
	};
	const numbers = (set: 'setUint16' | 'setUint32' | 'setFloat32' | 'setFloat64', size: number, n: readonly number[]): Uint8Array => {
		const out = new Uint8Array(n.length * size), v = new DataView(out.buffer);
		n.forEach((x, i) => v[set](i * size, x));
		return out;
	};
	const u16 = (...n: number[]) => numbers('setUint16', 2, n), u32 = (...n: number[]) => numbers('setUint32', 4, n), text = (s: string) => bytes(s + (s.length % 2 ? '\0' : '\0\0'));
	const chunk = (id: string, ...parts: Uint8Array[]): Uint8Array => { const body = join(...parts); return join(bytes(id), u32(body.length), body, new Uint8Array(body.length % 2)); }, form = (id: string, ...parts: Uint8Array[]) => chunk('FORM', bytes(id), ...parts);
	const entry = (name: string, ...n: number[]) => form('ENTR', chunk('NAME', text(name)), form('VALU', chunk('    ', text(n.length > 1 ? 'vparam3' : 'vparam')), form('VALU', chunk('    ', u32(n.length), numbers('setFloat64', 8, n), u32(0)))));
	const node = (kind: string, name: string, ...entries: Uint8Array[]) => form('NTAG', chunk('NRNM', text(kind)), chunk('NNME', text(name)), form('NDTA', form('ATTR', form('META', form('ADAT', ...entries))))), link = (to: string, input: string, from: string) => [chunk('INME', text(to)), chunk('IINM', text(input)), chunk('IINN', text(from)), chunk('IONM', text('Color'))];
	const looks: [kind: string, bg: Vec3, fg: Vec3, scale: number][] = [
		['Wood', [0.55, 0.28, 0.11], [0.25, 0.1, 0.03], 1.4], ['Marble', [0.9, 0.88, 0.84], [0.25, 0.27, 0.32], 0.9], ['Brick', [0.7, 0.68, 0.62], [0.62, 0.2, 0.12], 0.6], ['Honeycomb', [0.9, 0.6, 0.1], [0.3, 0.14, 0.02], 0.35],
		['Checkerboard', [0.92, 0.9, 0.85], [0.1, 0.12, 0.16], 0.4], ['Pebbles', [0.12, 0.13, 0.12], [0.6, 0.58, 0.5], 0.4], ['Veins', [0.03, 0.12, 0.09], [0.35, 0.85, 0.6], 0.8], ['Crust', [0.25, 0.5, 0.2], [0.9, 0.85, 0.7], 0.35],
	];
	const points: number[] = [], faces: number[] = [], tags: number[] = [];
	looks.forEach((_, t) => {
		const x = ((t % 4) - 1.5) * 2.5, y = t < 4 ? 1.25 : -1.25, first = points.length / 3, face = (...f: number[]) => { faces.push(f.length, ...f.map((i) => first + i)); tags.push(tags.length / 2, t); };
		if ((t + (t >> 2)) % 2) {
			for (let i = 0; i <= 24; i++) for (let j = 0; j < 48; j++) { const a = (i / 24) * Math.PI, b = (j / 48) * 2 * Math.PI; points.push(x + Math.sin(a) * Math.cos(b), y + Math.cos(a), Math.sin(a) * Math.sin(b)); }
			for (let i = 0; i < 24; i++) for (let j = 0; j < 48; j++) { const k = (j + 1) % 48; face(i * 48 + j, i * 48 + k, i * 48 + 48 + k, i * 48 + 48 + j); }
		} else {
			for (let i = 0; i < 8; i++) { const [a, b] = [i & 1 ? 0.8 : -0.8, i & 4 ? 0.8 : -0.8]; points.push(x + a * 0.82 + b * 0.57, y + (i & 2 ? 0.8 : -0.8), b * 0.82 - a * 0.57); }
			for (const f of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]) face(...f);
		}
	});
	return form('LWO3', chunk('TAGS', ...looks.map(([kind]) => text(kind))), chunk('LAYR', u16(0, 0), numbers('setFloat32', 4, [0, 0, 0]), text('')), chunk('PNTS', numbers('setFloat32', 4, points)), chunk('POLS', bytes('FACE'), u16(...faces)), chunk('PTAG', bytes('SURF'), u16(...tags)),
		...looks.map(([kind, bg, fg, scale]) => form('SURF', chunk('    ', text(kind), text('')), form('NODS', form('NNDS', node('Principled BSDF', 'Material', entry('Color', 1, 1, 1), entry('Roughness', 0.45)), node(kind, 'Pattern', entry('Bg Color', ...bg), entry('Fg Color', ...fg), entry('Scale', scale, scale, scale))), form('NCON', ...link('Surface', 'Material', 'Material'), ...link('Material', 'Color', 'Pattern'))), chunk('SMAN', numbers('setFloat32', 4, [1.2])))));
}
