// Rect area light shadows: what useRectAreaLightShadows() (./use-rect-lights.ts) loads on demand, so nothing here may
// import code that apps also carry up front.
import type { LightShadowOptions } from '../core/index.ts';
import type { FrameLights, RenderEffect } from './index.ts';

/**
 * Rect area light shadows, from 5 faces of a cube around the light's center that together see all of its front: the
 * front face (a 90° view, its first tile) and the front halves of the 4 side faces (strips of its second tile, in
 * the order +X, −X, +Y, −Y). Points are in the light's frame: `(along X, along Y, forward)`. Light slots hold
 * `[center, reach]`, `[half width, half height x]`, `[color, half height y]`, `[half height z, shadow near, first
 * tile (or -1), range]`; `reach` is how far from the center the light goes with its range, or 0.
 *
 * Soft shadows follow rays from the receiver to 25 points of the rectangle, each weighted by the light it brings
 * (cos × cos / d²). Two sets of the faces tell where things begin and end as seen from the light's center: one of
 * the nearest surfaces, one of the nearest back faces (in the tile after: the front face above the 4 strips). A first pass over the rectangle, seen through
 * things at four depths, finds between which depths they stand; each ray then takes up to 4 steps between those, and
 * a step across a thing blocks it. A ray whose every step is behind something as the center sees it may still pass it
 * by, on the far side of a wall: following it on toward the light, it does so if it comes out beside the thing, still
 * well away from its back, and not through it. What the receiving surface's own plane reaches doesn't count, so slopes don't
 * shadow themselves.
 *
 * `rectFace(q)`: where `q` falls on its face of the map (-1 to 1), its depth along that face's axis, and the side strip
 * (-1: the front). `rectUv` places that in the atlas, `b` 0 for the near maps and 1 for the back faces; `raT` are the tiles.
 * `rectSpan(q)`: where the ray from the light's center along `q` goes through what stands before the receiver, as
 * shares of the way from the receiver to the light's plane: the back of the thing and its near side, then the near
 * side (0: nothing there) and the back as multiples of `q`. `pl` is the receiving plane's; a back at or past it is another thing's, so the
 * near side then stands alone, as a sheet. `j` is interleaved gradient noise on the pixel, which the eye averages away.
 */
function shader(wgsl: boolean, vsm: boolean): string {
	const W = (s: string, g: string) => (wgsl ? s : g);
	const v2 = W('vec2f', 'vec2'), v3 = W('vec3f', 'vec3'), v4 = W('vec4f', 'vec4'), fl = W('f32', 'float');
	const light = (k: number) => W(`lightTexel(li * 4u + ${k}u)`, `lightTexel(li * 4 + ${k})`);
	const rects = (k: string) => W(`tileTexel(${k}, 4u)`, `tileTexel(${k}, 4)`);
	const decl = (t: string, n: string) => W(`let ${n}`, `${t} ${n}`);
	const mut = (n: string) => W(`var ${n} = 0.0`, `float ${n} = 0.0`);
	const sel = (a: string, b: string, c: string) => W(`select(${a}, ${b}, ${c})`, `(${c} ? ${b} : ${a})`);
	const loop = (i: string, n: number | string) => W(`for (var ${i} = 0; ${i} < ${n}; ${i}++) {`, `for (int ${i} = 0; ${i} < ${n}; ${i}++) {`);
	const load = (uv: string) => W(`textureLoad(shadowMap, vec2i(${uv} / frame.shadowParams.xy), 0)`, `(texelFetch(u_shadowDepth, ivec2(${uv} / u_shadowParams.xy), 0).r * 2.0 - 1.0)`);
	/** What the near (0) or back (1) map holds at `c`, as a multiple of the point looked up; `g`: near, far, bias. */
	const depth = (b: number, bias: string) => `g.x * g.y / (g.y - min(${load(`rectUv(c, ${b})`)} + ${bias}, 1.0) * (g.y - g.x)) / max(c.z, 1e-6)`;
	// The receiver in the light's frame, offset along its normal, and the frame itself.
	const frameOf = `  ${decl('vec4', 's')} = ${light(3)};
  if (s.z < 0.0) { return 1.0; }
  ${decl('int', 'ti')} = ${W('u32', 'int')}(s.z);
  ${decl('vec4', 'tm')} = ${W('tileTexel(ti + 1u, 5u)', 'tileTexel(ti + 1, 5)')};
  ${decl('vec4', 'a')} = ${light(1)};
  ${decl('vec3', 'hh')} = ${v3}(a.w, ${light(2)}.w, s.x);
  ${decl('vec3', 'X')} = normalize(a.xyz);
  ${decl('vec3', 'Y')} = normalize(hh);
  ${decl('vec3', 'F')} = cross(Y, X);
  ${decl('vec3', 'o')} = p - ${light(0)}.xyz;
  ${decl('vec3', 'd')} = o + Ng * (tm.y * length(o));
  ${decl('vec3', 'R')} = ${v3}(dot(d, X), dot(d, Y), dot(d, F));
  if (R.z <= 0.0) { return 1.0; }
  ${decl('float', 'n')} = s.y;
  ${decl('float', 'f')} = 1.0 / tm.z;
  raT[0] = ${rects('ti')};
  raT[1] = ${rects(`ti + ${W('1u', '1')}`)};
`;
	const face = `
${W('var<private> raT: array<vec4f, 3>;', 'vec4 raT[3];')}
${W('fn rectFace(q: vec3f) -> vec4f {', 'vec4 rectFace(vec3 q) {')}
  ${decl('vec3', 'p')} = abs(q);
  ${decl('float', 'd')} = max(p.x, p.y);
  if (q.z >= d) { return ${v4}(q.xy / max(q.z, 1e-6), q.z, -1.0); }
  if (p.x >= p.y) { return ${v4}(${sel('-q.y', 'q.y', 'q.x > 0.0')} / d, 2.0 * q.z / d - 1.0, d, ${sel('1.0', '0.0', 'q.x > 0.0')}); }
  return ${v4}(${sel('q.x', '-q.x', 'q.y > 0.0')} / d, 2.0 * q.z / d - 1.0, d, ${sel('3.0', '2.0', 'q.y > 0.0')});
}
${W('fn rectUv(c: vec4f, b: i32) -> vec2f {', 'vec2 rectUv(vec4 c, int b) {')}
  ${W('var r = raT[b * 2]', 'vec4 r = raT[b * 2]')};
  ${decl('float', 'h')} = 1.0 - 0.5 * ${fl}(b);
  if (c.w >= 0.0) {
    r = raT[1 + b];
    r = ${v4}(r.x, r.y + r.w * (1.0 - h + 0.25 * h * c.w), r.z, r.w * h * 0.25);
  } else { r.w = r.w * h; }
  ${decl('vec2', 'texel')} = ${W('frame.shadowParams.xy', 'u_shadowParams.xy')};
  return clamp(r.xy + (c.xy * ${W('vec2f(0.5, -0.5)', 'vec2(0.5)')} + 0.5) * r.zw, r.xy + texel * 0.5, r.xy + r.zw - texel * 0.5);
}`;
	if (vsm)
		return `${face}
${W('fn rectShadow(li: u32, p: vec3f, Ng: vec3f) -> f32 {', 'float rectShadow(int li, vec3 p, vec3 Ng) {')}
${frameOf}  ${decl('vec4', 'c')} = rectFace(R);
  ${decl('vec2', 'm')} = moments(rectUv(c, 0));
  ${decl('float', 'e')} = c.z * tm.z - m.x;
  ${decl('float', 'v')} = momentVariance(m, tm.z);
  ${decl('float', 'bl')} = ${W('frame.shadowParams.w', 'u_shadowParams.w')};
  return mix(1.0 - tm.w, 1.0, ${sel('clamp((v / (v + e * e) - bl) / (1.0 - bl), 0.0, 1.0)', '1.0', 'e <= 0.0')});
}
`;
	const span = `
${W('fn rectSpan(q: vec3f, N: vec3f, pd: f32, R: vec3f, g: vec3f) -> vec4f {', 'vec4 rectSpan(vec3 q, vec3 N, float pd, vec3 R, vec3 g) {')}
  ${decl('float', 'e')} = dot(N, q);
  ${decl('float', 'r')} = length(R) / max(length(q), 1e-6);
  ${decl('float', 'pl')} = clamp(${sel('r', 'pd / e', 'pd * e > 1e-9')}, r * 0.5, r * 2.0);
  ${decl('vec4', 'c')} = rectFace(q);
  ${decl('float', 'k')} = ${depth(0, 'g.z')};
  if (q.z < 0.0 || k >= pl * 0.995) { return ${v4}(0.0); }
  ${W('var kb', 'float kb')} = ${depth(1, '0.0')};
  kb = ${sel('max(kb, k)', 'k', 'kb > pl * 1.01')};
  return ${v4}(max(1.0 - q.z * kb / R.z, 0.0), 1.0 - q.z * k / R.z, k, kb);
}`;
	return `${face}
${W('fn rectTap(i: i32, j: vec2f, size: vec2f) -> vec3f {', 'vec3 rectTap(int i, vec2 j, vec2 size) {')}
  return ${v3}(((${v2}(${fl}(i % 5), ${fl}(i / 5)) + j) * 0.4 - 1.0) * size, 0.0);
}
${span}
${W('fn rectShadow(li: u32, p: vec3f, Ng: vec3f, px: vec2f) -> f32 {', 'float rectShadow(int li, vec3 p, vec3 Ng, vec2 px) {')}
${frameOf}  raT[2] = ${rects(`ti + ${W('2u', '2')}`)};
  ${decl('vec3', 'N')} = ${v3}(dot(Ng, X), dot(Ng, Y), dot(Ng, F));
  ${decl('float', 'pd')} = dot(N, R);
  ${decl('vec2', 'size')} = ${v2}(length(a.xyz), length(hh));
  ${decl('vec3', 'g')} = ${v3}(n, f, tm.x);
  ${decl('vec2', 'j')} = fract(52.9829189 * fract(${v2}(dot(px, ${v2}(0.06711056, 0.00583715)), dot(px.yx + 23.0, ${v2}(0.06711056, 0.00583715)))));
  ${W('var t0 = 2.0', 'float t0 = 2.0')};
  ${mut('t1')};
  ${loop('i', 25)}
    ${decl('vec3', 'q')} = R + (rectTap(i, j, size) - R) * 0.8 * pow(0.4, ${fl}(i & 3));
    ${decl('vec4', 'c')} = rectSpan(q, N, pd, R, g);
    ${decl('vec3', 'bp')} = q * c.z;
    ${decl('vec3', 'h')} = R + (bp - R) * (R.z / max(R.z - bp.z, 1e-6));
    if (c.z > 0.0 && bp.z < R.z && all(${W('abs(h.xy) <= size', 'lessThanEqual(abs(h.xy), size)')})) {
      t0 = min(t0, c.x);
      t1 = max(t1, c.y);
    }
  }
  if (t0 > 1.0) { return 1.0; }
  ${decl('int', 'n4')} = ${W('i32', 'int')}(clamp(ceil((t1 - t0) * 12.0), 1.0, 4.0));
  ${decl('float', 'st')} = (t1 - t0) / ${fl}(n4);
  ${mut('lit')};
  ${mut('sum')};
  ${loop('i', 25)}
    ${decl('vec3', 'r')} = rectTap(i, j, size) - R;
    ${decl('float', 'w')} = max(dot(N, r), 0.0) * R.z / max(dot(r, r) * dot(r, r), 1e-12);
    sum = sum + w;
    ${W('var hit = false', 'bool hit = false')};
    ${W('var past = true', 'bool past = true')};
    ${mut('gap')};
    ${loop('k', 'n4')}
      ${decl('float', 't')} = t0 + st * ${fl}(k);
      ${decl('vec4', 'c')} = rectSpan(R + r * (t + st * 0.5), N, pd, R, g);
      if (c.z > 0.0 && c.w < 1.0) { gap = 1.0 - c.w; } else { past = false; }
      hit = hit || (c.z > 0.0 && (k == n4 - 1 || c.x <= t + st) && (k == 0 || c.y >= t));
      if (hit && !past) { break; }
    }
    if (hit && past) {
      ${W('var u0', 'float u0')} = t1 - st * 0.5;
      ${W('var u1', 'float u1')} = 1.0;
      ${W('var e', 'float e')} = gap;
      ${loop('k', 5)}
        ${decl('float', 't')} = (u0 + u1) * 0.5;
        ${decl('vec4', 'c')} = rectSpan(R + r * t, N, pd, R, g);
        if (c.z <= 0.0 || c.z > 1.0) { u1 = t; } else { u0 = t; e = 1.0 - c.w; }
        if (e <= 0.0) { break; }
      }
      hit = e <= gap * 0.3;
    }
    lit = lit + ${sel('w', '0.0', 'hit')};
  }
  return mix(1.0 - tm.w, 1.0, lit / max(sum, 1e-20));
}
`;
}

/**
 * One face's view-projection, from the light's center `p`: clip x and y are `rx` and `ry` dotted with the offset,
 * w its depth along `D`, and depth 0..1 from `n` to `f` (not reversed).
 */
function faceView(out: Float32Array, p: readonly number[], rx: readonly number[], ry: readonly number[], D: readonly number[], n: number, f: number): void {
	const A = f / (n - f), B = (f * n) / (n - f);
	const dot = (v: readonly number[]) => v[0]! * p[0]! + v[1]! * p[1]! + v[2]! * p[2]!;
	for (let c = 0; c < 3; c++) out.set([rx[c]!, ry[c]!, -A * D[c]!, D[c]!], c * 4);
	out.set([-dot(rx), -dot(ry), A * dot(D) + B, -dot(D)], 12);
}

/**
 * Draws a tile from each perspective view-projection of `views` in turn, into horizontal strips that take the given
 * share of its height, from the top (WebGPU) or bottom (WebGL). `texelTan` is the largest view angle's tangent a texel
 * spans, times the tile's size / 2. `back`: only back faces. Returns the tile, or -1 when none are left.
 */
function shadowTile(lights: FrameLights, views: ReadonlyArray<readonly [Float32Array, number]>, texelTan: number, far: number, opts: LightShadowOptions | undefined, back?: boolean): number {
	const tile = lights.nextTile();
	if (tile < 0) return tile;
	const label = 'RectShadowPass';
	lights.writeTile(tile, label, opts?.bias ?? 0.0001, ((opts?.normalBias ?? 1) * 2 * texelTan) / lights.tileSize(tile), 1 / far, opts, views[0]![0]);
	let [x, y, s] = lights.tilePasses.pop()!.viewport;
	for (const [vp, share] of views) {
		lights.tilePasses.push({ tile, label, viewport: [x, y, s, s * share], vp, both: !back });
		y += s * share;
	}
	return tile;
}

/** Per rect light slot: its front face's view-projection, then its 4 side strips'. */
const views: Float32Array[][] = [];

export const rectShadows: NonNullable<RenderEffect['rectShadows']> = {
	shader,
	tiles(lights, i, p, x, y, f, near, far, opts) {
		const v = (views[i] ??= Array.from({ length: 5 }, () => new Float32Array(16)));
		const nx = x.map((c) => -c), ny = y.map((c) => -c);
		faceView(v[0]!, p, x, y, f, near, far);
		// The side faces look out along ±X and ±Y with the light's forward direction up, and keep its front half.
		[[x, y], [nx, ny], [y, nx], [ny, x]].forEach(([D, rx], k) => faceView(v[k + 1]!, p, rx!, D!.map((c, a) => 2 * f[a]! - c), D!, near, far));
		const tile = shadowTile(lights, [[v[0]!, 1]], 1, far, opts);
		if (tile >= 0) {
			shadowTile(lights, v.slice(1).map((s) => [s, 1 / 4]), 2, far, opts);
			// All 5 again, of the back faces alone, which VSM doesn't use.
			if (lights.rectTiles > 2) shadowTile(lights, v.map((s, k) => [s, k ? 1 / 8 : 1 / 2]), 1, far, opts, true);
		}
		return tile;
	},
};
