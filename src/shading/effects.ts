// Fog, clipping planes and tone-mapping curves: what useFog(), useClippingPlanes() and useToneMapping() install. Each is
// a RenderEffect: its shader code, and its part in each frame (the frame block's `fx` values) and draw (pipeline key,
// graph fields, material values). Apps that call none of them carry none of it.
import type { ClipPlane, MaterialData, ToneMapping } from '../core/index.ts';
import { effects, FRAME_LAYOUT, MAX_CLIP_PLANES, type RenderEffect } from './index.ts';

// Read when drawing (./index.ts, which imports this module, has defined it by then).
const fxAt = (): number => FRAME_LAYOUT.effects;
const install = (e: RenderEffect): void => void (effects.includes(e) || effects.push(e));

let fogOn = false;
const fogEffect: RenderEffect = {
	// Before the output line: `hdr` mixed toward the fog color by distance from the camera (`smoothstep` from near to
	// far, as Three.js's Fog, or exp2), so it doesn't shift as the camera turns (Three.js measures view depth).
	fog(body, wgsl) {
		const line = wgsl
			? `  let fogD = length(frame.cameraPos - in.worldPos);
  hdr = mix(hdr, frame.fx[0].rgb, select(1.0 - exp(-frame.fx[1].z * frame.fx[1].z * fogD * fogD), smoothstep(frame.fx[1].x, frame.fx[1].y, fogD), frame.fx[0].w < 1.5));`
			: `  float fogD = length(u_cameraPos - v_worldPos);
  hdr = mix(hdr, u_fx[0].rgb, u_fx[0].w < 1.5 ? smoothstep(u_fx[1].x, u_fx[1].y, fogD) : 1.0 - exp(-u_fx[1].z * u_fx[1].z * fogD * fogD));`;
		const out = wgsl ? /\n\s*return vec4f\((srgbOut\(acesToneMap\()?hdr/ : /\n\s*fragColor = vec4\((srgbOut\(acesToneMap\()?hdr/;
		return (wgsl ? body.replace(/\blet hdr =/, 'var hdr =') : body).replace(out, `\n${line}$&`);
	},
	frame(fu, scene) {
		const FX = fxAt();
		const f = scene.fog;
		fogOn = !!f;
		fu[FX + 3] = f ? (f.kind === 'linear' ? 1 : 2) : 0;
		if (!f) return;
		fu.set(f.color, FX);
		fu[FX + 4] = f.kind === 'linear' ? f.near : 0;
		fu[FX + 5] = f.kind === 'linear' ? f.far : 0;
		fu[FX + 6] = f.kind === 'exp2' ? f.density : 0;
	},
	draw: (mat, caster) => (fogOn && !caster && mat.fog !== false ? ['fg', { fog: true }] : null),
};

/**
 * Enables linear and exponential-squared distance fog (`scene.fog`; a material opts out with `fog: false`).
 * Until called, `scene.fog` is ignored (with one console warning) and the fog code is left out of the bundle.
 */
export function useFog(): void {
	install(fogEffect);
}

/**
 * The depth an inside face that is a lid writes: its own, nudged toward the camera by 0.02% of its distance, so that
 * where it lies on another surface (a box's bottom on the floor), it wins. Its other pixels keep their depth.
 */
const CAP_DEPTH = (wgsl: boolean, p: string): string =>
	wgsl
		? `let capA = frame.viewProj * vec4f(${p}, 1.0);\n  let capB = frame.viewProj * vec4f(${p} - capD * (length(${p} - frame.cameraPos) * 2e-4), 1.0);\n  capZ = in.clipPos.z + select(0.0, capB.z / capB.w - capA.z / capA.w, isCap);`
		: `vec4 capA = u_viewProj * vec4(${p}, 1.0);\n  vec4 capB = u_viewProj * vec4(${p} - capD * (length(${p} - u_cameraPos) * 2e-4), 1.0);\n  gl_FragDepth = gl_FragCoord.z + (isCap ? 0.5 * (capB.z / capB.w - capA.z / capA.w) : 0.0);`;
/** The fragment shader past the lid's block: shaded at the lid's point, with its normal. */
const capTail = (tail: string, wgsl: boolean): string =>
	tail
		.replaceAll(wgsl ? 'in.worldPos' : 'v_worldPos', 'capP')
		.replace(wgsl ? 'let Ng = normalize(in.normal) * fd;' : 'vec3 Ng = normalize(v_normal) * fd;', wgsl ? 'let Ng = select(normalize(in.normal) * fd, normalize(capN), isCap);' : 'vec3 Ng = isCap ? normalize(capN) : normalize(v_normal) * fd;');

let globalClips = 0;
const clipEffect: RenderEffect = {
	clip(graph, wgsl, p, localBase) {
		const globalCount = graph.globalClipCount ?? 0, localCount = graph.localClipCount ?? 0, intersection = graph.clipIntersection;
		const plane = (v: string) => `dot(${p}, ${v}.xyz) + ${v}.w`;
		const g = wgsl ? (i: string) => `frame.fx[2u + ${i}]` : (i: string) => `u_fx[2 + ${i}]`;
		const l = wgsl ? (i: string) => `mat.u_localClipPlanes[${i}]` : (i: string) => `u_uvTransforms[${localBase} + ${i}]`;
		const loop = (i: string, n: string, b: string) => (wgsl ? `  for (var ${i} = 0u; ${i} < ${n}; ${i}++) { ${b} }` : `  for (int ${i} = 0; ${i} < ${n}; ${i}++) { ${b} }`);
		const lines: string[] = [];
		if (globalCount > 0) lines.push(loop('ci', wgsl ? 'u32(frame.fx[8].x)' : 'int(u_fx[8].x)', `if (${plane(g('ci'))} < 0.0) { discard; }`));
		if (localCount > 0) {
			if (intersection) lines.push(wgsl ? '  var kept = false;' : '  bool kept = false;', loop('li', `${localCount}${wgsl ? 'u' : ''}`, `if (${plane(l('li'))} >= 0.0) { kept = true; }`), '  if (!kept) { discard; }');
			else lines.push(loop('li', `${localCount}${wgsl ? 'u' : ''}`, `if (${plane(l('li'))} < 0.0) { discard; }`));
		}
		if (graph.clipCaps && !intersection) {
			// An inside face that shows was uncovered by a cut: going back along the view ray from it, the kept region
			// ends at the nearest plane, which is where the solid's lid lies. Shade it there, facing out of the solid.
			const v3 = wgsl ? 'vec3f' : 'vec3';
			const test = (v: string) => `let k = dot(${v}.xyz, capD); if (k > 1e-6) { let s = (${plane(v)}) / k; if (s < capS) { capS = s; capN = -${v}.xyz; } }`;
			const testG = (v: string) => `float k = dot(${v}.xyz, capD); if (k > 1e-6) { float s = (${plane(v)}) / k; if (s < capS) { capS = s; capN = -${v}.xyz; } }`;
			const t = wgsl ? test : testG;
			lines.push(
				wgsl ? `  let capD = normalize(${p} - frame.cameraPos);\n  var capS = 3.0e38;\n  var capN = vec3f(0.0);` : `  vec3 capD = normalize(${p} - u_cameraPos);\n  float capS = 3.0e38;\n  vec3 capN = vec3(0.0);`,
			);
			if (globalCount > 0) lines.push(loop('cg', wgsl ? 'u32(frame.fx[8].x)' : 'int(u_fx[8].x)', t(g('cg'))));
			if (localCount > 0) lines.push(loop('cl', `${localCount}${wgsl ? 'u' : ''}`, t(l('cl'))));
			lines.push(
				wgsl
					? `  let isCap = !ff && capS < 1.0e38;\n  let capP = select(${p}, ${p} - capD * capS, isCap);\n  ${CAP_DEPTH(true, p)}\n  /*caps*/`
					: `  bool isCap = !gl_FrontFacing && capS < 1.0e38;\n  ${v3} capP = isCap ? ${p} - capD * capS : ${p};\n  ${CAP_DEPTH(false, p)}\n  /*caps*/`,
			);
		}
		return lines.join('\n');
	},
	// After the lid's block: the rest of the fragment shader shades at the lid's point, with its normal. In WGSL, the
	// shader becomes a function that an entry point calls, to write the lid's depth beside its color.
	caps(src, wgsl) {
		const at = src.indexOf('/*caps*/');
		const entry = '@fragment\nfn fs_main(in: VSOut, @builtin(front_facing) ff: bool) -> @location(0) vec4f {';
		if (at < 0 || (wgsl && !src.includes(entry))) return src;
		if (wgsl) {
			const head = src.slice(0, at).replace(entry, 'fn capShade(in: VSOut, ff: bool) -> vec4f {');
			return `${head}${capTail(src.slice(at), true)}
var<private> capZ: f32;
struct CapOut {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}
@fragment
fn fs_main(in: VSOut, @builtin(front_facing) ff: bool) -> CapOut {
  var o: CapOut;
  o.color = capShade(in, ff);
  o.depth = capZ;
  return o;
}`;
		}
		// The camera's viewProj is a vertex-shader uniform; the fragment shader declares it too to move the lid's depth.
		const head = src.includes('uniform mat4 u_viewProj;') ? src.slice(0, at) : src.slice(0, at).replace('precision highp float;', 'precision highp float;\nuniform mat4 u_viewProj;');
		return head + capTail(src.slice(at), false);
	},
	frame(fu, _scene, settings) {
		const FX = fxAt();
		const planes = settings.clippingPlanes ?? [];
		globalClips = Math.min(MAX_CLIP_PLANES, planes.length);
		for (let i = 0; i < globalClips; i++) fu.set(planes[i]!, FX + 8 + i * 4);
		fu[FX + 32] = globalClips;
	},
	// As in Three.js, the renderer's planes don't clip shadows, and a material's clip its shadows with clipShadows.
	draw(mat, caster) {
		const g = caster ? 0 : globalClips;
		const l = caster && !mat.clipShadows ? 0 : Math.min(MAX_CLIP_PLANES, mat.clippingPlanes?.length ?? 0);
		if (!g && !l) return null;
		const i = l > 0 && mat.clipIntersection === true;
		const k = !caster && !i && mat.clipCaps === true;
		return [`c${g}.${l}${i ? 'i' : ''}${k ? 'k' : ''}`, { globalClipCount: g, localClipCount: l, clipIntersection: i, ...(k ? { clipCaps: true } : {}) }];
	},
	pack(mat, mu, end) {
		const planes: readonly ClipPlane[] = mat.clippingPlanes ?? [];
		const n = Math.min(MAX_CLIP_PLANES, planes.length);
		for (let i = 0; i < n; i++) mu.set(planes[i]!, end + i * 4);
		return end + n * 4;
	},
};

/**
 * Enables the renderer's world-space clipping planes (`renderer.clippingPlanes`) and each material's own
 * (`clippingPlanes`, `clipIntersection`, `clipShadows`), up to `MAX_CLIP_PLANES` (6) each. Until called, clipping
 * planes are ignored (with one console warning) and the clipping code is left out of the bundle.
 */
export function useClippingPlanes(): void {
	install(clipEffect);
}

/**
 * WGSL / GLSL implementation of each selectable tone-mapping operator (replaces the default `acesToneMap` body).
 * `'aces'` is Narkowicz's fit, the core's built-in curve. The others follow Three.js r188's shaders, constant for
 * constant: `'aces-filmic'` is its `ACESFilmicToneMapping` (Hill's RRT/ODT fit, brightened by 1 / 0.6) and `'agx'` its
 * Rec. 2020 AgX.
 */
export function toneMapFunction(mode: ToneMapping, wgsl: boolean, applyExposure = true): string {
	const exp = applyExposure ? (wgsl ? 'frame.fx[1].w' : 'u_fx[1].w') : '1.0';
	const x = applyExposure ? `let c = max(x * ${exp}, vec3f(0.0));` : 'let c = max(x, vec3f(0.0));';
	const xg = applyExposure ? `vec3 c = max(x * ${exp}, vec3(0.0));` : 'vec3 c = max(x, vec3(0.0));';
	if (wgsl) {
		switch (mode) {
			case 'none':
				return `fn acesToneMap(x: vec3f) -> vec3f {\n  return clamp(x, vec3f(0.0), vec3f(1.0));\n}`;
			case 'linear':
				return `fn acesToneMap(x: vec3f) -> vec3f {\n  return clamp(x * ${exp}, vec3f(0.0), vec3f(1.0));\n}`;
			case 'reinhard':
				return `fn acesToneMap(x: vec3f) -> vec3f {\n  ${x}\n  return clamp(c / (vec3f(1.0) + c), vec3f(0.0), vec3f(1.0));\n}`;
			case 'cineon':
				return `fn acesToneMap(x: vec3f) -> vec3f {\n  ${x}\n  let t = max(vec3f(0.0), c - vec3f(0.004));\n  return clamp(pow((t * (6.2 * t + 0.5)) / (t * (6.2 * t + 1.7) + 0.06), vec3f(2.2)), vec3f(0.0), vec3f(1.0));\n}`;
			case 'neutral':
				return `fn acesToneMap(x: vec3f) -> vec3f {\n  ${x}\n  let m = min(c.r, min(c.g, c.b));\n  let o = select(0.04, m - 6.25 * m * m, m < 0.08);\n  var v = c - vec3f(o);\n  let p = max(v.r, max(v.g, v.b));\n  if (p < 0.76) { return clamp(v, vec3f(0.0), vec3f(1.0)); }\n  let d = 0.24;\n  let np = 1.0 - d * d / (p + d - 0.76);\n  v = v * (np / p);\n  let g = 1.0 / (0.15 * (p - np) + 1.0);\n  return clamp(mix(vec3f(np), v, g), vec3f(0.0), vec3f(1.0));\n}`;
			case 'agx':
				return `fn acesToneMap(x: vec3f) -> vec3f {\n  ${x}\n  var v = max(mat3x3f(vec3f(0.8566272, 0.1373190, 0.1118982), vec3f(0.09512124, 0.7612420, 0.07679942), vec3f(0.04825161, 0.1014390, 0.8113024)) * (mat3x3f(vec3f(0.6274, 0.0691, 0.0164), vec3f(0.3293, 0.9195, 0.0880), vec3f(0.0433, 0.0113, 0.8956)) * c), vec3f(1e-10));\n  v = clamp((log2(v) + 12.47393) / 16.5, vec3f(0.0), vec3f(1.0));\n  let v2 = v * v;\n  let v4 = v2 * v2;\n  v = 15.5 * v4 * v2 - 40.14 * v4 * v + 31.96 * v4 - 6.868 * v2 * v + 0.4298 * v2 + 0.1191 * v - 0.00232;\n  return clamp(mat3x3f(vec3f(1.6605, -0.1246, -0.0182), vec3f(-0.5876, 1.1329, -0.1006), vec3f(-0.0728, -0.0083, 1.1187)) * pow(max(mat3x3f(vec3f(1.127101, -0.1413298, -0.1413298), vec3f(-0.1106066, 1.157824, -0.1106066), vec3f(-0.01649394, -0.01649394, 1.251936)) * v, vec3f(0.0)), vec3f(2.2)), vec3f(0.0), vec3f(1.0));\n}`;
			case 'aces-filmic':
				return `fn acesToneMap(x: vec3f) -> vec3f {\n  ${x}\n  let i = mat3x3f(vec3f(0.59719, 0.07600, 0.02840), vec3f(0.35458, 0.90834, 0.13383), vec3f(0.04823, 0.01566, 0.83777)) * (c / 0.6);\n  let a = i * (i + 0.0245786) - 0.000090537;\n  let b = i * (0.983729 * i + 0.4329510) + 0.238081;\n  return clamp(mat3x3f(vec3f(1.60475, -0.10208, -0.00327), vec3f(-0.53108, 1.10813, -0.07276), vec3f(-0.07367, -0.00605, 1.07602)) * (a / b), vec3f(0.0), vec3f(1.0));\n}`;
			default:
				return `fn acesToneMap(x: vec3f) -> vec3f {\n  ${x}\n  return clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));\n}`;
		}
	}
	switch (mode) {
		case 'none':
			return `vec3 acesToneMap(vec3 x) {\n  return clamp(x, 0.0, 1.0);\n}`;
		case 'linear':
			return `vec3 acesToneMap(vec3 x) {\n  return clamp(x * ${exp}, 0.0, 1.0);\n}`;
		case 'reinhard':
			return `vec3 acesToneMap(vec3 x) {\n  ${xg}\n  return clamp(c / (vec3(1.0) + c), 0.0, 1.0);\n}`;
		case 'cineon':
			return `vec3 acesToneMap(vec3 x) {\n  ${xg}\n  vec3 t = max(vec3(0.0), c - vec3(0.004));\n  return clamp(pow((t * (6.2 * t + 0.5)) / (t * (6.2 * t + 1.7) + 0.06), vec3(2.2)), 0.0, 1.0);\n}`;
		case 'neutral':
			return `vec3 acesToneMap(vec3 x) {\n  ${xg}\n  float m = min(c.r, min(c.g, c.b));\n  float o = m < 0.08 ? m - 6.25 * m * m : 0.04;\n  vec3 v = c - vec3(o);\n  float p = max(v.r, max(v.g, v.b));\n  if (p < 0.76) return clamp(v, 0.0, 1.0);\n  float d = 0.24;\n  float np = 1.0 - d * d / (p + d - 0.76);\n  v *= np / p;\n  float g = 1.0 / (0.15 * (p - np) + 1.0);\n  return clamp(mix(vec3(np), v, g), 0.0, 1.0);\n}`;
		case 'agx':
			return `vec3 acesToneMap(vec3 x) {\n  ${xg}\n  vec3 v = max(mat3(vec3(0.8566272, 0.1373190, 0.1118982), vec3(0.09512124, 0.7612420, 0.07679942), vec3(0.04825161, 0.1014390, 0.8113024)) * (mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956)) * c), vec3(1e-10));\n  v = clamp((log2(v) + 12.47393) / 16.5, vec3(0.0), vec3(1.0));\n  vec3 v2 = v * v;\n  vec3 v4 = v2 * v2;\n  v = 15.5 * v4 * v2 - 40.14 * v4 * v + 31.96 * v4 - 6.868 * v2 * v + 0.4298 * v2 + 0.1191 * v - 0.00232;\n  return clamp(mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187)) * pow(max(mat3(vec3(1.127101, -0.1413298, -0.1413298), vec3(-0.1106066, 1.157824, -0.1106066), vec3(-0.01649394, -0.01649394, 1.251936)) * v, vec3(0.0)), vec3(2.2)), vec3(0.0), vec3(1.0));\n}`;
		case 'aces-filmic':
			return `vec3 acesToneMap(vec3 x) {\n  ${xg}\n  vec3 i = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777)) * (c / 0.6);\n  vec3 a = i * (i + 0.0245786) - 0.000090537;\n  vec3 b = i * (0.983729 * i + 0.4329510) + 0.238081;\n  return clamp(mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602)) * (a / b), vec3(0.0), vec3(1.0));\n}`;
		default:
			return `vec3 acesToneMap(vec3 x) {\n  ${xg}\n  return clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0);\n}`;
	}
}

let toneMode: ToneMapping = 'aces';
const toneEffect: RenderEffect = {
	tone: (mode, wgsl) => toneMapFunction(mode, wgsl, true),
	frame(fu, _scene, settings) {
		toneMode = settings.toneMapping ?? 'aces';
		fu[fxAt() + 7] = settings.toneMappingExposure ?? 1;
	},
	draw(mat: MaterialData, caster, hdr) {
		const mode = mat.toneMapped === false ? 'none' : toneMode;
		return caster || hdr || mode === 'aces' ? null : [`tm${mode}`, { toneMapping: mode }];
	},
};

/**
 * Enables the tone-mapping curves (`renderer.toneMapping`: `'none' | 'linear' | 'reinhard' | 'cineon' | 'aces' |
 * 'aces-filmic' | 'agx' | 'neutral'`), exposure (`renderer.toneMappingExposure`) and `material.toneMapped: false`. Call it before the first
 * render. Until called, the renderer tone-maps with ACES at exposure 1, and the other curves are left out of the bundle.
 */
export function useToneMapping(): void {
	install(toneEffect);
}
