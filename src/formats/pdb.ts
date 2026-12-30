// PDB: molecules, as balls and sticks.
import { SceneNode, type GeometryData } from '../core/index.ts';
import { linear, makeFaces } from './faces.ts';
import type { ModelMesh, ModelReader } from './load.ts';

// Elements in order, and Jmol's colors for them, which most programs share: 3 hex digits each.
const NAMES = 'HHeLiBeBCNOFNeNaMgAlSiPSClArKCaScTiVCrMnFeCoNiCuZnGaGeAsSeBrKrRbSrYZrNbMoTcRuRhPdAgCdInSnSbTeIXeCsBaLaCePrNdPmSmEuGdTbDyHoErTmYbLuHfTaWReOsIrPtAuHgTlPbBiPoAtRnFrRaAcThPaUNpPuAmCmBkCfEsFmMdNoLr'.match(/[A-Z][a-z]?/g)!;
const COLORS = 'fffdffc8fbf0fbb88835ff118d5bdea5e8f0baaec9f80ff32e28cd84c4f0eeebbcaaa89c97cd63e895c5c8378ab88688b8df90a225bc73a0f09ff9dd7bc5bb399288178068bbbfd8a7768896bc7090949a5180c07cfffcdfccfcafc8fc6fc4fc3fc2fc0f90e70c50b30a25bf5af29d27a269158ccdfc2bbca5555695ba507544894060707af0bf09f08f08f06f55e75d85d93cb2cb2bb1ab18c06';
/** Its color, and how big a ball it is drawn as, in ångströms. */
const lookOf = (element: string): { color: [number, number, number, number]; radius: number } => {
	const at = NAMES.indexOf(element === 'D' ? 'H' : element), rgb = at < 0 ? 'f19' : COLORS.slice(at * 3, at * 3 + 3);
	return { color: [...([0, 1, 2].map((k) => linear(parseInt(rgb[k]!, 16) / 15)) as [number, number, number]), 1], radius: at === 0 ? 0.25 : at < 10 ? 0.35 : 0.45 };
};

export interface Molecule {
	readonly atoms: readonly { readonly element: string; readonly position: readonly [number, number, number] }[];
	readonly bonds: readonly (readonly [number, number])[];
}
/** Reads a PDB file: its atoms, and the bonds it tells of. */
export function parsePDB(text: string): Molecule {
	const atoms: Molecule['atoms'][number][] = [], bonds = new Map<string, readonly [number, number]>(), ids = new Map<number, number>();
	for (const line of text.split(/\r?\n/)) {
		if (/^(ATOM|HETATM)/.test(line)) {
			const name = (line.slice(76, 78).trim() || line.slice(12, 14).trim()).replace(/[^A-Za-z]/g, '');
			ids.set(parseInt(line.slice(6, 11)), atoms.length);
			atoms.push({ element: name.charAt(0).toUpperCase() + name.slice(1).toLowerCase(), position: [30, 38, 46].map((o) => +line.slice(o, o + 8)) as [number, number, number] });
		} else if (line.startsWith('CONECT')) {
			const from = ids.get(parseInt(line.slice(6, 11)));
			for (const o of [11, 16, 21, 26]) {
				const to = ids.get(parseInt(line.slice(o, o + 5)));
				if (from !== undefined && to !== undefined && from !== to) bonds.set(from < to ? `${from} ${to}` : `${to} ${from}`, [from, to]);
			}
		} else if (line.startsWith('ENDMDL')) break;
	}
	return { atoms, bonds: [...bonds.values()] };
}

/** Molecules in PDB files, for `loadModel()`, an ångström as a unit. */
export const pdb: ModelReader = async (file) => {
	const { atoms, bonds } = parsePDB(new TextDecoder().decode(file)), { shapeOf } = await import('./usd-shapes.ts'), root = new SceneNode(), meshes: ModelMesh[] = [];
	if (!atoms.length) throw new Error('ather3d: the PDB file has no atoms');
	const geometry = (kind: string, sizes: Record<string, number>): GeometryData => { const s = shapeOf(kind, (name, or) => sizes[name] ?? or)!; return makeFaces({ ...s, normals: { data: s.normals, size: 3 } })[0]!.geometry; };
	const add = (name: string, shape: GeometryData, data: ModelMesh['material'], instances: readonly number[]): void => { const node = new SceneNode({ name }); root.add(node); meshes.push({ node, geometry: shape, material: data, instances: new Float32Array(instances) }); };
	const middle = [0, 1, 2].map((k) => { const all = atoms.map((a) => a.position[k]!); return (all.reduce((a, b) => Math.min(a, b), Infinity) + all.reduce((a, b) => Math.max(a, b), -Infinity)) / 2; }), at = (i: number): number[] => atoms[i]!.position.map((x, k) => x - middle[k]!);
	const ball = geometry('Sphere', { radius: 1 }), kinds = new Map<string, number[]>();
	atoms.forEach(({ element }, i) => { const { radius: r } = lookOf(element), all = kinds.get(element) ?? []; kinds.set(element, all); const [x, y, z] = at(i); all.push(r, 0, 0, 0, 0, r, 0, 0, 0, 0, r, 0, x!, y!, z!, 1); });
	for (const [element, all] of kinds) add(element, ball, { name: element, data: { baseColor: lookOf(element).color, roughness: 0.4 } }, all);
	if (bonds.length) add('bonds', geometry('Cylinder', { radius: 0.1, height: 1 }), { name: 'bonds', data: { baseColor: [0.6, 0.6, 0.6, 1], roughness: 0.4 } }, bonds.flatMap(([a, b]) => {
		const [p, q] = [at(a), at(b)], z = p.map((x, k) => q[k]! - x), n = Math.hypot(...z) || 1, u = z.map((x) => x / n), side = Math.abs(u[0]!) < 0.9 ? [1, 0, 0] : [0, 1, 0];
		const c = [u[1]! * side[2]! - u[2]! * side[1]!, u[2]! * side[0]! - u[0]! * side[2]!, u[0]! * side[1]! - u[1]! * side[0]!], l = Math.hypot(...c), x = c.map((v) => v / l), y = [u[1]! * x[2]! - u[2]! * x[1]!, u[2]! * x[0]! - u[0]! * x[2]!, u[0]! * x[1]! - u[1]! * x[0]!];
		return [...x, 0, ...y, 0, ...z, 0, ...p.map((v, k) => (v + q[k]!) / 2), 1];
	}));
	return { root, meshes };
};
