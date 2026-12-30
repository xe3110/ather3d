// G-code: the paths of 3D printers, as lines.
import { SceneNode } from '../core/index.ts';
import { looseGeometry } from './faces.ts';
import type { Model } from './load.ts';

/** G-code files, for `loadModel()`: what is printed, layer by layer, in nodes named `layer 0`, `layer 1`, … under one named `printed`; and the ways between under `moves`, not `visible` at first. Arcs too. */
export const gcode = (file: Uint8Array): Model => {
	const at = { X: 0, Y: 0, Z: 0, E: 0 }, layers = new Map<number, number[]>(), moves: number[] = [], text = new TextDecoder().decode(file);
	let relative = false, relativeE = false, unit = 1;
	const line = (to: { X: number; Y: number; Z: number }, prints: boolean): void => {
		let into = moves;
		if (prints) { const z = Math.round(to.Z * 1000); into = layers.get(z) ?? []; layers.set(z, into); }
		into.push(at.X, at.Y, at.Z, to.X, to.Y, to.Z);
		Object.assign(at, to);
	};
	for (const raw of text.split('\n')) {
		const words = raw.replace(/;.*|\([^)]*\)/g, '').toUpperCase().matchAll(/([A-Z])\s*([-+]?[\d.]+)/g), n: Record<string, number> = {};
		let code = '';
		for (const [, letter, value] of words) if (!code && /[GM]/.test(letter!)) code = letter! + +value!; else n[letter!] ??= +value!;
		const get = (k: 'X' | 'Y' | 'Z' | 'E', from = k === 'E' ? relativeE : relative): number => (n[k] === undefined ? at[k] : n[k] * unit + (from ? at[k] : 0));
		if (code === 'G0' || code === 'G1' || code === 'G2' || code === 'G3') {
			const to = { X: get('X'), Y: get('Y'), Z: get('Z') }, e = get('E'), prints = e > at.E;
			if (code === 'G2' || code === 'G3') {
				let [i, j] = [(n['I'] ?? 0) * unit, (n['J'] ?? 0) * unit];
				const way = code === 'G3' ? 1 : -1;
				if (n['R'] !== undefined) {
					// The center is to the side of the line between the ends.
					const dx = to.X - at.X, dy = to.Y - at.Y, d = Math.hypot(dx, dy) || 1, r = n['R'] * unit, h = Math.sqrt(Math.max(0, r * r - (d * d) / 4)) * way * Math.sign(r);
					(i = dx / 2 - (dy / d) * h), (j = dy / 2 + (dx / d) * h);
				}
				const [cx, cy, z] = [at.X + i, at.Y + j, at.Z], r = Math.hypot(i, j), a = Math.atan2(-j, -i);
				let sweep = (Math.atan2(to.Y - cy, to.X - cx) - a) * way;
				if (sweep <= 1e-6) sweep += Math.PI * 2;
				const steps = Math.ceil(sweep / (Math.PI / 18));
				for (let s = 1; s < steps; s++) line({ X: cx + r * Math.cos(a + (sweep * way * s) / steps), Y: cy + r * Math.sin(a + (sweep * way * s) / steps), Z: z + ((to.Z - z) * s) / steps }, prints);
			}
			if (to.X !== at.X || to.Y !== at.Y || to.Z !== at.Z) line(to, prints);
			at.E = e;
		} else if (code === 'G20' || code === 'G21') unit = code === 'G20' ? 25.4 : 1;
		else if (code === 'G90' || code === 'G91') relative = relativeE = code === 'G91';
		else if (code === 'M82' || code === 'M83') relativeE = code === 'M83';
		else if (code === 'G28') { const all = !/[XYZ]/.test(raw.toUpperCase().split('G28')[1] ?? ''); for (const k of ['X', 'Y', 'Z'] as const) if (all || raw.toUpperCase().includes(k)) at[k] = 0; }
		else if (code === 'G92') for (const k of ['X', 'Y', 'Z', 'E'] as const) if (n[k] !== undefined) at[k] = n[k] * unit;
	}
	const root = new SceneNode(), printed = new SceneNode({ name: 'printed' }), between = new SceneNode({ name: 'moves', visible: false });
	root.add(printed).add(between);
	const meshes = [...layers].sort(([a], [b]) => a - b).map(([, points], i) => { const node = new SceneNode({ name: `layer ${i}` }); printed.add(node); return { node, geometry: looseGeometry('lines', new Float32Array(points)), material: PRINTED }; });
	if (moves.length) meshes.push({ node: between, geometry: looseGeometry('lines', new Float32Array(moves)), material: MOVES });
	return { root, meshes, up: 'z', meters: 0.001 };
};
const PRINTED = { name: 'printed', data: { baseColor: [1, 0.25, 0.02, 1] as [number, number, number, number] } }, MOVES = { name: 'moves', data: { baseColor: [0.05, 0.3, 0.05, 1] as [number, number, number, number] } };
