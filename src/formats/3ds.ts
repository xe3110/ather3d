// 3DS: 3D Studio's models of the 1990s, which many collections still have.
import { SceneNode, type MaterialData } from '../core/index.ts';
import { createMat4, invertMat4, lookAtMat4, quatFromRotationMatrix, type Quat, type Vec3 } from '../math/index.ts';
import { linear, makeFaces } from './faces.ts';
import type { MapKey, ModelMap, ModelMaterial, ModelMesh, ModelReader } from './load.ts';

const MAPS: Readonly<Record<number, MapKey>> = { 0xa200: 'baseColorTexture', 0xa210: 'alphaTexture', 0xa230: 'bumpTexture', 0xa33d: 'emissiveTexture' };

/** 3DS models, for `loadModel()`: meshes with smoothing groups, materials and pictures, lights and cameras, where the file has them, and how they move. */
export const tds: ModelReader = async (file) => {
	const v = new DataView(file.buffer, file.byteOffset, file.byteLength), root = new SceneNode(), meshes: ModelMesh[] = [], materials = new Map<string, ModelMaterial>(), axes = new Map<string, Float32Array>(), shapes = new Map<string, { points: Float32Array; from: Map<ModelMesh, Uint32Array> }>(), hidden = new Set<string>();
	if (v.byteLength < 6 || v.getUint16(0, true) !== 0x4d4d) throw new Error('ather3d: not a 3DS file');
	const chunks = (from: number, end: number, see: (id: number, at: number, end: number) => void): void => {
		while (from + 6 <= end) {
			const size = v.getUint32(from + 2, true);
			if (size < 6) return;
			see(v.getUint16(from, true), from + 6, Math.min(end, from + size));
			from += size;
		}
	};
	const string = (at: number): string => { const end = file.indexOf(0, at); return new TextDecoder('latin1').decode(file.subarray(at, end < 0 ? undefined : end)); };
	const u16 = (at: number): number => v.getUint16(at, true), f32 = (at: number, n: number): Float32Array => Float32Array.from({ length: n }, (_, i) => v.getFloat32(at + i * 4, true));
	/** A color, or a share of 100, in a chunk of its own. */
	const value = (at: number, end: number): number[] => {
		let out: number[] = [0, 0, 0];
		chunks(at, end, (id, o) => (out = id === 0x10 || id === 0x13 ? [...f32(o, 3)].map(linear) : id === 0x11 || id === 0x12 ? [0, 1, 2].map((k) => linear(file[o + k]! / 255)) : id === 0x30 ? [u16(o) / 100] : id === 0x31 ? [f32(o, 1)[0]!] : out));
		return out;
	};
	const material = (at: number, end: number): void => {
		let name = '';
		const data: { -readonly [K in keyof MaterialData]?: MaterialData[K] } = { roughness: 0.7 }, maps: Partial<Record<MapKey, ModelMap>> = {};
		chunks(at, end, (id, o, stop) => {
			if (id === 0xa000) name = string(o);
			else if (id === 0xa020) data.baseColor = [...(value(o, stop) as [number, number, number]), data.baseColor?.[3] ?? 1];
			else if (id === 0xa040) data.roughness = Math.sqrt(2 / (value(o, stop)[0]! * 128 + 2));
			else if (id === 0xa081) data.doubleSided = true;
			else if (id === 0xa050) {
				const alpha = 1 - value(o, stop)[0]!, [r, g, b] = data.baseColor ?? [1, 1, 1];
				if (alpha < 1) (data.baseColor = [r, g, b, alpha]), (data.alphaMode = 'blend');
			} else if (MAPS[id]) {
				let picture = '', scale: [number, number] = [1, 1], offset: [number, number] = [0, 0];
				chunks(o, stop, (sub, p) => {
					if (sub === 0xa300) picture = string(p);
					else if (sub === 0xa354) scale = [scale[0], f32(p, 1)[0]!];
					else if (sub === 0xa356) scale = [f32(p, 1)[0]!, scale[1]];
					else if (sub === 0xa358) offset = [f32(p, 1)[0]!, offset[1]];
					else if (sub === 0xa35a) offset = [offset[0], f32(p, 1)[0]!];
				});
				if (picture) maps[MAPS[id]!] = { file: picture, transform: scale[0] === 1 && scale[1] === 1 && !offset[0] && !offset[1] ? undefined : { matrix: [scale[0], 0, 0, scale[1], offset[0], 1 - scale[1] - offset[1]] } };
			}
		});
		// Colors under a picture are for programs that can't show it.
		if (maps.baseColorTexture) data.baseColor = [1, 1, 1, data.baseColor?.[3] ?? 1];
		materials.set(name, { name, data, maps });
	};
	const mesh = (name: string, at: number, end: number): void => {
		let points: Float32Array | undefined, uvs: Float32Array | undefined, corners: number[] = [], smooth: Uint32Array | undefined;
		const uses: string[] = [''], used: number[] = [];
		chunks(at, end, (id, o, stop) => {
			if (id === 0x4110) points = f32(o + 2, u16(o) * 3);
			else if (id === 0x4160) axes.set(name, f32(o, 12));
			else if (id === 0x4140) uvs = f32(o + 2, u16(o) * 2);
			else if (id === 0x4120) {
				const count = u16(o);
				corners = Array.from({ length: count * 3 }, (_, i) => u16(o + 2 + Math.floor(i / 3) * 8 + (i % 3) * 2));
				chunks(o + 2 + count * 8, stop, (sub, p) => {
					if (sub === 0x4150) smooth = Uint32Array.from({ length: count }, (_, i) => v.getUint32(p + i * 4, true));
					else if (sub === 0x4130) {
						const use = string(p), first = p + use.length + 1;
						for (let i = 0; i < u16(first); i++) used[u16(first + 2 + i * 2)] = uses.length;
						uses.push(use);
					}
				});
			}
		});
		if (!points || !corners.length) return;
		const from = new Map<ModelMesh, Uint32Array>();
		shapes.set(name, { points, from });
		for (const { group, geometry, from: of } of makeFaces({ points, corners, uvs: uvs ? [{ data: uvs, size: 2 }] : [], group: (face) => used[face] ?? 0, smooth: smooth && ((face) => smooth![face]!) })) {
			const node = new SceneNode({ name });
			root.add(node);
			const mesh = { node, geometry, material: materials.get(uses[group]!) };
			meshes.push(mesh), from.set(mesh, of);
		}
	};
	const light = (name: string, at: number, end: number): void => {
		const position = [...f32(at, 3)] as Vec3;
		let color: Vec3 = [1, 1, 1], power = 1, on = true, spot: number[] | undefined;
		chunks(at + 12, end, (id, o) => {
			if (id === 0x10 || id === 0x11) color = value(o - 6, o + 12) as Vec3;
			else if (id === 0x4610) spot = [...f32(o, 5)];
			else if (id === 0x4620) on = false;
			else if (id === 0x465b) power = f32(o, 1)[0]!;
		});
		if (!on) return;
		// Lights of that time are as bright from any distance.
		const base = { color, intensity: Math.PI * power, decay: 0 }, [x, y, z, inner, outer] = spot ?? [], way = [x! - position[0], y! - position[1], z! - position[2]] as Vec3, long = Math.hypot(...way) || 1;
		root.add(new SceneNode({ name, position, attachment: spot ? { kind: 'spot-light', ...base, direction: way.map((d) => d / long) as Vec3, castShadow: false, angle: (Math.min(outer!, 178) * Math.PI) / 360, penumbra: Math.max(0, 1 - inner! / outer!) } : { kind: 'point-light', ...base } }));
	};
	/** From a place to another, rolled left by so many degrees. */
	const look = (from: Vec3, to: Vec3, roll: number): Quat => {
		const place = createMat4(), s = Math.sin((roll * Math.PI) / 360), c = Math.cos((roll * Math.PI) / 360);
		invertMat4(place, lookAtMat4(createMat4(), from, to, [0, 0, 1]));
		const [x, y, z, w] = quatFromRotationMatrix([0, 0, 0, 1], place);
		return [x * c + y * s, y * c - x * s, z * c + w * s, w * c - z * s];
	};
	// Pictures were 4 by 3 then, and what counts is how wide they are.
	const fov = (degrees: number): number => 2 * Math.atan(0.75 * Math.tan((degrees * Math.PI) / 360));
	const camera = (name: string, at: number): void => {
		const n = f32(at, 8), position = [...n.slice(0, 3)] as Vec3;
		root.add(new SceneNode({ name, position, quaternion: look(position, [...n.slice(3, 6)] as Vec3, n[6]!), attachment: { kind: 'camera', near: 0.1, far: 10000, reverseZ: true, fovRad: fov(2400 / (n[7] || 50)) } }));
	};
	let keys: [number, number] | undefined;
	chunks(6, v.getUint32(2, true), (id, at, end) => {
		// Files that only stand still have one key for each thing, where it is anyway; but for a mesh that is shown twice.
		if (id === 0xb000) { const seen = new Set<string>(); chunks(at, end, (kind, o, stop) => chunks(o, stop, (key, p) => { const name = key === 0xb010 && kind === 0xb002 ? string(p) : ''; if ((key >= 0xb020 && key <= 0xb026 && v.getUint32(p + 10, true) > 1) || (seen.has(name) && name[0] !== '$')) keys = [at, end]; if (name) seen.add(name); })); }
		// Materials come first in all files, as meshes name them.
		if (id === 0x3d3d) chunks(at, end, (sub, o, stop) => {
			if (sub === 0xafff) material(o, stop);
			else if (sub === 0x4000) {
				const name = string(o);
				chunks(o + name.length + 1, stop, (kind, p, last) => (kind === 0x4100 ? mesh(name, p, last) : kind === 0x4600 ? light(name, p, last) : kind === 0x4700 ? camera(name, p) : kind === 0x4010 && hidden.add(name)));
			}
		});
	});
	const animations = keys && (await import('./3ds-keys.ts')).moveAll({ v, root, meshes, axes, shapes, hidden, chunks, string, look, fov, linear, node: (name) => new SceneNode({ name }) }, ...keys);
	return { root, meshes, up: 'z', ...(animations ? { animations } : {}) };
};
