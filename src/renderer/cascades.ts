// Cascaded shadow maps: a directional light's shadow maps follow the camera, each covering more of the view than the
// last. Each holds the whole view up to its distance (a sphere around it, so turning the camera never resizes it, moved
// in whole texels, so shadow edges don't crawl), so the shader takes the first map a point is in and needs no camera
// depth: a second XR eye and any pass sample them the same way. Where a map ends it fades into the next.
// useCascadedShadows() (./use-cascades.ts) loads this on demand, so nothing here may import code that apps also carry
// up front: the math it needs is handed in.
import type { DirectionalLightAttachment } from '../core/index.ts';
import type { createMat4, lookAtMat4, multiplyMat4, orthoZeroToOne } from '../math/index.ts';
import type { RenderEffect, ShadowCascade } from '../shading/index.ts';

/** `shadowFactor` over a light's cascades (`-lc.w` tiles from `lc.z`), or its other lights' one lookup. */
const helper = (w: boolean): string => {
	const v = w ? 'let' : 'vec4', f = w ? 'let' : 'float', u = w ? 'u' : '', int = w ? 'u32' : 'int';
	return `${w ? 'fn shadowFactor(li: u32, p: vec3f, N: vec3f) -> f32' : 'float shadowFactor(int li, vec3 p, vec3 N)'} {
  ${v} lc = lightTexel(li * 4${u} + 3${u});
  if (lc.w >= 0.0) { return tileShadow(0${u}, li, p, N); }
  ${w ? 'var' : 'float'} lit = 1.0;
  ${w ? 'var' : 'float'} rest = 1.0;
  for (${w ? 'var' : 'int'} k = 0${u}; k < ${int}(-lc.w) && rest > 0.0; k++) {
    ${w ? 'let' : 'int'} t = ${int}(lc.z) + k;
    ${v} a = tileTexel(t, 0${u});
    ${v} b = tileTexel(t, 1${u});
    ${v} d = tileTexel(t, 2${u});
    ${v} c = a * p.x + b * p.y + d * p.z + tileTexel(t, 3${u});
    // How far from the middle p is, in half widths: sideways, and away from the light (the map's far end is at 1).
    ${f} e = max(max(abs(c.x), abs(c.y)), 1.0 + (1.0 - c.z) * length(vec3${w ? 'f' : ''}(a.x, b.x, d.x)) / tileTexel(t, 5${u}).z);
    ${f} part = rest * clamp(10.0 - 10.0 * e, 0.0, 1.0);
    if (part > 0.0) { lit -= part * (1.0 - tileShadow(k, li, p, N)); }
    rest -= part;
  }
  return lit;
}
`;
};

/** Each light's cascades as last fitted, which a second view of the same frame draws with. */
const fitted = new WeakMap<DirectionalLightAttachment, readonly ShadowCascade[]>();
/** The math functions it needs. */
export interface CascadeMath {
	readonly createMat4: typeof createMat4;
	readonly lookAtMat4: typeof lookAtMat4;
	readonly multiplyMat4: typeof multiplyMat4;
	readonly orthoZeroToOne: typeof orthoZeroToOne;
}

export function createCascades({ createMat4, lookAtMat4, multiplyMat4, orthoZeroToOne }: CascadeMath): RenderEffect {
	const view = createMat4(), proj = createMat4();
	return {
		post(src, wgsl) {
			const [from, to, tile] = wgsl ? ['fn shadowFactor(', 'fn tileShadow(k: u32, ', 'u32(lc.z)'] : ['float shadowFactor(', 'float tileShadow(int k, ', 'int(lc.z)'];
			if (!src.includes(from!)) return src;
			const body = src.replace(from!, to!).replace(tile!, `${tile} + k`);
			if (wgsl) return `${body}\n${helper(true)}`;
			const main = body.lastIndexOf('void main()');
			return `${body.slice(0, main)}${helper(false)}${body.slice(main)}`;
		},
		draw: (_mat, caster) => (caster ? null : ['s', {}]),
		frame() {},
		cascades(light, dir, up, tiles, camWorld, P, cam, again, bias, write) {
			let fit = again ? fitted.get(light) : undefined;
			const { distance, far: toLight, bias: own = bias, normalBias = 1 } = light.shadow!;
			const ortho = !!cam.ortho;
			const reach = Math.min(distance ?? (ortho ? Infinity : 100), cam.far);
			const near = Math.min(Math.max(cam.near / reach, 1e-4), 1);
			// Half the view's diagonal: at depth 1, or anywhere under an orthographic camera.
			const o = ortho ? 12 : 8;
			const k = Math.hypot((1 + Math.abs(P[o]!)) / P[0]!, (1 + Math.abs(P[o + 1]!)) / P[5]!);
			const inv = 1 / (Math.hypot(camWorld[8]!, camWorld[9]!, camWorld[10]!) || 1);
			lookAtMat4(view, [0, 0, 0], dir, up);
			fit ||= tiles.map(([, , size], i): ShadowCascade => {
				// Distances between evenly spaced and evenly scaled ones.
				const u = (i + 1) / tiles.length;
				const d = reach * (0.2 * u + 0.8 * near ** (1 - u));
				// The smallest sphere around the view up to there, with room for moving in whole texels.
				const c = ortho ? (cam.near + d) / 2 : Math.min(d, (d * (1 + k * k)) / 2);
				const r = Math.hypot(d - c, ortho ? k : k * d) * 1.05;
				const at = [0, 1, 2].map((a) => camWorld[12 + a]! - camWorld[8 + a]! * inv * c);
				const [x, y, z] = [0, 1, 2].map((a) => {
					const v = view[a]! * at[0]! + view[4 + a]! * at[1]! + view[8 + a]! * at[2]!, texel = (2 * r) / size;
					return a < 2 ? Math.round(v / texel) * texel : -v;
				}) as [number, number, number];
				const back = r + (toLight ?? Math.max(60, reach));
				orthoZeroToOne(proj, x - r, x + r, y - r, y + r, z - back, z + r);
				const vp = multiplyMat4(createMat4(), proj, view);
				// Biases as wide as the map's texels.
				return [i, vp, (own * 2 * r) / (back + r), (normalBias * 2 * r) / size, back + r];
			});
			fitted.set(light, fit);
			for (const c of fit) write(...c);
		},
	};
}
