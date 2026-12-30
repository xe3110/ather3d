// OBJ and MTL files, the pair nearly every 3D program reads.
import type { MaterialData, ResourceHandle, SceneNode, TextureData } from '../core/index.ts';
import { pictureOf, placedMeshes, roughnessOf, sayer, srgb, type ExportOptions } from './written.ts';

const MAPS = { map_Kd: 'baseColorTexture', map_Ke: 'emissiveTexture', map_d: 'alphaTexture', norm: 'normalTexture', map_Bump: 'bumpTexture', map_Pr: 'roughnessTexture', map_Pm: 'metalnessTexture' } as const;

/**
 * Writes the meshes, lines and points under `root` as an OBJ file, where they are in the world, with its materials and
 * pictures: every file by its name. Save them together: `name.obj` names `name.mtl`, and that its pictures.
 */
export async function exportOBJ(root: SceneNode, options: ExportOptions & { readonly name?: string } = {}): Promise<Map<string, Uint8Array>> {
	const warn = sayer(options), { name = 'model' } = options, lines = [`mtllib ${name}.mtl`], looks = new Map<MaterialData, string>(), mtl: string[] = [], pictures = new Map<TextureData, { file: string; data: Promise<Uint8Array> } | undefined>();
	const short = (x: number): string => `${+x.toPrecision(7)}`, word = (s: string): string => s.replace(/\s+/g, '_');
	const lookOf = (m: MaterialData): string => {
		if (looks.has(m)) return looks.get(m)!;
		const id = `material${looks.size}`, color = (c: readonly number[]): string => c.slice(0, 3).map((x) => short(srgb(x))).join(' '), rough = roughnessOf(m);
		looks.set(m, id);
		mtl.push(`newmtl ${id}`, `Kd ${color(m.baseColor ?? [1, 1, 1])}`, `Ke ${color(m.emissiveFactor ?? [0, 0, 0])}`, `Ns ${short(Math.min(1000, 2 / Math.max(rough, 0.01) ** 2 - 2))}`, `Pr ${short(rough)}`, `Pm ${short(m.metallic ?? 0)}`, `d ${m.alphaMode === 'blend' ? m.baseColor?.[3] ?? 1 : 1}`, `illum ${m.shading === 'unlit' ? 0 : 2}`);
		for (const [key, slot] of Object.entries(MAPS)) {
			const tex = (m[slot] as ResourceHandle<TextureData> | undefined)?.value;
			if (!tex) continue;
			if (!pictures.has(tex)) {
				const data = pictureOf(tex, slot, warn);
				pictures.set(tex, data && { file: `${name}-${pictures.size}.png`, data });
			}
			const { offset: [x, y] = [0, 0], scale: [w, h] = [1, 1], rotation, matrix } = m.textureTransforms?.[slot.replace('Texture', '') as 'baseColor'] ?? {}, picture = pictures.get(tex);
			if (rotation || matrix) warn(`${slot}: MTL can move and scale pictures, but not turn them`);
			// V runs up there.
			if (picture) mtl.push(`${key}${w !== 1 || h !== 1 ? ` -s ${short(w)} ${short(h)} 1` : ''}${x || y || h !== 1 ? ` -o ${short(x)} ${short(1 - h - y)} 0` : ''} ${picture.file}`);
		}
		if (m.metallicRoughnessTexture) warn('MTL has no picture of metalness and roughness together');
		mtl.push('');
		return id;
	};
	let first = 1;
	for (const { name: own, geometry: g, material: m, positions: p, normals: n, indices } of placedMeshes(root, warn)) {
		const solid = !g.topology || g.topology === 'triangles', count = p.length / 3, step = solid ? 3 : g.topology === 'lines' ? 2 : 1;
		lines.push(`o ${word(own) || 'mesh'}`, `usemtl ${lookOf(m)}`);
		for (let i = 0; i < count; i++) lines.push(`v ${[...p.subarray(i * 3, i * 3 + 3)].map(short).join(' ')}${g.colors && m.vertexColors === true ? ` ${[...g.colors.subarray(i * 4, i * 4 + 3)].map((c) => short(srgb(c))).join(' ')}` : ''}`);
		// As many of each as of points, even those not used, so that one number does for all three.
		for (let i = 0; i < count; i++) lines.push(`vt ${short(g.uvs?.[i * 2] ?? 0)} ${short(1 - (g.uvs?.[i * 2 + 1] ?? 0))}`);
		for (let i = 0; i < count; i++) lines.push(`vn ${[...n.subarray(i * 3, i * 3 + 3)].map(short).join(' ')}`);
		for (let i = 0; i + step <= indices.length; i += step) lines.push(`${'plf'[step - 1]!}${Array.from({ length: step }, (_, k) => { const at = first + indices[i + k]!; return solid ? ` ${at}/${at}/${at}` : ` ${at}`; }).join('')}`);
		first += count;
	}
	const text = new TextEncoder(), out = new Map<string, Uint8Array>([[`${name}.obj`, text.encode(`${lines.join('\n')}\n`)], [`${name}.mtl`, text.encode(mtl.join('\n'))]]);
	for (const picture of pictures.values()) if (picture) out.set(picture.file, await picture.data);
	return out;
}
