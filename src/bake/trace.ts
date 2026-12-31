// What light meets on its way: the scene's meshes as one, how they reflect, and the light its lights send straight to a
// point. Shared by light that is baked (./index.ts) and light that is live (./live.ts).
import type { GeometryData, MaterialData, MeshAttachment, ResourceHandle, SceneGraph, SceneNode, TextureData } from '../core/index.ts';
import { computeAABBFromPositions, type Vec3 } from '../math/index.ts';
import { MeshBVH, type RaycastHit } from '../spatial/index.ts';

/** @internal */
export const dot = (a: ArrayLike<number>, b: ArrayLike<number>): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** @internal What a material sends back, and gives off by itself, at a place of its textures, where their pixels are at hand. */
export function surface(m: MaterialData): (u: number, v: number) => [Vec3, Vec3] {
	const read = (h: ResourceHandle<TextureData> | undefined): ((u: number, v: number) => Vec3) => {
		const t = h?.value;
		if (!t || !t.format.startsWith('rgba8') || t.cube || t.data.length < t.width * t.height * 4) return () => [1, 1, 1];
		const srgb = t.format.endsWith('srgb');
		return (u, v) => {
			const wrap = (x: number, n: number): number => Math.min(n - 1, Math.floor((x - Math.floor(x)) * n)), o = (wrap(v, t.height) * t.width + wrap(u, t.width)) * 4;
			return [0, 1, 2].map((k) => (srgb ? linear(t.data[o + k]! / 255) : t.data[o + k]! / 255)) as Vec3;
		};
	};
	const base = read(m.baseColorTexture), glow = read(m.emissiveTexture), e = m.emissiveFactor ?? [0, 0, 0];
	return (u, v) => {
		const b = base(u, v), g = glow(u, v);
		return [b.map((x, k) => Math.min(0.98, x * m.baseColor[k]!)) as Vec3, g.map((x, k) => x * e[k]!) as Vec3];
	};
}

/** @internal The light that comes straight from the scene's lights to `p`, whose normal is `n`, ÷ π as light maps keep it. */
export type Direct = (p: Vec3, n: Vec3) => Vec3;
/** @internal */
export function directLight(scene: SceneGraph, blocked: (from: Vec3, to: Vec3, far: number) => boolean): Direct {
	const lights: SceneNode[] = [];
	const find = (n: SceneNode): void => {
		if (!n.visible) return;
		if (n.attachment && /^(directional|point|spot|rect-area)-light$/.test(n.attachment.kind)) lights.push(n);
		n.children.forEach(find);
	};
	find(scene.root);
	const turned = (m: ArrayLike<number>, d: Readonly<Vec3>): Vec3 => {
		const v = [0, 1, 2].map((k) => m[k]! * d[0] + m[4 + k]! * d[1] + m[8 + k]! * d[2]) as Vec3, l = Math.hypot(...v) || 1;
		return v.map((x) => x / l) as Vec3;
	};
	return (p, n) => {
		const sum: Vec3 = [0, 0, 0];
		for (const { attachment: a, worldMatrix: m } of lights) {
			const at: Vec3 = [m[12]!, m[13]!, m[14]!];
			const add = (to: Vec3, far: number, share: number, color: Readonly<Vec3>, power: number): void => {
				const facing = dot(to, n);
				if (facing > 0 && share > 0 && !blocked(p, to, far)) for (let k = 0; k < 3; k++) sum[k]! += (color[k]! * power * share * facing) / Math.PI;
			};
			const from = (q: Vec3): [Vec3, number] => {
				const v = q.map((x, k) => x - p[k]!) as Vec3, d = Math.max(1e-4, Math.hypot(...v));
				return [v.map((x) => x / d) as Vec3, d];
			};
			if (a?.kind === 'rect-area-light') {
				// From a few places on it, each with its share.
				const x = turned(m, [1, 0, 0]), y = turned(m, [0, 1, 0]), z = a.target ? from([0, 0, 0]) && (a.target.map((v, k) => at[k]! - v) as Vec3) : turned(m, [0, 0, 1]), l = Math.hypot(...z) || 1;
				for (let i = 0; i < 16; i++) {
					const u = (((i & 3) + 0.5) / 4 - 0.5) * a.width, v = (((i >> 2) + 0.5) / 4 - 0.5) * a.height, [to, d] = from(at.map((c, k) => c + x[k]! * u + y[k]! * v) as Vec3);
					add(to, d, (Math.max(0, dot(to, z) / l) * a.width * a.height) / 16 / (d * d), a.color, a.intensity);
				}
			} else if (a?.kind === 'point-light' || a?.kind === 'spot-light' || a?.kind === 'directional-light') {
				const sun = a.kind === 'directional-light', place: Vec3 = sun && Math.hypot(...at) < 1e-4 && !a.target && !a.direction ? [5, 10, 5] : at;
				const way = a.kind === 'point-light' ? undefined : a.direction ? turned(m, a.direction) : ((v: Vec3) => v.map((x) => x / (Math.hypot(...v) || 1)) as Vec3)((a.target ?? [0, 0, 0]).map((x, k) => x - place[k]!) as Vec3);
				if (a.kind === 'directional-light') {
					add(way!.map((x) => -x) as Vec3, Infinity, 1, a.color, a.intensity);
					continue;
				}
				const [to, d] = from(at), range = a.range ?? 0;
				let share = 1 / Math.max(d ** (a.decay ?? 2), 0.01);
				if (range > 0) share *= Math.min(1, Math.max(0, 1 - (d / range) ** 4)) ** 2;
				if (a.kind === 'spot-light') {
					const angle = Math.min(Math.max(a.angle ?? Math.PI / 6, 1e-3), Math.PI / 2 - 1e-3), outer = Math.cos(angle), inner = Math.max(Math.cos(angle * (1 - Math.min(Math.max(a.penumbra ?? 0, 0), 1))), outer + 1e-4), t = Math.min(1, Math.max(0, (-dot(to, way!) - outer) / (inner - outer)));
					share *= t * t * (3 - 2 * t);
				}
				add(to, d, share, a.color, a.intensity);
			}
		}
		return sum;
	};
}

/** @internal A mesh that light meets. */
export interface Item { readonly node: SceneNode; readonly mesh: MeshAttachment; readonly geometry: GeometryData; readonly mapped: boolean; readonly read: ReturnType<typeof surface>; /** Its first triangle, once in the world. */ first: number }
/** @internal The scene's solid meshes. */
export function itemsOf(scene: SceneGraph, filter?: (node: SceneNode) => boolean): Item[] {
	scene.update();
	const items: Item[] = [];
	const find = (node: SceneNode): void => {
		if (!node.visible) return;
		const a = node.attachment;
		if (a?.kind === 'mesh' && (a.geometry.value.topology ?? 'triangles') === 'triangles' && a.material.value.visible !== false && (a.material.value.alphaMode !== 'blend' && !((a.material.value.transmission ?? 0) > 0)) && (!filter || filter(node)))
			items.push({ node, mesh: a, geometry: a.geometry.value, mapped: !a.instances && !a.skin && !a.geometry.value.morphTargets?.length, read: surface(a.material.value), first: 0 });
		node.children.forEach(find);
	};
	find(scene.root);
	return items;
}

/** @internal All of them as one mesh, in the world: each triangle's corners and normals, whose it is and which of its own. */
export function worldOf(items: readonly Item[]): { P: Float32Array; N: Float32Array; owner: number[]; tri: number[]; eps: number; hit: RaycastHit; cast: (p: ArrayLike<number>, d: ArrayLike<number>, far: number) => boolean } {
	const positions: number[] = [], normals: number[] = [], owner: number[] = [], tri: number[] = [];
	items.forEach((it, i) => {
		const { positions: p, normals: q, indices } = it.geometry, all = it.mesh.instances, w = it.node.worldMatrix;
		it.first = owner.length;
		for (let c = 0; c < (all ? all.length / 16 : 1); c++) {
			const m = all ? new Float32Array(16).map((_, k) => [0, 1, 2, 3].reduce((s, j) => s + w[(k & 3) + j * 4]! * all[c * 16 + (k & ~3) + j]!, 0)) : w;
			// Normals go by the cofactors, which also right a mirrored mesh's.
			const col = [0, 4, 8].map((o) => [m[o]!, m[o + 1]!, m[o + 2]!] as Vec3), x = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], co = [x(col[1]!, col[2]!), x(col[2]!, col[0]!), x(col[0]!, col[1]!)], flip = dot(col[0]!, co[0]!) < 0 ? -1 : 1;
			for (let j = 0; j < indices.length; j++) {
				const o = indices[j]! * 3, n = [0, 1, 2].map((k) => (co[0]![k]! * q[o]! + co[1]![k]! * q[o + 1]! + co[2]![k]! * q[o + 2]!) * flip), l = Math.hypot(...n) || 1;
				for (let k = 0; k < 3; k++) positions.push(m[k]! * p[o]! + m[4 + k]! * p[o + 1]! + m[8 + k]! * p[o + 2]! + m[12 + k]!), normals.push(n[k]! / l);
			}
			for (let j = 0; j < indices.length / 3; j++) owner.push(i), tri.push(j);
		}
	});
	const P = new Float32Array(positions), N = new Float32Array(normals), bvh = new MeshBVH({ positions: P, normals: N, indices: Uint32Array.from({ length: P.length / 3 }, (_, i) => i), bounds: computeAABBFromPositions(P) });
	const extent = Math.max(1e-3, ...[0, 1, 2].map((k) => { let lo = Infinity, hi = -Infinity; for (let i = k; i < P.length; i += 3) (lo = Math.min(lo, P[i]!)), (hi = Math.max(hi, P[i]!)); return hi - lo; }).filter(Number.isFinite)), eps = extent * 2e-5 + 1e-4;
	const hit: RaycastHit = { node: null, triangleIndex: -1, distance: 0, point: [0, 0, 0], u: 0, v: 0 };
	const cast = (p: ArrayLike<number>, d: ArrayLike<number>, far: number): boolean => bvh.raycastLocalFirst(p[0]!, p[1]!, p[2]!, d[0]!, d[1]!, d[2]!, far, hit);
	return { P, N, owner, tri, eps, hit, cast };
}

const _f = new Float32Array(1), _i = new Uint32Array(_f.buffer);
/** @internal A 16-bit float's bits: rounded, never below 0, and at most 65504. */
export function half(v: number): number {
	_f[0] = Math.min(65504, Math.max(0, v));
	const x = _i[0]!, e = (x >>> 23) - 112, m = x & 0x7fffff;
	return e > 0 ? (e << 10) + ((m + 0x1000) >> 13) : e < -10 ? 0 : ((m | 0x800000) + (1 << (13 - e))) >> (14 - e);
}
