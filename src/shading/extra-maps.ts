// Shader code for bump, displacement, light and environment maps, object-space normal maps and light probes.
// The shader compiler in ./index.ts loads this module on demand, with a dynamic import(), the first time a material
// uses one of those maps, so bundlers split it into its own chunk and apps that never use them never fetch it.
// It doesn't import ./index.ts at run time: ./index.ts hands it the helpers they share (see `ExtraMapHelpers`).
import type { MaterialGraph, MaterialTextureSlot, ResolvedTextures } from './index.ts';
import type { SceneNode } from '../core/index.ts';
import type { AABB } from '../math/index.ts';
import { envHelpersGLSL, envHelpersWGSL } from './env-sampling.ts';

/** A draw that the probe table lists probes for: its world bounds, and which kinds of probe its shader blends. */
export interface ProbeDraw {
	readonly bounds: AABB;
	readonly light: boolean;
	readonly reflect: boolean;
}

/** The shader-compiler helpers this module shares with ./index.ts, passed in so the chunk has no static imports. */
export interface ExtraMapHelpers {
	slotUV(tex: ResolvedTextures, slot: MaterialTextureSlot, target: 'wgsl' | 'glsl'): string;
	sampleSlot(tex: ResolvedTextures, slot: MaterialTextureSlot, target: 'wgsl' | 'glsl'): string;
	sampleSlotAt(tex: ResolvedTextures, slot: MaterialTextureSlot, uvExpr: string, target: 'wgsl' | 'glsl'): string;
	/** GLSL `uvXform()`. */
	readonly uvXformGLSL: string;
}

/** Shader code for bump, displacement, light and environment maps, made by `createExtraMaps()`. */
export interface ExtraMapCode {
	/** Vertex declarations (GLSL) and displaced local position, or undefined without a displacement map. */
	disp(tex: ResolvedTextures, wgsl: boolean, uvCount: number): [string, string] | undefined;
	/** Fragment lines that perturb `N` with a bump map ('' without one). */
	bump(tex: ResolvedTextures, wgsl: boolean): string;
	/** `perturbBump`, `sampleEnv` and `envBRDF`, as the material needs them. */
	helpers(tex: ResolvedTextures, wgsl: boolean, mr: boolean): string;
	/** The light-map term added to ambient light ('' without a light map). */
	light(tex: ResolvedTextures, wgsl: boolean): string;
	/** Metallic-roughness image-based lighting, defining `ibl`. */
	ibl(wgsl: boolean): string;
	/**
	 * Object-space normal maps: the normal matrix's columns (instancing included) passed to the fragment stage, as
	 * `[outputs, vertex lines, the line setting N]`. GLSL fragment inputs are the outputs with `out` read as `in`.
	 */
	osn(tex: ResolvedTextures, wgsl: boolean): [string, string, string];
	/** The `envCombine` line that blends the environment into `hdr`, looked up around normal `n`, weighted by `k`. */
	combine(graph: MaterialGraph, wgsl: boolean, n: string, k: string): string;
	/** `sampleEnv` and `envDiffuse` (and `envBRDF` with `withBRDF`) for the texture in slot `t`; sky and cube backgrounds use them too. */
	envWGSL(t: MaterialTextureSlot, withBRDF: boolean, cube: boolean): string;
	envGLSL(t: MaterialTextureSlot, withBRDF: boolean, cube: boolean): string;
	/**
	 * Light probes: `[declarations, the term added to ambient light]`, from `FRAME_LAYOUT.probe` and, with `local`, the
	 * object's local probes (the table `probeTable()` makes), blended per pixel by distance in `probeLight()`.
	 */
	probe(wgsl: boolean, local?: boolean): [string, string];
	/**
	 * Adds the light probes of `nodes` into `out` as shader factors: term j, channel c at `offset + j * stride + c`
	 * (`FRAME_LAYOUT.probe` takes stride 4; a local probe in the table, stride 3).
	 */
	sumProbes(nodes: readonly SceneNode[], out: Float32Array, offset: number, stride: number): void;
	/**
	 * Reflection probes: `[helpers, declarations]` that wrap the environment lookup, or undefined when the model's
	 * `body` never looks the environment up. With them, `sampleEnv(dir, rough)` blends, per pixel, the draw's
	 * reflection probes (box-projected) into `sampleEnvBase`, the environment map's lookup that the helpers'
	 * `sampleEnv` is renamed to. `table`: also declare the probe table (unless the light probes did).
	 */
	reflect(helpers: string, body: string, wgsl: boolean, table: boolean): [string, string] | undefined;
	/**
	 * A model's `body` writing linear HDR radiance (alpha 1 unless `blend`), not display color: reflection-probe
	 * captures. `encode`: as √(radiance ÷ 4), for 8-bit targets.
	 */
	hdr(body: string, blend: boolean, encode: boolean): string;
	/**
	 * The probe table the shaders read (`probeTex` / `u_probeTex`): rgba32float texels, `PROBE_TABLE_WIDTH` to a row.
	 * First each local light probe of `nodes` in 8 texels, its position and radius, then its 27 factors; then each
	 * reflection probe's 6-texel record (as `reflections` gives it: center and atlas layer; half size and blend
	 * distance; intensity, face size, level count and 8-bit encoding; then the box's unit axes, with the capture's
	 * texel offset within its layer in the first two); then, for each draw, the lists of the light probes and the
	 * reflection probes that reach its bounds, one texel each (x: the probe's first texel). Returns the table and, per
	 * draw, its `ObjectUniforms.probe`: `[first light-probe list texel, count, first reflection list texel, count]`.
	 * Every probe that reaches a draw is blended, with no limit. Light probes weigh 1 within half their radius, fading
	 * to 0 at the radius; reflection probes 1 inside their (turned) box, fading to 0 at the blend distance past it. Weights above
	 * 1 in sum are normalized, and the rest of 1 is left to the scene-wide probes or the environment map.
	 */
	probeTable(nodes: readonly SceneNode[], reflections: readonly Float32Array[], draws: readonly ProbeDraw[]): [Float32Array, Float32Array[]];
}

/** Texels to a row of the probe table (`ExtraMapCode.probeTable`). */
export const PROBE_TABLE_WIDTH = 1024;
/**
 * Per SH term, the factor that turns a Three.js `SphericalHarmonics3` radiance coefficient into the shader's factor of
 * its polynomial: the basis constant times the cosine-lobe convolution (π, 2π/3, π/4 by band), ÷ π.
 */
const PROBE_K = [0.282095, 0.325735, 0.325735, 0.325735, 0.273137, 0.273137, 0.078848, 0.273137, 0.136569];

/** Builds the extra-map shader code on top of the shader compiler's helpers. */
export function createExtraMaps(h: ExtraMapHelpers): ExtraMapCode {
	const { slotUV, sampleSlot, sampleSlotAt, uvXformGLSL: UV_XFORM_GLSL } = h;
	return {
		envWGSL: envHelpersWGSL,
		envGLSL: envHelpersGLSL,
		disp(tex, wgsl, uvCount) {
			const d = tex.bySlot.get('displacement');
			if (!d) return undefined;
			const t = d.source.slot;
			const k = (n: string) => (wgsl ? 'mat.' : '') + `u_displacement${n}`;
			const h = wgsl
				? `textureSampleLevel(${t}Tex, ${t}Sampler, ${slotUV(tex, 'displacement', 'wgsl')}, 0.0)`
				: `textureLod(u_${t}Tex, ${slotUV(tex, 'displacement', 'glsl').replace('v_', 'a_')}, 0.0)`;
			const decl = wgsl
				? ''
				: `\nuniform sampler${d.cube ? 'Cube' : '2D'} u_${t}Tex;\nuniform float u_displacementScale;\nuniform float u_displacementBias;${d.uvTransform !== undefined ? `\nuniform vec4 u_uvTransforms[${uvCount * 2}];\n${UV_XFORM_GLSL}` : ''}`;
			return [decl, `${wgsl ? 'in.pos + normalize(in.normal)' : 'a_pos + normalize(a_normal)'} * (${h}.r * ${k('Scale')} + ${k('Bias')})`];
		},
		bump(tex, wgsl) {
			if (!tex.bySlot.has('bump')) return '';
			const t = wgsl ? 'wgsl' : 'glsl';
			const [v2, f, d, m, p] = wgsl ? ['let', 'let', 'dpdx', 'mat.', 'in.'] : ['vec2', 'float', 'dFdx', '', 'v_'];
			// Along a cube texture's direction, heights are read at the direction of the next pixel.
			const uv = !wgsl && tex.bySlot.get('bump')!.cube ? 'vec3' : v2;
			const at = (uv: string) => `${sampleSlotAt(tex, 'bump', uv, t)}.r`;
			return `${uv} bumpUV = ${slotUV(tex, 'bump', t)};\n  ${uv} bDx = ${d}(bumpUV);\n  ${uv} bDy = ${d.replace('x', 'y')}(bumpUV);\n  ${f} bH0 = ${at('bumpUV')};\n  ${v2} bD = (${wgsl ? 'vec2f' : 'vec2'}(${at('bumpUV + bDx')}, ${at('bumpUV + bDy')}) - ${wgsl ? 'vec2f' : 'vec2'}(bH0)) * ${m}u_bumpScale * fd;\n  N = perturbBump(N, ${p}worldPos, bD);`;
		},
		helpers(tex, wgsl, mr) {
			const env = tex.bySlot.get('envMap');
			return [
				tex.bySlot.has('bump') ? (wgsl ? PERTURB_BUMP_WGSL : PERTURB_BUMP_GLSL) : '',
				env ? (wgsl ? envHelpersWGSL : envHelpersGLSL)(env.source.slot, mr, env.cube) : '',
			].join('\n');
		},
		light(tex, wgsl) {
			return tex.bySlot.has('lightMap')
				? ` + ${sampleSlot(tex, 'lightMap', wgsl ? 'wgsl' : 'glsl')}.rgb * ${wgsl ? 'mat.' : ''}u_lightMapIntensity`
				: '';
		},
		osn(tex, wgsl) {
			const k = [0, 1, 2];
			return [
				k.map((j) => (wgsl ? `\n  @location(${6 + j}) on${j}: vec3f,` : `\nout vec3 v_on${j};`)).join(''),
				`\n  ${wgsl ? 'let nm = obj.' : 'mat4 nm = u_'}normalMatrix * instMat;${k.map((j) => `\n  ${wgsl ? 'out.' : 'v_'}on${j} = nm[${j}].xyz / max(dot(instMat[${j}].xyz, instMat[${j}].xyz), 1e-12);`).join('')}`,
				`${wgsl ? 'let' : 'vec3'} onm = ${sampleSlot(tex, 'normal', wgsl ? 'wgsl' : 'glsl')}.xyz * 2.0 - ${wgsl ? 'vec3f' : 'vec3'}(1.0);\n  N = normalize(${k.map((j) => `${wgsl ? 'in.' : 'v_'}on${j} * onm.${'xyz'[j]}`).join(' + ')}) * fd;`,
			];
		},
		combine(graph, wgsl, n, k) {
			const p = wgsl ? 'mat.' : '';
			const i = wgsl ? 'normalize(in.worldPos - frame.cameraPos)' : 'normalize(v_worldPos - u_cameraPos)';
			const c = `sampleEnv(${graph.envRefraction ? `refract(${i}, ${n}, ${p}u_refractionRatio)` : `reflect(${i}, ${n})`}, 0.0)`;
			const w = `${k} * ${p}u_reflectivity`;
			return graph.envCombine === 'add' ? `hdr = hdr + ${c} * ${w};` : `hdr = mix(hdr, ${graph.envCombine === 'mix' ? '' : 'hdr * '}${c}, ${w});`;
		},
		probe(wgsl, local) {
			const terms = ['', 'N.y', 'N.z', 'N.x', 'N.x * N.y', 'N.y * N.z', '(3.0 * N.z * N.z - 1.0)', 'N.x * N.z', '(N.x * N.x - N.y * N.y)'];
			const sum = (c: (j: number) => string) => terms.map((t, j) => (j ? `${c(j)} * ${t}` : c(j))).join(' + ');
			const [v3, P] = wgsl ? ['vec3f', 'in.worldPos'] : ['vec3', 'v_worldPos'];
			const scene = sum((j) => (wgsl ? `frame.probe[${j}].xyz` : `u_probe[${j}].xyz`));
			if (!local) return [wgsl ? '' : '\nuniform vec4 u_probe[9];', ` + max(${scene}, ${v3}(0.0))`];
			// The draw's probes are a list in the probe table (ObjectUniforms.probe: first texel, count); each probe is 8
			// texels there: [position, radius], then its 27 factors packed.
			const [v, I, d] = wgsl ? ['obj.probe', 'i32', 'let'] : ['u_objProbe', 'int', 'vec4'];
			const at = (k: number) => `q${1 + (k >> 2)}.${'xyzw'[k & 3]}`;
			const near = sum((j) => `${v3}(${at(3 * j)}, ${at(3 * j + 1)}, ${at(3 * j + 2)})`);
			const body = `  ${wgsl ? 'var total' : 'float total'} = 0.0;
  ${wgsl ? 'var near' : 'vec3 near'} = ${v3}(0.0);
  ${wgsl ? 'let' : 'int'} e = ${I}(${v}.x + ${v}.y);
  for (${wgsl ? 'var' : 'int'} i = ${I}(${v}.x); i < e; i = i + 1) {
    ${wgsl ? 'let' : 'int'} o = ${I}(probeAt(i).x);
    ${d} s = probeAt(o);
    ${wgsl ? 'let' : 'float'} t = clamp(2.0 * distance(P, s.xyz) / s.w - 1.0, 0.0, 1.0);
    if (t >= 1.0) { continue; }
    ${wgsl ? 'let' : 'float'} w = 1.0 - t * t * (3.0 - 2.0 * t);
${[1, 2, 3, 4, 5, 6, 7].map((k) => `    ${d} q${k} = probeAt(o + ${k});`).join('\n')}
    total = total + w;
    near = near + w * (${near});
  }
  return (${scene}) * (1.0 - min(total, 1.0)) + near / max(total, 1.0);`;
			const fn = wgsl
				? `${tableDecl(true)}\nfn probeLight(N: vec3f, P: vec3f) -> vec3f {\n${body}\n}`
				: `\nuniform vec4 u_probe[9];${tableDecl(false)}\nvec3 probeLight(vec3 N, vec3 P) {\n${body}\n}`;
			return [fn, ` + max(probeLight(N, ${P}), ${v3}(0.0))`];
		},
		hdr: (body, blend, encode) =>
			body.replace(/(vec4f?)\(srgbOut\(acesToneMap\(hdr\)\), ([\w.]+)\)/g, (_, v: string, a: string) => {
				const v3 = v === 'vec4f' ? 'vec3f' : 'vec3';
				return `${v}(${encode ? `sqrt(clamp(hdr * 0.25, ${v3}(0.0), ${v3}(1.0)))` : 'hdr'}, ${blend ? a : '1.0'})`;
			}),
		reflect: (helpers, body, wgsl, table) =>
			body.includes('sampleEnv(') ? [helpers.replaceAll('sampleEnv(', 'sampleEnvBase('), (table ? tableDecl(wgsl) : '') + (wgsl ? REFLECT_WGSL : REFLECT_GLSL)] : undefined,
		sumProbes(nodes, out, offset, stride) {
			for (const n of nodes) {
				const a = n.attachment;
				if (a?.kind !== 'light-probe') continue;
				for (let k = 0; k < 27; k++) {
					const j = (k / 3) | 0, o = offset + j * stride + (k % 3);
					out[o] = out[o]! + (a.sh[k] ?? 0) * a.intensity * PROBE_K[j]!;
				}
			}
		},
		probeTable(nodes, reflections, draws) {
			const live = nodes.filter((n) => n.attachment?.kind === 'light-probe');
			// Light probes whose sphere reaches a draw's bounds (its closest point within the radius), and reflection
			// probes whose box, grown by the blend distance, overlaps them.
			const lists = draws.map(({ bounds: b, light, reflect }) => [
				light
					? live.flatMap((n, i) => {
							const m = n.worldMatrix;
							let d2 = 0;
							for (let c = 0; c < 3; c++) d2 += Math.max(b.min[c]! - m[12 + c]!, 0, m[12 + c]! - b.max[c]!) ** 2;
							return d2 < (n.attachment as { radius: number }).radius ** 2 ? [i] : [];
						})
					: [],
				// A turned box's world half size on axis c: the reach of its three half axes along it.
				reflect
					? reflections.flatMap((r, i) =>
							[0, 1, 2].every((c) => Math.abs(r[c]! - (b.min[c]! + b.max[c]!) / 2) < [0, 1, 2].reduce((h, k) => h + Math.abs(r[12 + 4 * k + c]!) * r[4 + k]!, 0) + r[7]! + (b.max[c]! - b.min[c]!) / 2) ? [i] : [],
						)
					: [],
			]);
			const first = live.length * 8;
			let k = first + reflections.length * 6;
			const texels = lists.reduce((t, [l, r]) => t + l!.length + r!.length, k);
			const out = new Float32Array(Math.max(1, Math.ceil(texels / PROBE_TABLE_WIDTH)) * PROBE_TABLE_WIDTH * 4);
			live.forEach((n, i) => {
				const m = n.worldMatrix;
				out.set([m[12]!, m[13]!, m[14]!, (n.attachment as { radius: number }).radius], i * 32);
				this.sumProbes([n], out, i * 32 + 4, 3);
			});
			reflections.forEach((r, i) => out.set(r.subarray(0, 24), (first + i * 6) * 4));
			const ranges = lists.map(([l, r]) => {
				const range = new Float32Array([k, l!.length, k + l!.length, r!.length]);
				for (const i of l!) out[4 * k++] = i * 8;
				for (const i of r!) out[4 * k++] = first + i * 6;
				return range;
			});
			return [out, ranges];
		},
		ibl: (wgsl) =>
			wgsl
				? 'let envSpec = sampleEnv(reflect(-V, N), roughness) * envBRDF(F0, roughness, ndv);\n  let envDiff = envDiffuse(N) * albedo.rgb * (1.0 - metallic) * (vec3f(1.0) - F0);\n  let ibl = (envDiff * ao + envSpec * mix(1.0, ao, roughness)) * mat.u_envMapIntensity;'
				: 'vec3 envSpec = sampleEnv(reflect(-V, N), roughness) * envBRDF(F0, roughness, ndv);\n  vec3 envDiff = envDiffuse(N) * albedo.rgb * (1.0 - metallic) * (vec3(1.0) - F0);\n  vec3 ibl = (envDiff * ao + envSpec * mix(1.0, ao, roughness)) * u_envMapIntensity;',
	};
}

// Mikkelsen surface-gradient bump mapping from forward UV height differences (world-space slope via normalized dP/dx, dP/dy).
const PERTURB_BUMP_WGSL = `fn perturbBump(Ng: vec3f, p: vec3f, dH: vec2f) -> vec3f {
  let dpx = dpdx(p);
  let dpy = dpdy(p);
  let lx = dot(dpx, dpx);
  let ly = dot(dpy, dpy);
  if (lx < 1e-16 || ly < 1e-16) { return Ng; }
  let invLx = inverseSqrt(lx);
  let invLy = inverseSqrt(ly);
  let sx = dpx * invLx;
  let sy = dpy * invLy;
  let r1 = cross(sy, Ng);
  let r2 = cross(Ng, sx);
  let det = dot(sx, r1);
  if (abs(det) < 1e-10) { return Ng; }
  return normalize(abs(det) * Ng - sign(det) * (dH.x * invLx * r1 + dH.y * invLy * r2));
}`;

const PERTURB_BUMP_GLSL = `vec3 perturbBump(vec3 Ng, vec3 p, vec2 dH) {
  vec3 dpx = dFdx(p);
  vec3 dpy = dFdy(p);
  float lx = dot(dpx, dpx);
  float ly = dot(dpy, dpy);
  if (lx < 1e-16 || ly < 1e-16) return Ng;
  float invLx = inversesqrt(lx);
  float invLy = inversesqrt(ly);
  vec3 sx = dpx * invLx;
  vec3 sy = dpy * invLy;
  vec3 r1 = cross(sy, Ng);
  vec3 r2 = cross(Ng, sx);
  float det = dot(sx, r1);
  if (abs(det) < 1e-10) return Ng;
  return normalize(abs(det) * Ng - sign(det) * (dH.x * invLx * r1 + dH.y * invLy * r2));
}`;

const tableDecl = (wgsl: boolean): string =>
	wgsl
		? `\n@group(2) @binding(1) var probeTex: texture_2d<f32>;\nfn probeAt(k: i32) -> vec4f { return textureLoad(probeTex, vec2i(k % ${PROBE_TABLE_WIDTH}, k / ${PROBE_TABLE_WIDTH}), 0); }`
		: `\nuniform vec4 u_objProbe;\nuniform highp sampler2D u_probeTex;\nvec4 probeAt(int k) { return texelFetch(u_probeTex, ivec2(k % ${PROBE_TABLE_WIDTH}, k / ${PROBE_TABLE_WIDTH}), 0); }`;

// Reflection probes. Each probe's capture is a cell of a reflTex layer, at the record's texel offset: its roughness
// levels (face size s0, s0/2, ..., L levels), each 6 faces in 3 columns and 2 rows, each face with a one-texel border
// of its neighbors; level 0 on top, the others side by side under it. The face table matches faceDir() in the
// prefilter shader (and the GPU cube face order), so texel rows run the same way as in a cube face. Captures are
// world-aligned; the box turns with its node (the record's axes), so projection and weights work in box space.
const REFLECT_WGSL = `
@group(2) @binding(2) var reflTex: texture_2d_array<f32>;
@group(2) @binding(3) var reflSampler: sampler;
var<private> reflP: vec3f;
fn reflAt(d: vec3f, lv: f32, c: vec4f, o: vec2f, layer: i32) -> vec4f {
  let a = abs(d);
  var f = 5.0;
  var uv = vec2f(-d.x, -d.y) / a.z;
  if (a.x >= a.y && a.x >= a.z) {
    f = select(1.0, 0.0, d.x > 0.0);
    uv = vec2f(select(d.z, -d.z, d.x > 0.0), -d.y) / a.x;
  } else if (a.y >= a.z) {
    f = select(3.0, 2.0, d.y > 0.0);
    uv = vec2f(d.x, select(-d.z, d.z, d.y > 0.0)) / a.y;
  } else if (d.z > 0.0) {
    f = 4.0;
    uv = vec2f(d.x, -d.y) / a.z;
  }
  let s = c.y * exp2(-lv);
  let row = floor(f / 3.0);
  let at = select(vec2f(0.0), vec2f(3.0 * c.y * (1.0 - exp2(1.0 - lv)) + 6.0 * (lv - 1.0), 2.0 * (c.y + 2.0)), lv > 0.5);
  let px = o + at + vec2f(f - 3.0 * row, row) * (s + 2.0) + 1.0 + (uv * 0.5 + 0.5) * s;
  let t = textureSampleLevel(reflTex, reflSampler, px / vec2f(textureDimensions(reflTex)), layer, 0.0);
  return select(t, vec4f(4.0 * t.rgb * t.rgb, t.a), c.w > 0.5);
}
fn sampleEnv(dir: vec3f, rough: f32) -> vec3f {
  let base = sampleEnvBase(dir, rough);
  let dw = normalize(dir);
  var total = 0.0;
  var near = vec3f(0.0);
  let e = i32(obj.probe.z + obj.probe.w);
  for (var i = i32(obj.probe.z); i < e; i = i + 1) {
    let o = i32(probeAt(i).x);
    let a = probeAt(o);
    let b = probeAt(o + 1);
    let x = probeAt(o + 3);
    let y = probeAt(o + 4);
    let z = probeAt(o + 5);
    let q = reflP - a.xyz;
    let lp = vec3f(dot(q, x.xyz), dot(q, y.xyz), dot(q, z.xyz));
    let t = clamp(length(max(abs(lp) - b.xyz, vec3f(0.0))) / max(b.w, 1e-4), 0.0, 1.0);
    if (t >= 1.0) { continue; }
    let w = 1.0 - t * t * (3.0 - 2.0 * t);
    let c = probeAt(o + 2);
    let d = vec3f(dot(dw, x.xyz), dot(dw, y.xyz), dot(dw, z.xyz));
    // Per axis, the distance to the box face the ray leaves through; none along an axis it doesn't move on, or whose
    // face is already behind it (from the blend zone past the box), so it meets the box's other faces.
    let tx = (select(-b.xyz, b.xyz, d > vec3f(0.0)) - lp) / d;
    let tf = select(tx, vec3f(1e9), (abs(d) < vec3f(1e-6)) | (tx <= vec3f(0.0)));
    let lr = lp + d * min(min(tf.x, tf.y), tf.z);
    let r = x.xyz * lr.x + y.xyz * lr.y + z.xyz * lr.z;
    let lod = clamp(rough, 0.0, 1.0) * (c.z - 1.0);
    let l0 = floor(lod);
    let s = mix(reflAt(r, l0, c, vec2f(x.w, y.w), i32(a.w)), reflAt(r, min(l0 + 1.0, c.z - 1.0), c, vec2f(x.w, y.w), i32(a.w)), lod - l0);
    total = total + w;
    near = near + w * (s.rgb * c.x + (1.0 - s.a) * base);
  }
  return base * (1.0 - min(total, 1.0)) + near / max(total, 1.0);
}`;

const REFLECT_GLSL = `
uniform mediump sampler2DArray u_reflTex;
vec4 reflAt(vec3 d, float lv, vec4 c, vec2 o, float layer) {
  vec3 a = abs(d);
  float f = 5.0;
  vec2 uv = vec2(-d.x, -d.y) / a.z;
  if (a.x >= a.y && a.x >= a.z) {
    f = d.x > 0.0 ? 0.0 : 1.0;
    uv = vec2(d.x > 0.0 ? -d.z : d.z, -d.y) / a.x;
  } else if (a.y >= a.z) {
    f = d.y > 0.0 ? 2.0 : 3.0;
    uv = vec2(d.x, d.y > 0.0 ? d.z : -d.z) / a.y;
  } else if (d.z > 0.0) {
    f = 4.0;
    uv = vec2(d.x, -d.y) / a.z;
  }
  float s = c.y * exp2(-lv);
  float row = floor(f / 3.0);
  vec2 at = lv > 0.5 ? vec2(3.0 * c.y * (1.0 - exp2(1.0 - lv)) + 6.0 * (lv - 1.0), 2.0 * (c.y + 2.0)) : vec2(0.0);
  vec2 px = o + at + vec2(f - 3.0 * row, row) * (s + 2.0) + 1.0 + (uv * 0.5 + 0.5) * s;
  vec4 t = textureLod(u_reflTex, vec3(px / vec2(textureSize(u_reflTex, 0).xy), layer), 0.0);
  return c.w > 0.5 ? vec4(4.0 * t.rgb * t.rgb, t.a) : t;
}
vec3 sampleEnv(vec3 dir, float rough) {
  vec3 base = sampleEnvBase(dir, rough);
  vec3 dw = normalize(dir);
  float total = 0.0;
  vec3 near = vec3(0.0);
  int e = int(u_objProbe.z + u_objProbe.w);
  for (int i = int(u_objProbe.z); i < e; i = i + 1) {
    int o = int(probeAt(i).x);
    vec4 a = probeAt(o);
    vec4 b = probeAt(o + 1);
    vec4 x = probeAt(o + 3);
    vec4 y = probeAt(o + 4);
    vec4 z = probeAt(o + 5);
    vec3 q = v_worldPos - a.xyz;
    vec3 lp = vec3(dot(q, x.xyz), dot(q, y.xyz), dot(q, z.xyz));
    float t = clamp(length(max(abs(lp) - b.xyz, vec3(0.0))) / max(b.w, 1e-4), 0.0, 1.0);
    if (t >= 1.0) { continue; }
    float w = 1.0 - t * t * (3.0 - 2.0 * t);
    vec4 c = probeAt(o + 2);
    vec3 d = vec3(dot(dw, x.xyz), dot(dw, y.xyz), dot(dw, z.xyz));
    vec3 tx = (mix(-b.xyz, b.xyz, greaterThan(d, vec3(0.0))) - lp) / d;
    vec3 tf = mix(tx, vec3(1e9), bvec3(ivec3(lessThan(abs(d), vec3(1e-6))) | ivec3(lessThanEqual(tx, vec3(0.0)))));
    vec3 lr = lp + d * min(min(tf.x, tf.y), tf.z);
    vec3 r = x.xyz * lr.x + y.xyz * lr.y + z.xyz * lr.z;
    float lod = clamp(rough, 0.0, 1.0) * (c.z - 1.0);
    float l0 = floor(lod);
    vec4 s = mix(reflAt(r, l0, c, vec2(x.w, y.w), a.w), reflAt(r, min(l0 + 1.0, c.z - 1.0), c, vec2(x.w, y.w), a.w), lod - l0);
    total = total + w;
    near = near + w * (s.rgb * c.x + (1.0 - s.a) * base);
  }
  return base * (1.0 - min(total, 1.0)) + near / max(total, 1.0);
}`;
