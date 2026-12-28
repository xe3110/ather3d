// Rect area lights: what useRectAreaLights() (./use-rect-lights.ts) loads on demand, so nothing here may import code that
// apps also carry up front. Diffuse light is the polygon's exact cosine integral; the
// highlight is the GGX lobe as a linearly transformed cosine (LTC, Heitz et al. 2016), from a fitted table
// (./ltc-table.ts, made by scripts/fit-ltc.mjs) that comes with it.
import type { MaterialData, RectAreaLightAttachment } from '../core/index.ts';
import type { TextureDescriptor } from '../hal/index.ts';
import type { RenderEffect } from './index.ts';

/** The LTC table's size: roughness across, sqrt(1 − N·V) down. */
const LTC_N = 32;

/**
 * Per shading model: the diffuse color, and for the models with a highlight, the GGX roughness and the specular
 * color (with `fresnel`, F0 of a Schlick Fresnel; without it, a plain tint). WGSL and GLSL share the names, except
 * for Phong's material color.
 */
const MODELS: Readonly<Record<string, { diff: string; rough?: string; spec?: readonly [string, string]; fresnel?: boolean }>> = {
	pbr: { diff: 'albedo.rgb * (1.0 - metallic)', rough: 'roughness', spec: ['F0', 'F0'], fresnel: true },
	skin: { diff: 'albedo.rgb * (1.0 - metallic)', rough: 'roughness', spec: ['F0', 'F0'], fresnel: true },
	physical: { diff: 'albedo.rgb * (1.0 - metallic) * (1.0 - transWeight)', rough: 'roughness', spec: ['F0', 'F0'], fresnel: true },
	// Blinn-Phong's lobe as GGX of the same width (alpha² = 2 / (shininess + 2)).
	phong: { diff: 'albedo.rgb', rough: 'sqrt(clamp(2.0 / (shininess + 2.0), 0.0, 1.0))', spec: ['mat.u_specularColor * specMask', 'u_specularColor * specMask'] },
	lambert: { diff: 'albedo.rgb' },
	toon: { diff: 'albedo.rgb' },
};

// The polygon's cosine integral, after the inverse LTC matrix (identity for diffuse light): its edges' vector form
// factor, with Hill's clipped-sphere approximation for the part below the horizon. Lit from the -Z side only.
const HELPERS_WGSL = `
fn ltcEdge(v1: vec3f, v2: vec3f) -> vec3f {
  let x = dot(v1, v2);
  let y = abs(x);
  let v = (0.8543985 + (0.4965155 + 0.0145206 * y) * y) / (3.417594 + (4.1616724 + y) * y);
  return cross(v1, v2) * select(0.5 * inverseSqrt(max(1.0 - x * x, 1e-7)) - v, v, x > 0.0);
}
fn ltcEval(N: vec3f, V: vec3f, P: vec3f, mInv: mat3x3f, c0: vec3f, c1: vec3f, c2: vec3f, c3: vec3f) -> f32 {
  if (dot(cross(c1 - c0, c3 - c0), P - c0) < 0.0) { return 0.0; }
  var T1 = V - N * dot(V, N);
  if (dot(T1, T1) < 1e-8) { T1 = cross(N, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(N.x) < 0.9)); }
  T1 = normalize(T1);
  let m = mInv * transpose(mat3x3f(T1, -cross(N, T1), N));
  let p0 = normalize(m * (c0 - P));
  let p1 = normalize(m * (c1 - P));
  let p2 = normalize(m * (c2 - P));
  let p3 = normalize(m * (c3 - P));
  let f = ltcEdge(p0, p1) + ltcEdge(p1, p2) + ltcEdge(p2, p3) + ltcEdge(p3, p0);
  let l = length(f);
  return max((l * l + f.z) / (l + 1.0), 0.0);
}`;
const HELPERS_GLSL = `vec3 ltcEdge(vec3 v1, vec3 v2) {
  float x = dot(v1, v2);
  float y = abs(x);
  float v = (0.8543985 + (0.4965155 + 0.0145206 * y) * y) / (3.417594 + (4.1616724 + y) * y);
  return cross(v1, v2) * (x > 0.0 ? v : 0.5 * inversesqrt(max(1.0 - x * x, 1e-7)) - v);
}
float ltcEval(vec3 N, vec3 V, vec3 P, mat3 mInv, vec3 c0, vec3 c1, vec3 c2, vec3 c3) {
  if (dot(cross(c1 - c0, c3 - c0), P - c0) < 0.0) return 0.0;
  vec3 T1 = V - N * dot(V, N);
  if (dot(T1, T1) < 1e-8) T1 = cross(N, abs(N.x) < 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0));
  T1 = normalize(T1);
  mat3 m = mInv * transpose(mat3(T1, -cross(N, T1), N));
  vec3 p0 = normalize(m * (c0 - P));
  vec3 p1 = normalize(m * (c1 - P));
  vec3 p2 = normalize(m * (c2 - P));
  vec3 p3 = normalize(m * (c3 - P));
  vec3 f = ltcEdge(p0, p1) + ltcEdge(p1, p2) + ltcEdge(p2, p3) + ltcEdge(p3, p0);
  float l = length(f);
  return max((l * l + f.z) / (l + 1.0), 0.0);
}
`;
/**
 * The lines that add every rect light to `direct`, before the model's `hdr`; `shadow` is the shadow call, if any.
 * `clustered`: only those of the pixel's cell, which come last in its list, after the lights the light loop stopped at.
 */
function block(model: (typeof MODELS)[string], wgsl: boolean, shadow: string, clustered: boolean | undefined): string {
	const spec = model.spec?.[wgsl ? 0 : 1];
	const scale = (LTC_N - 1) / LTC_N, bias = 0.5 / LTC_N;
	const W = (s: string, g: string) => (wgsl ? s : g);
	const lut = (v: string) => W(`textureSampleLevel(lutTex, lutSampler, ${v}, 0.0)`, `textureLod(u_lut0, ${v}, 0.0)`);
	const P = W('in.worldPos', 'v_worldPos');
	const light = (k: number) => W(`lightTexel(ri * 4u + ${k}u)`, `lightTexel(ri * 4 + ${k})`);
	const corners = 'raP + raW - raH, raP - raW - raH, raP - raW + raH, raP + raW + raH';
	const lines = [
		`${W('let', 'vec3')} raV = normalize(${W('frame.cameraPos', 'u_cameraPos')} - ${P});`,
		`${W('let raI = mat3x3f(1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0);', 'mat3 raI = mat3(1.0);')}`,
	];
	if (spec) {
		lines.push(
			`${W('let', 'vec2')} raUV = ${W('vec2f', 'vec2')}(${model.rough}, sqrt(1.0 - clamp(dot(N, raV), 0.0, 1.0))) * ${scale} + ${bias};`,
			`${W('let', 'vec4')} raT1 = ${lut(`${W('vec2f', 'vec2')}(raUV.x, raUV.y * 0.5)`)};`,
			`${W('let', 'vec4')} raT2 = ${lut(`${W('vec2f', 'vec2')}(raUV.x, raUV.y * 0.5 + 0.5)`)};`,
			`${W('let raM = mat3x3f(vec3f(raT1.x, 0.0, raT1.y), vec3f(0.0, 1.0, 0.0), vec3f(raT1.z, 0.0, raT1.w));', 'mat3 raM = mat3(vec3(raT1.x, 0.0, raT1.y), vec3(0.0, 1.0, 0.0), vec3(raT1.z, 0.0, raT1.w));')}`,
			`${W('let', 'vec3')} raS = ${model.fresnel ? `${spec} * raT2.x + (${W('vec3f', 'vec3')}(1.0) - ${spec}) * raT2.y` : `${spec} * raT2.x`};`,
		);
	}
	const sum = `raC * (${model.diff} * ltcEval(N, raV, ${P}, raI, ${corners})${spec ? ` + raS * ltcEval(N, raV, ${P}, raM, ${corners})` : ''})`;
	lines.push(
		clustered
			? W('for (; lk < cl.y; lk = lk + 1u) {\n    let ri = select(lk, clusterLight(cl.x + lk), cl.z == 1u);', 'for (; lk < cl.y; lk++) {\n    int ri = cl.z == 1 ? clusterLight(cl.x + lk) : lk;')
			: W(
			'for (var ri = u32(frame.lightCount); ri < u32(frame.lightCount) + u32(frame.fx[8].y); ri++) {',
			'for (int ri = int(u_lightCount); ri < int(u_lightCount) + int(u_fx[8].y); ri++) {',
		),
		`    ${W('let', 'vec3')} raP = ${light(0)}.xyz;`,
		`    ${W('let', 'vec3')} raW = ${light(1)}.xyz;`,
		`    ${W('var', 'vec3')} raC = ${light(2)}.rgb;`,
		`    ${W('let', 'vec3')} raH = ${W('vec3f', 'vec3')}(${light(1)}.w, ${light(2)}.w, ${light(3)}.x);`,
		// With a range: how far the rectangle's nearest point is, and Three.js's window for the other lights' ranges.
		`    ${W('let', 'float')} raR = ${light(3)}.w;`,
		`    ${W('let', 'vec3')} raD = ${P} - raP;`,
		// Nothing to do behind it.
		'    if (dot(cross(raW, raH), raD) >= 0.0) { continue; }',
		`    ${W('let', 'float')} raX = length(raD - raW * clamp(dot(raD, raW) / dot(raW, raW), -1.0, 1.0) - raH * clamp(dot(raD, raH) / dot(raH, raH), -1.0, 1.0)) / max(raR, 1e-6);`,
		'    if (raR > 0.0) {',
		'      if (raX >= 1.0) { continue; }',
		'      raC = raC * (1.0 - raX * raX * raX * raX) * (1.0 - raX * raX * raX * raX);',
		'    }',
		`    ${W('let', 'vec3')} raL = ${sum};`,
		shadow ? `    if (${W('any(raL != vec3f(0.0))', 'raL != vec3(0.0)')}) { direct = direct + raL${shadow}; }` : '    direct = direct + raL;',
		'  }',
	);
	return lines.map((l) => (l.startsWith('  ') ? l : `  ${l}`)).join('\n');
}

let rectCount = 0;
const IDENTITY_UP: readonly [number, number, number] = [0, 1, 0];
let warned = false;

/** The rect lights' effect, given the installed `effects` and where the frame block keeps the rect light count (`countAt`). */
export function createRectLights(effects: readonly RenderEffect[], countAt: number, ltc: string): Omit<RenderEffect, 'fog' | 'clip'> {
	const table = decodeLTCTable(ltc);
	/** What `useRectAreaLightShadows()` installed: `null` while it loads. */
	const shadows = () => effects.find((e) => e.rectShadows !== undefined)?.rectShadows;
	return {
		post(src, wgsl, graph) {
			const model = graph.rectLights && MODELS[graph.shadingModel ?? 'pbr'];
			const at = model ? src.search(wgsl ? /\n {2}(let|var) hdr =/ : /\n {2}vec3 hdr =/) : -1;
			if (!model || at < 0) return src;
			const spec = graph.rectLights === 'specular' && !!model.spec;
			// Shadows: soft ones with a depth shadow map, and with VSM's moments the same estimate as the other lights.
			const soft = shadows();
			const pcss = !!soft && src.includes(wgsl ? 'var shadowMap: texture_depth_2d' : 'uniform sampler2DShadow u_shadowMap');
			const vsm = !!soft && !pcss && src.includes(wgsl ? 'fn shadowFactor(' : 'float shadowFactor(');
			const P = wgsl ? 'in.worldPos' : 'v_worldPos';
			const shadow = pcss ? ` * rectShadow(ri, ${P}, Ng, ${wgsl ? 'in.clipPos.xy' : 'gl_FragCoord.xy'})` : vsm ? ` * rectShadow(ri, ${P}, Ng)` : '';
			const lines = block(spec ? model : { diff: model.diff }, wgsl, shadow, graph.clustered);
			const body = `${src.slice(0, at)}\n${lines}${src.slice(at)}`;
			const helpers = (wgsl ? HELPERS_WGSL : HELPERS_GLSL) + (pcss || vsm ? soft!.shader(wgsl, vsm) : '');
			if (wgsl) return `${body}${spec ? '\n@group(2) @binding(4) var lutTex: texture_2d<f32>;\n@group(2) @binding(5) var lutSampler: sampler;' : ''}${helpers}`;
			const main = body.lastIndexOf('void main()');
			return `${body.slice(0, main)}${spec ? 'uniform sampler2D u_lut0;\n' : ''}${pcss ? 'uniform sampler2D u_shadowDepth;\n' : ''}${helpers}${body.slice(main)}`;
		},
		lut: () => table,
		frame(fu, _scene, _settings, lights) {
			rectCount = lights.rectSlots;
			fu[countAt] = rectCount;
			for (let i = 0; i < rectCount; i++) {
				const node = lights.rectLights[i]!;
				const a = node.attachment as RectAreaLightAttachment;
				const m = node.worldMatrix;
				const p = [m[12]!, m[13]!, m[14]!];
				let x = [m[0]!, m[1]!, m[2]!], y = [m[4]!, m[5]!, m[6]!];
				if (a.target) {
					// -Z toward the target, X level, Y up.
					const z = norm([p[0]! - a.target[0], p[1]! - a.target[1], p[2]! - a.target[2]]);
					const up = Math.abs(z[1]!) > 0.999 ? [0, 0, 1] : IDENTITY_UP;
					x = norm(cross(up, z));
					y = cross(z, x);
				}
				x = norm(x);
				// Y square to X, as a rotation keeps it (a skewed node's Y would bend the rectangle).
				const d = x[0]! * y[0]! + x[1]! * y[1]! + x[2]! * y[2]!;
				y = norm([y[0]! - x[0]! * d, y[1]! - x[1]! * d, y[2]! - x[2]! * d]);
				const o = (lights.lightCount + i) * 16;
				const hw = a.width / 2, hh = a.height / 2;
				const range = Math.max(a.range ?? 0, 0), reach = range && range + Math.hypot(hw, hh);
				const near = a.shadow?.near ?? 0.1, far = a.shadow?.far ?? (reach || 60);
				let tile = -1;
				if (a.castShadow) {
					const soft = shadows();
					if (soft) tile = soft.tiles(lights, i, p, x, y, cross(y, x), near, far, a.shadow);
					else if (soft === undefined && !warned) (warned = true), console.warn("ather3d: rect area light shadows need useRectAreaLightShadows() from 'ather3d/shading'");
				}
				lights.table.set([p[0]!, p[1]!, p[2]!, reach, x[0]! * hw, x[1]! * hw, x[2]! * hw, y[0]! * hh], o);
				lights.table.set([a.color[0] * a.intensity, a.color[1] * a.intensity, a.color[2] * a.intensity, y[1]! * hh, y[2]! * hh, near, tile, range], o + 8);
			}
		},
		draw(mat: MaterialData, caster) {
			const model = !caster && rectCount > 0 ? MODELS[mat.shading ?? 'pbr'] : undefined;
			if (!model) return null;
			const key = shadows() ? 'R' : 'r';
			return model.spec ? [`${key}s`, { rectLights: 'specular' }, 1] : [`${key}d`, { rectLights: 'diffuse' }];
		},
	};
}

function norm(v: readonly number[]): number[] {
	const l = Math.hypot(v[0]!, v[1]!, v[2]!) || 1;
	return [v[0]! / l, v[1]! / l, v[2]! / l];
}
function cross(a: readonly number[], b: readonly number[]): number[] {
	return [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
}

/**
 * The texture the shaders sample: the table's two halves stacked, `LTC_N` wide and `2 × LTC_N` high, rgba16float.
 * Rows 0..N−1 hold the inverse matrix's four entries, rows N..2N−1 the magnitude and Fresnel part (then 0, 1).
 * The table is stored as six planes of row-wise differences, high bytes then low bytes (see scripts/fit-ltc.mjs).
 */
function decodeLTCTable(base64: string): TextureDescriptor {
	const bin = atob(base64);
	const n = bin.length / 2;
	const data = new Uint16Array(LTC_N * LTC_N * 8);
	const one = 0x3c00;
	for (let i = LTC_N * LTC_N; i < LTC_N * LTC_N * 2; i++) data[i * 4 + 3] = one;
	let o = 0;
	for (let k = 0; k < 6; k++)
		for (let y = 0; y < LTC_N; y++) {
			let prev = 0;
			for (let x = 0; x < LTC_N; x++, o++) {
				prev = (prev + ((bin.charCodeAt(o) << 8) | bin.charCodeAt(n + o))) & 0xffff;
				const row = k < 4 ? y : y + LTC_N;
				data[(row * LTC_N + x) * 4 + (k & 3)] = prev;
			}
		}
	return { label: 'ather3d:ltc', width: LTC_N, height: LTC_N * 2, format: 'rgba16float', usage: 'sampled', initialData: data, magFilter: 'linear', minFilter: 'linear', wrapS: 'clamp-to-edge', wrapT: 'clamp-to-edge' };
}
