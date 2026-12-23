export type ShaderDataType = 'f32' | 'i32' | 'u32' | 'bool' | 'vec2f' | 'vec3f' | 'vec4f' | 'mat4x4f';
export type VectorDataType = 'vec2f' | 'vec3f' | 'vec4f';

export type ShadingModel = 'unlit' | 'lambert' | 'phong' | 'toon' | 'pbr' | 'physical' | 'custom';

export type BuiltinInputName =
	| 'uv'
	| 'worldPos'
	| 'worldNormal'
	| 'viewDir'
	| 'lightDir'
	| 'baseColor'
	| 'customParams';

export type ShaderNode<T extends ShaderDataType = ShaderDataType> =
	| { readonly op: 'const'; readonly type: T; readonly value: readonly number[] }
	| { readonly op: 'uniform'; readonly type: T; readonly name: string; readonly defaultValue: readonly number[] }
	| { readonly op: 'input'; readonly type: T; readonly name: BuiltinInputName }
	| { readonly op: 'add' | 'sub' | 'mul' | 'div'; readonly type: T; readonly left: ShaderNode<T>; readonly right: ShaderNode<T> }
	| { readonly op: 'scale'; readonly type: T; readonly value: ShaderNode<T>; readonly factor: ShaderNode<'f32'> }
	| { readonly op: 'clamp'; readonly type: T; readonly value: ShaderNode<T>; readonly min: number; readonly max: number }
	| { readonly op: 'sin' | 'cos' | 'abs' | 'normalize'; readonly type: T; readonly value: ShaderNode<T> }
	| { readonly op: 'pow'; readonly type: T; readonly base: ShaderNode<T>; readonly exp: ShaderNode<T> }
	| { readonly op: 'mix'; readonly type: T; readonly a: ShaderNode<T>; readonly b: ShaderNode<T>; readonly t: ShaderNode<'f32'> }
	| { readonly op: 'smoothstep'; readonly type: T; readonly edge0: ShaderNode<T>; readonly edge1: ShaderNode<T>; readonly x: ShaderNode<T> }
	| { readonly op: 'dot'; readonly type: T; readonly left: ShaderNode<VectorDataType>; readonly right: ShaderNode<VectorDataType> }
	| { readonly op: 'swizzle'; readonly type: T; readonly value: ShaderNode<VectorDataType>; readonly components: string }
	| { readonly op: 'vec3'; readonly type: T; readonly x: ShaderNode<'f32'>; readonly y: ShaderNode<'f32'>; readonly z: ShaderNode<'f32'> }
	| { readonly op: 'vec4'; readonly type: T; readonly rgb: ShaderNode<'vec3f'>; readonly a: ShaderNode<'f32'> };

/**
 * Dual-backend custom shader specification.
 * - `kind: 'graph'`: write once using typed `ShaderNode<'vec4f'>` AST; compiles to both WGSL and GLSL 300 es.
 * - `kind: 'raw'`: supply explicit WGSL + GLSL 300 es source sharing the standard `FrameUniforms`, `ObjectUniforms`, and `MaterialUniforms` layout.
 */
export type CustomShaderSpec =
	| {
			readonly kind: 'graph';
			readonly key: string;
			readonly color: ShaderNode<'vec4f'>;
	  }
	| {
			readonly kind: 'raw';
			readonly key: string;
			readonly wgsl: string;
			readonly glslVertex: string;
			readonly glslFragment: string;
	  };

// ---- Typed Shader AST Constructors ----

export function f32(value: number): ShaderNode<'f32'> {
	return { op: 'const', type: 'f32', value: [value] };
}

export function vec2f(x: number, y: number): ShaderNode<'vec2f'> {
	return { op: 'const', type: 'vec2f', value: [x, y] };
}

export function vec3f(x: number, y: number, z: number): ShaderNode<'vec3f'> {
	return { op: 'const', type: 'vec3f', value: [x, y, z] };
}

export function vec4f(x: number, y: number, z: number, w: number): ShaderNode<'vec4f'> {
	return { op: 'const', type: 'vec4f', value: [x, y, z, w] };
}

export function uniform<T extends ShaderDataType>(
	name: string,
	type: T,
	defaultValue: readonly number[],
): ShaderNode<T> {
	return { op: 'uniform', type, name, defaultValue };
}

export function uv(): ShaderNode<'vec2f'> {
	return { op: 'input', type: 'vec2f', name: 'uv' };
}

export function worldPos(): ShaderNode<'vec3f'> {
	return { op: 'input', type: 'vec3f', name: 'worldPos' };
}

export function worldNormal(): ShaderNode<'vec3f'> {
	return { op: 'input', type: 'vec3f', name: 'worldNormal' };
}

export function viewDir(): ShaderNode<'vec3f'> {
	return { op: 'input', type: 'vec3f', name: 'viewDir' };
}

export function lightDir(): ShaderNode<'vec3f'> {
	return { op: 'input', type: 'vec3f', name: 'lightDir' };
}

export function baseColorInput(): ShaderNode<'vec4f'> {
	return { op: 'input', type: 'vec4f', name: 'baseColor' };
}

export function customParams(): ShaderNode<'vec4f'> {
	return { op: 'input', type: 'vec4f', name: 'customParams' };
}

export function add<T extends ShaderDataType>(left: ShaderNode<T>, right: ShaderNode<T>): ShaderNode<T> {
	return { op: 'add', type: left.type, left, right };
}

export function sub<T extends ShaderDataType>(left: ShaderNode<T>, right: ShaderNode<T>): ShaderNode<T> {
	return { op: 'sub', type: left.type, left, right };
}

export function mul<T extends ShaderDataType>(left: ShaderNode<T>, right: ShaderNode<T>): ShaderNode<T> {
	return { op: 'mul', type: left.type, left, right };
}

export function div<T extends ShaderDataType>(left: ShaderNode<T>, right: ShaderNode<T>): ShaderNode<T> {
	return { op: 'div', type: left.type, left, right };
}

export function scale<T extends VectorDataType>(value: ShaderNode<T>, factor: ShaderNode<'f32'>): ShaderNode<T> {
	return { op: 'scale', type: value.type, value, factor };
}

export function clamp<T extends ShaderDataType>(value: ShaderNode<T>, min: number, max: number): ShaderNode<T> {
	return { op: 'clamp', type: value.type, value, min, max };
}

export function sin<T extends 'f32' | VectorDataType>(value: ShaderNode<T>): ShaderNode<T> {
	return { op: 'sin', type: value.type, value };
}

export function cos<T extends 'f32' | VectorDataType>(value: ShaderNode<T>): ShaderNode<T> {
	return { op: 'cos', type: value.type, value };
}

export function abs<T extends 'f32' | VectorDataType>(value: ShaderNode<T>): ShaderNode<T> {
	return { op: 'abs', type: value.type, value };
}

export function normalize<T extends VectorDataType>(value: ShaderNode<T>): ShaderNode<T> {
	return { op: 'normalize', type: value.type, value };
}

export function pow<T extends 'f32' | VectorDataType>(base: ShaderNode<T>, exp: ShaderNode<T>): ShaderNode<T> {
	return { op: 'pow', type: base.type, base, exp };
}

export function mix<T extends 'f32' | VectorDataType>(
	a: ShaderNode<T>,
	b: ShaderNode<T>,
	t: ShaderNode<'f32'>,
): ShaderNode<T> {
	return { op: 'mix', type: a.type, a, b, t };
}

export function smoothstep<T extends 'f32' | VectorDataType>(
	edge0: ShaderNode<T>,
	edge1: ShaderNode<T>,
	x: ShaderNode<T>,
): ShaderNode<T> {
	return { op: 'smoothstep', type: x.type, edge0, edge1, x };
}

export function dot<T extends VectorDataType>(left: ShaderNode<T>, right: ShaderNode<T>): ShaderNode<'f32'> {
	return { op: 'dot', type: 'f32', left, right };
}

export function swizzle1(value: ShaderNode<VectorDataType>, component: 'x' | 'y' | 'z' | 'w' | 'r' | 'g' | 'b' | 'a'): ShaderNode<'f32'> {
	return { op: 'swizzle', type: 'f32', value, components: component };
}

export function swizzle2(value: ShaderNode<VectorDataType>, components: 'xy' | 'rg' | 'zw' | 'ba'): ShaderNode<'vec2f'> {
	return { op: 'swizzle', type: 'vec2f', value, components };
}

export function swizzle3(value: ShaderNode<'vec3f' | 'vec4f'>, components: 'xyz' | 'rgb'): ShaderNode<'vec3f'> {
	return { op: 'swizzle', type: 'vec3f', value, components };
}

export function vec3FromScalars(x: ShaderNode<'f32'>, y: ShaderNode<'f32'>, z: ShaderNode<'f32'>): ShaderNode<'vec3f'> {
	return { op: 'vec3', type: 'vec3f', x, y, z };
}

export function vec4FromVec3(rgb: ShaderNode<'vec3f'>, a: ShaderNode<'f32'>): ShaderNode<'vec4f'> {
	return { op: 'vec4', type: 'vec4f', rgb, a };
}

// ---- Material Graph Contracts & Tree-Shakeable Builders ----

export interface MaterialGraph {
	readonly label: string;
	readonly shadingModel?: ShadingModel;
	readonly baseColor: ShaderNode<'vec4f'>;
	readonly metallic: ShaderNode<'f32'>;
	readonly roughness: ShaderNode<'f32'>;
	readonly receiveShadows: boolean;
	readonly hasBaseColorTexture?: boolean;
	readonly hasMetallicRoughnessTexture?: boolean;
	readonly alphaMode?: 'opaque' | 'mask' | 'blend';
	readonly emissiveFactor?: readonly [number, number, number];
	readonly customColor?: ShaderNode<'vec4f'>;
}

export interface MaterialGraphBaseOptions {
	readonly label?: string;
	readonly baseColor?: readonly [number, number, number, number];
	readonly receiveShadows?: boolean;
	readonly hasBaseColorTexture?: boolean;
	readonly alphaMode?: 'opaque' | 'mask' | 'blend';
	readonly emissiveFactor?: readonly [number, number, number];
}

export interface StandardPBROptions extends MaterialGraphBaseOptions {
	readonly metallic?: number;
	readonly roughness?: number;
	readonly hasMetallicRoughnessTexture?: boolean;
}

function buildGraph(shadingModel: ShadingModel, defaultLabel: string, options: StandardPBROptions & { readonly customColor?: ShaderNode<'vec4f'> }): MaterialGraph {
	return {
		label: options.label ?? defaultLabel,
		shadingModel,
		baseColor: uniform('u_baseColor', 'vec4f', options.baseColor ?? [1, 1, 1, 1]),
		metallic: clamp(uniform('u_metallic', 'f32', [options.metallic ?? 0.2]), 0, 1),
		roughness: clamp(uniform('u_roughness', 'f32', [options.roughness ?? 0.45]), 0.04, 1),
		receiveShadows: options.receiveShadows ?? (shadingModel !== 'unlit'),
		...(options.hasBaseColorTexture !== undefined ? { hasBaseColorTexture: options.hasBaseColorTexture } : {}),
		...(options.hasMetallicRoughnessTexture !== undefined ? { hasMetallicRoughnessTexture: options.hasMetallicRoughnessTexture } : {}),
		...(options.alphaMode !== undefined ? { alphaMode: options.alphaMode } : {}),
		...(options.emissiveFactor !== undefined ? { emissiveFactor: options.emissiveFactor } : {}),
		...(options.customColor !== undefined ? { customColor: options.customColor } : {}),
	};
}

export function createUnlitMaterial(options: MaterialGraphBaseOptions = {}): MaterialGraph {
	useShadingModel(unlitShading);
	return buildGraph('unlit', 'Unlit', { ...options, receiveShadows: false });
}

export function createLambertMaterial(options: MaterialGraphBaseOptions = {}): MaterialGraph {
	useShadingModel(lambertShading);
	return buildGraph('lambert', 'Lambert', options);
}

export function createPhongMaterial(options: MaterialGraphBaseOptions = {}): MaterialGraph {
	useShadingModel(phongShading);
	return buildGraph('phong', 'Phong', options);
}

export function createToonMaterial(options: MaterialGraphBaseOptions = {}): MaterialGraph {
	useShadingModel(toonShading);
	return buildGraph('toon', 'Toon', options);
}

export function createStandardPBRMaterial(options: StandardPBROptions = {}): MaterialGraph {
	return buildGraph('pbr', 'StandardPBR', options);
}

export function createPhysicalMaterial(options: StandardPBROptions = {}): MaterialGraph {
	useShadingModel(physicalShading);
	return buildGraph('physical', 'PhysicalPBR', options);
}

export function createCustomMaterial(
	color: ShaderNode<'vec4f'>,
	options: MaterialGraphBaseOptions = {},
): MaterialGraph {
	useShadingModel(customShading);
	return buildGraph('custom', 'CustomShader', { ...options, customColor: color });
}

// ---- AST Expression Emitter (WGSL & GLSL 300 es) ----

/**
 * Every uniform a material graph may reference, with its type. They make up the fixed
 * 128-byte `MaterialUniforms` block the renderer uploads for each draw. A graph that
 * references any other name is rejected at compile time, because nothing would upload it.
 * Pass per-material values to custom shaders through `customParams()` (`u_custom0`).
 */
export const MATERIAL_UNIFORMS: ReadonlyMap<string, ShaderDataType> = new Map<string, ShaderDataType>([
	['u_baseColor', 'vec4f'],
	['u_metallic', 'f32'],
	['u_roughness', 'f32'],
	['u_ior', 'f32'],
	['u_transmission', 'f32'],
	['u_emissive', 'vec3f'],
	['u_alphaCutoff', 'f32'],
	['u_specularColor', 'vec3f'],
	['u_shininess', 'f32'],
	['u_sheenColor', 'vec3f'],
	['u_sheen', 'f32'],
	['u_clearcoat', 'f32'],
	['u_clearcoatRoughness', 'f32'],
	['u_sheenRoughness', 'f32'],
	['u_iridescence', 'f32'],
	['u_toonSteps', 'f32'],
	['u_rimStrength', 'f32'],
	['u_iridescenceIOR', 'f32'],
	['u_custom0', 'vec4f'],
]);

function emitInput(name: BuiltinInputName, target: 'wgsl' | 'glsl'): string {
	const wgsl = target === 'wgsl';
	switch (name) {
		case 'uv': return wgsl ? 'in.uv' : 'v_uv';
		case 'worldPos': return wgsl ? 'in.worldPos' : 'v_worldPos';
		case 'worldNormal': return wgsl ? 'normalize(in.normal)' : 'normalize(v_normal)';
		case 'viewDir': return wgsl ? 'normalize(frame.cameraPos - in.worldPos)' : 'normalize(u_cameraPos - v_worldPos)';
		case 'lightDir': return wgsl ? 'primaryLightDir(in.worldPos)' : 'primaryLightDir(v_worldPos)';
		case 'baseColor': return 'albedo';
		case 'customParams': return wgsl ? 'mat.u_custom0' : 'u_custom0';
	}
}

function emitExpr(node: ShaderNode<ShaderDataType>, target: 'wgsl' | 'glsl'): string {
	switch (node.op) {
		case 'const': {
			if (node.type === 'f32') return node.value[0]!.toFixed(5);
			const prefix =
				target === 'wgsl'
					? node.type
					: node.type === 'vec2f'
						? 'vec2'
						: node.type === 'vec3f'
							? 'vec3'
							: 'vec4';
			return `${prefix}(${node.value.map((v) => v.toFixed(5)).join(', ')})`;
		}
		case 'uniform':
			return target === 'wgsl' ? `mat.${node.name}` : node.name;
		case 'input':
			return emitInput(node.name, target);
		case 'add':
			return `(${emitExpr(node.left, target)} + ${emitExpr(node.right, target)})`;
		case 'sub':
			return `(${emitExpr(node.left, target)} - ${emitExpr(node.right, target)})`;
		case 'mul':
			return `(${emitExpr(node.left, target)} * ${emitExpr(node.right, target)})`;
		case 'div':
			return `(${emitExpr(node.left, target)} / ${emitExpr(node.right, target)})`;
		case 'scale':
			return `(${emitExpr(node.value, target)} * ${emitExpr(node.factor, target)})`;
		case 'clamp':
			return `clamp(${emitExpr(node.value, target)}, ${node.min.toFixed(5)}, ${node.max.toFixed(5)})`;
		case 'sin':
		case 'cos':
		case 'abs':
		case 'normalize':
			return `${node.op}(${emitExpr(node.value, target)})`;
		case 'pow':
			return `pow(${emitExpr(node.base, target)}, ${emitExpr(node.exp, target)})`;
		case 'mix':
			return `mix(${emitExpr(node.a, target)}, ${emitExpr(node.b, target)}, ${emitExpr(node.t, target)})`;
		case 'smoothstep':
			return `smoothstep(${emitExpr(node.edge0, target)}, ${emitExpr(node.edge1, target)}, ${emitExpr(node.x, target)})`;
		case 'dot':
			return `dot(${emitExpr(node.left, target)}, ${emitExpr(node.right, target)})`;
		case 'swizzle':
			return `(${emitExpr(node.value, target)}).${node.components}`;
		case 'vec3': {
			const ctor = target === 'wgsl' ? 'vec3f' : 'vec3';
			return `${ctor}(${emitExpr(node.x, target)}, ${emitExpr(node.y, target)}, ${emitExpr(node.z, target)})`;
		}
		case 'vec4': {
			const ctor = target === 'wgsl' ? 'vec4f' : 'vec4';
			return `${ctor}(${emitExpr(node.rgb, target)}, ${emitExpr(node.a, target)})`;
		}
	}
}

function collectUniforms(node: ShaderNode<ShaderDataType> | undefined, out: Map<string, ShaderDataType>): void {
	if (!node) return;
	switch (node.op) {
		case 'uniform':
			out.set(node.name, node.type);
			break;
		case 'add':
		case 'sub':
		case 'mul':
		case 'div':
		case 'dot':
			collectUniforms(node.left, out);
			collectUniforms(node.right, out);
			break;
		case 'scale':
			collectUniforms(node.value, out);
			collectUniforms(node.factor, out);
			break;
		case 'clamp':
		case 'sin':
		case 'cos':
		case 'abs':
		case 'normalize':
		case 'swizzle':
			collectUniforms(node.value, out);
			break;
		case 'pow':
			collectUniforms(node.base, out);
			collectUniforms(node.exp, out);
			break;
		case 'mix':
			collectUniforms(node.a, out);
			collectUniforms(node.b, out);
			collectUniforms(node.t, out);
			break;
		case 'smoothstep':
			collectUniforms(node.edge0, out);
			collectUniforms(node.edge1, out);
			collectUniforms(node.x, out);
			break;
		case 'vec3':
			collectUniforms(node.x, out);
			collectUniforms(node.y, out);
			collectUniforms(node.z, out);
			break;
		case 'vec4':
			collectUniforms(node.rgb, out);
			collectUniforms(node.a, out);
			break;
		case 'const':
		case 'input':
			break;
	}
}

/** Throws if the graph references a uniform outside `MATERIAL_UNIFORMS` or with the wrong type. */
function assertMaterialUniforms(graph: MaterialGraph): void {
	const used = new Map<string, ShaderDataType>();
	collectUniforms(graph.baseColor, used);
	collectUniforms(graph.metallic, used);
	collectUniforms(graph.roughness, used);
	collectUniforms(graph.customColor, used);
	for (const [name, type] of used) {
		const expected = MATERIAL_UNIFORMS.get(name);
		if (expected === undefined) {
			throw new Error(
				`Material "${graph.label}" references uniform "${name}", which is not part of MaterialUniforms and would never be uploaded. Use customParams() (u_custom0) for custom values, or one of: ${[...MATERIAL_UNIFORMS.keys()].join(', ')}.`,
			);
		}
		if (expected !== type) throw new Error(`Material "${graph.label}" declares uniform "${name}" as ${type}, but MaterialUniforms defines it as ${expected}.`);
	}
}

// ---- Frame uniforms & lights ----

/** Most direct (directional, point, spot) lights shaded per frame. Ambient and hemisphere lights are unlimited. */
export const MAX_LIGHTS = 8;

/** Most shadow-map tiles packed into the shadow atlas per frame (1 per directional/spot light, 6 per point light). */
export const MAX_SHADOW_TILES = 8;

/**
 * Float offsets into the frame uniform block (`FrameUniforms` in WGSL, `u_*` uniforms in GLSL).
 * Each light takes 4 vec4s starting at `lights + i * 16`:
 * `[position.xyz, type]`, `[direction.xyz, range]`, `[color × intensity, decay]`, `[cosOuter, cosInner, shadowStart, shadowCount]`.
 * Light type is `0` directional, `1` point, `2` spot.
 */
export const FRAME_LAYOUT = {
	viewProj: 0,
	lightViewProj: 16,
	cameraPos: 32,
	lightCount: 35,
	ambientColor: 36,
	shadowBias: 39,
	skyColor: 40,
	shadowLight: 43,
	groundColor: 44,
	shadowFilter: 47,
	/** `[1 / atlasWidth, 1 / atlasHeight, shadowTileCount, 0]` */
	shadowParams: 48,
	lights: 52,
	/** Per-tile light view-projection matrices (`MAX_SHADOW_TILES` × `mat4x4f`). */
	shadowMatrices: 52 + MAX_LIGHTS * 16,
	/** Per-tile atlas UV rects `[uOffset, vOffset, uScale, vScale]`. */
	shadowRects: 52 + MAX_LIGHTS * 16 + MAX_SHADOW_TILES * 16,
	/** Per-tile shadow params `[bias, normalBias, perspective (0 | 1), intensity]`. */
	shadowMeta: 52 + MAX_LIGHTS * 16 + MAX_SHADOW_TILES * 20,
	/** Total floats (372 floats = 1488 bytes). */
	size: 52 + MAX_LIGHTS * 16 + MAX_SHADOW_TILES * 24,
} as const;

const FRAME_WGSL = `struct FrameUniforms {
  viewProj: mat4x4f,
  lightViewProj: mat4x4f,
  cameraPos: vec3f,
  lightCount: f32,
  ambientColor: vec3f,
  shadowBias: f32,
  skyColor: vec3f,
  shadowLight: f32,
  groundColor: vec3f,
  shadowFilter: f32,
  shadowParams: vec4f,
  lights: array<vec4f, ${MAX_LIGHTS * 4}>,
  shadowMatrices: array<mat4x4f, ${MAX_SHADOW_TILES}>,
  shadowRects: array<vec4f, ${MAX_SHADOW_TILES}>,
  shadowMeta: array<vec4f, ${MAX_SHADOW_TILES}>,
}`;

const LIGHT_HELPERS_WGSL = `// xyz: unit vector toward the light; w: distance falloff × spot cone.
fn lightSample(i: u32, p: vec3f) -> vec4f {
  let a = frame.lights[i * 4u];
  let b = frame.lights[i * 4u + 1u];
  if (a.w < 0.5) { return vec4f(-b.xyz, 1.0); }
  let toL = a.xyz - p;
  let d = max(length(toL), 0.0001);
  let L = toL / d;
  var att = 1.0 / max(pow(d, frame.lights[i * 4u + 2u].w), 0.01);
  if (b.w > 0.0) {
    let r = clamp(1.0 - pow(d / b.w, 4.0), 0.0, 1.0);
    att = att * r * r;
  }
  if (a.w > 1.5) {
    let c = frame.lights[i * 4u + 3u];
    att = att * smoothstep(c.x, c.y, dot(-L, b.xyz));
  }
  return vec4f(L, att);
}
fn ambientAt(N: vec3f) -> vec3f {
  return frame.ambientColor + mix(frame.groundColor, frame.skyColor, N.y * 0.5 + 0.5);
}
fn primaryLightDir(p: vec3f) -> vec3f {
  if (frame.lightCount < 0.5) { return vec3f(0.0, 1.0, 0.0); }
  return lightSample(0u, p).xyz;
}`;

const SHADOW_HELPER_WGSL = `fn shadowFactor(li: u32, p: vec3f, N: vec3f) -> f32 {
  let lc = frame.lights[li * 4u + 3u];
  if (lc.z < 0.0) { return 1.0; }
  var ti = u32(lc.z);
  if (lc.w > 1.5) {
    let d = p - frame.lights[li * 4u].xyz;
    let ad = abs(d);
    var face = 0u;
    if (ad.x >= ad.y && ad.x >= ad.z) {
      face = select(1u, 0u, d.x >= 0.0);
    } else if (ad.y >= ad.x && ad.y >= ad.z) {
      face = select(3u, 2u, d.y >= 0.0);
    } else {
      face = select(5u, 4u, d.z >= 0.0);
    }
    ti = ti + face;
  }
  let tileMeta = frame.shadowMeta[ti];
  var offset = tileMeta.y;
  if (tileMeta.z > 0.5) { offset = offset * length(frame.lights[li * 4u].xyz - p); }
  let lp = frame.shadowMatrices[ti] * vec4f(p + N * offset, 1.0);
  if (lp.w <= 0.0) { return 1.0; }
  let ndc = lp.xyz / lp.w;
  let local = vec3f(ndc.xy * vec2f(0.5, -0.5) + vec2f(0.5, 0.5), ndc.z);
  if (any(local < vec3f(0.0)) || any(local > vec3f(1.0))) { return 1.0; }
  let rect = frame.shadowRects[ti];
  let texel = frame.shadowParams.xy;
  let uvMin = rect.xy + texel * 0.5;
  let uvMax = rect.xy + rect.zw - texel * 0.5;
  let baseUV = rect.xy + local.xy * rect.zw;
  let dref = local.z - tileMeta.x;
  let r = select(select(2, 1, frame.shadowFilter < 1.5), 0, frame.shadowFilter < 0.5);
  var sum = 0.0;
  var n = 0.0;
  for (var ox = -r; ox <= r; ox = ox + 1) {
    for (var oy = -r; oy <= r; oy = oy + 1) {
      let tapUV = clamp(baseUV + vec2f(f32(ox), f32(oy)) * texel, uvMin, uvMax);
      sum = sum + textureSampleCompareLevel(shadowMap, shadowSampler, tapUV, dref);
      n = n + 1.0;
    }
  }
  return mix(1.0 - tileMeta.w, 1.0, sum / n);
}`;

const FRAME_GLSL = `uniform mat4 u_lightViewProj;
uniform vec3 u_cameraPos;
uniform float u_lightCount;
uniform vec3 u_ambientColor;
uniform float u_shadowBias;
uniform vec3 u_skyColor;
uniform float u_shadowLight;
uniform vec3 u_groundColor;
uniform float u_shadowFilter;
uniform vec4 u_shadowParams;
uniform vec4 u_lights[${MAX_LIGHTS * 4}];
uniform mat4 u_shadowMatrices[${MAX_SHADOW_TILES}];
uniform vec4 u_shadowRects[${MAX_SHADOW_TILES}];
uniform vec4 u_shadowMeta[${MAX_SHADOW_TILES}];`;

const LIGHT_HELPERS_GLSL = `vec4 lightSample(int i, vec3 p) {
  vec4 a = u_lights[i * 4];
  vec4 b = u_lights[i * 4 + 1];
  if (a.w < 0.5) return vec4(-b.xyz, 1.0);
  vec3 toL = a.xyz - p;
  float d = max(length(toL), 0.0001);
  vec3 L = toL / d;
  float att = 1.0 / max(pow(d, u_lights[i * 4 + 2].w), 0.01);
  if (b.w > 0.0) {
    float r = clamp(1.0 - pow(d / b.w, 4.0), 0.0, 1.0);
    att *= r * r;
  }
  if (a.w > 1.5) {
    vec4 c = u_lights[i * 4 + 3];
    att *= smoothstep(c.x, c.y, dot(-L, b.xyz));
  }
  return vec4(L, att);
}
vec3 ambientAt(vec3 N) {
  return u_ambientColor + mix(u_groundColor, u_skyColor, N.y * 0.5 + 0.5);
}
vec3 primaryLightDir(vec3 p) {
  return u_lightCount < 0.5 ? vec3(0.0, 1.0, 0.0) : lightSample(0, p).xyz;
}`;

const SHADOW_HELPER_GLSL = `float shadowFactor(int li, vec3 p, vec3 N) {
  vec4 lc = u_lights[li * 4 + 3];
  if (lc.z < 0.0) return 1.0;
  int ti = int(lc.z);
  if (lc.w > 1.5) {
    vec3 d = p - u_lights[li * 4].xyz;
    vec3 ad = abs(d);
    int face = 0;
    if (ad.x >= ad.y && ad.x >= ad.z) {
      face = d.x >= 0.0 ? 0 : 1;
    } else if (ad.y >= ad.x && ad.y >= ad.z) {
      face = d.y >= 0.0 ? 2 : 3;
    } else {
      face = d.z >= 0.0 ? 4 : 5;
    }
    ti += face;
  }
  vec4 tileMeta = u_shadowMeta[ti];
  float offset = tileMeta.y;
  if (tileMeta.z > 0.5) offset *= length(u_lights[li * 4].xyz - p);
  vec4 lp = u_shadowMatrices[ti] * vec4(p + N * offset, 1.0);
  if (lp.w <= 0.0) return 1.0;
  vec3 local = lp.xyz / lp.w * 0.5 + 0.5;
  if (any(lessThan(local, vec3(0.0))) || any(greaterThan(local, vec3(1.0)))) return 1.0;
  vec4 rect = u_shadowRects[ti];
  vec2 texel = u_shadowParams.xy;
  vec2 uvMin = rect.xy + texel * 0.5;
  vec2 uvMax = rect.xy + rect.zw - texel * 0.5;
  vec2 baseUV = rect.xy + local.xy * rect.zw;
  float dref = local.z - tileMeta.x;
  int r = u_shadowFilter < 0.5 ? 0 : (u_shadowFilter < 1.5 ? 1 : 2);
  float sum = 0.0;
  float n = 0.0;
  for (int ox = -2; ox <= 2; ox++) {
    for (int oy = -2; oy <= 2; oy++) {
      if (abs(ox) > r || abs(oy) > r) continue;
      vec2 tapUV = clamp(baseUV + vec2(float(ox), float(oy)) * texel, uvMin, uvMax);
      sum += texture(u_shadowMap, vec3(tapUV, dref));
      n += 1.0;
    }
  }
  return mix(1.0 - tileMeta.w, 1.0, sum / n);
}`;

// ---- Shading models (WGSL & GLSL 300 es) ----
//
// Each model is a standalone object, so a bundler keeps only the models an app uses.
// The material factories register their model when called. PBR is always available.

/** Fragment-shader code for one shading model. Register custom ones with `useShadingModel`. */
export interface ShadingModelDef {
	readonly name: ShadingModel;
	/** Samples the shadow map when the material receives shadows. */
	readonly lit: boolean;
	/** Can sample a metallic-roughness texture. */
	readonly metallicRoughness: boolean;
	readonly wgsl: (graph: MaterialGraph, shadowBlock: string) => string;
	readonly glsl: (graph: MaterialGraph, shadowBlock: string) => string;
}

function mrWGSL(graph: MaterialGraph): string {
	const hasMRTex = graph.hasMetallicRoughnessTexture === true;
	return `  var metallic = ${emitExpr(graph.metallic, 'wgsl')};
  var roughness = ${emitExpr(graph.roughness, 'wgsl')};
  ${hasMRTex ? 'let mrSample = textureSample(mrTex, mrSampler, in.uv);\n  roughness = clamp(roughness * mrSample.g, 0.04, 1.0);\n  metallic = clamp(metallic * mrSample.b, 0.0, 1.0);' : ''}`;
}

function mrGLSL(graph: MaterialGraph): string {
	const hasMRTex = graph.hasMetallicRoughnessTexture === true;
	return `  float metallic = ${emitExpr(graph.metallic, 'glsl')};
  float roughness = ${emitExpr(graph.roughness, 'glsl')};
  ${hasMRTex ? 'vec4 mrSample = texture(u_mrTex, v_uv);\n  roughness = clamp(roughness * mrSample.g, 0.04, 1.0);\n  metallic = clamp(metallic * mrSample.b, 0.0, 1.0);' : ''}`;
}

// Opens the per-light loop. Inside it: `L` (unit vector toward the light), `lightColor`
// (color × intensity), `atten` (distance falloff × spot cone × per-light shadow) and `radiance`.
const LOOP_W = `  for (var li = 0u; li < u32(frame.lightCount); li = li + 1u) {
    let ls = lightSample(li, in.worldPos);
    let L = ls.xyz;
    let lightColor = frame.lights[li * 4u + 2u].rgb;
    let atten = ls.w * shadowFactor(li, in.worldPos, N);
    let radiance = lightColor * atten;`;

const LOOP_G = `  for (int li = 0; li < ${MAX_LIGHTS}; li++) {
    if (float(li) >= u_lightCount) break;
    vec4 ls = lightSample(li, v_worldPos);
    vec3 L = ls.xyz;
    vec3 lightColor = u_lights[li * 4 + 2].rgb;
    float atten = ls.w * shadowFactor(li, v_worldPos, N);
    vec3 radiance = lightColor * atten;`;

/** Cook-Torrance GGX metallic-roughness PBR. Always available. */
export const pbrShading: ShadingModelDef = {
	name: 'pbr',
	lit: true,
	metallicRoughness: true,
	wgsl: (graph, shadowBlock) => `${mrWGSL(graph)}
  let N = normalize(in.normal);
  let V = normalize(frame.cameraPos - in.worldPos);
${shadowBlock}
  let ndv = max(dot(N, V), 0.001);
  let a = roughness * roughness;
  let a2 = max(a * a, 0.0001);
  let k = (roughness + 1.0) * (roughness + 1.0) * 0.125;
  let F0 = mix(vec3f(0.04, 0.04, 0.04), albedo.rgb, metallic);
  var direct = vec3f(0.0);
${LOOP_W}
    let H = normalize(V + L);
    let ndl = max(dot(N, L), 0.0);
    let ndh = max(dot(N, H), 0.0);
    let vdh = max(dot(V, H), 0.0);
    let denom = ndh * ndh * (a2 - 1.0) + 1.0;
    let D = a2 / (3.14159265 * denom * denom);
    let G = (ndv / (ndv * (1.0 - k) + k)) * (ndl / (ndl * (1.0 - k) + k));
    let F = F0 + (vec3f(1.0) - F0) * pow(1.0 - vdh, 5.0);
    let kD = (vec3f(1.0) - F) * (1.0 - metallic);
    let spec = (D * G * F) / max(4.0 * ndv * ndl, 0.001);
    direct = direct + (kD * albedo.rgb / 3.14159265 + spec) * radiance * ndl;
  }
  let hdr = albedo.rgb * ambientAt(N) + direct + mat.u_emissive;
  return vec4f(pow(acesToneMap(hdr), vec3f(1.0 / 2.2)), albedo.a);`,
	glsl: (graph, shadowBlock) => `${mrGLSL(graph)}
  vec3 N = normalize(v_normal);
  vec3 V = normalize(u_cameraPos - v_worldPos);
${shadowBlock}
  float ndv = max(dot(N, V), 0.001);
  float a = roughness * roughness;
  float a2 = max(a * a, 0.0001);
  float k = (roughness + 1.0) * (roughness + 1.0) * 0.125;
  vec3 F0 = mix(vec3(0.04), albedo.rgb, metallic);
  vec3 direct = vec3(0.0);
${LOOP_G}
    vec3 H = normalize(V + L);
    float ndl = max(dot(N, L), 0.0);
    float ndh = max(dot(N, H), 0.0);
    float vdh = max(dot(V, H), 0.0);
    float denom = ndh * ndh * (a2 - 1.0) + 1.0;
    float D = a2 / (3.14159265 * denom * denom);
    float G = (ndv / (ndv * (1.0 - k) + k)) * (ndl / (ndl * (1.0 - k) + k));
    vec3 F = F0 + (vec3(1.0) - F0) * pow(1.0 - vdh, 5.0);
    vec3 kD = (vec3(1.0) - F) * (1.0 - metallic);
    vec3 spec = (D * G * F) / max(4.0 * ndv * ndl, 0.001);
    direct += (kD * albedo.rgb / 3.14159265 + spec) * radiance * ndl;
  }
  vec3 hdr = albedo.rgb * ambientAt(N) + direct + u_emissive;
  fragColor = vec4(pow(acesToneMap(hdr), vec3(1.0 / 2.2)), albedo.a);`,
};

/** Unlit color: ignores every light. */
export const unlitShading: ShadingModelDef = {
	name: 'unlit',
	lit: false,
	metallicRoughness: false,
	wgsl: () => `  let hdr = albedo.rgb + mat.u_emissive;
  return vec4f(pow(acesToneMap(hdr), vec3f(1.0 / 2.2)), albedo.a);`,
	glsl: () => `  vec3 hdr = albedo.rgb + u_emissive;
  fragColor = vec4(pow(acesToneMap(hdr), vec3(1.0 / 2.2)), albedo.a);`,
};

/** Lambert: diffuse only. */
export const lambertShading: ShadingModelDef = {
	name: 'lambert',
	lit: true,
	metallicRoughness: false,
	wgsl: (_graph, shadowBlock) => `  let N = normalize(in.normal);
${shadowBlock}
  var direct = vec3f(0.0);
${LOOP_W}
    direct = direct + albedo.rgb / 3.14159265 * radiance * max(dot(N, L), 0.0);
  }
  let hdr = albedo.rgb * ambientAt(N) + direct + mat.u_emissive;
  return vec4f(pow(acesToneMap(hdr), vec3f(1.0 / 2.2)), albedo.a);`,
	glsl: (_graph, shadowBlock) => `  vec3 N = normalize(v_normal);
${shadowBlock}
  vec3 direct = vec3(0.0);
${LOOP_G}
    direct += albedo.rgb / 3.14159265 * radiance * max(dot(N, L), 0.0);
  }
  vec3 hdr = albedo.rgb * ambientAt(N) + direct + u_emissive;
  fragColor = vec4(pow(acesToneMap(hdr), vec3(1.0 / 2.2)), albedo.a);`,
};

/** Energy-normalized Blinn-Phong. */
export const phongShading: ShadingModelDef = {
	name: 'phong',
	lit: true,
	metallicRoughness: false,
	wgsl: (_graph, shadowBlock) => `  let N = normalize(in.normal);
  let V = normalize(frame.cameraPos - in.worldPos);
${shadowBlock}
  let shininess = max(mat.u_shininess, 1.0);
  let normSpec = (shininess + 8.0) / 25.1327412;
  var direct = vec3f(0.0);
${LOOP_W}
    let H = normalize(V + L);
    let ndl = max(dot(N, L), 0.0);
    let spec = mat.u_specularColor * normSpec * pow(max(dot(N, H), 0.0), shininess);
    direct = direct + (albedo.rgb / 3.14159265 + spec) * radiance * ndl;
  }
  let hdr = albedo.rgb * ambientAt(N) + direct + mat.u_emissive;
  return vec4f(pow(acesToneMap(hdr), vec3f(1.0 / 2.2)), albedo.a);`,
	glsl: (_graph, shadowBlock) => `  vec3 N = normalize(v_normal);
  vec3 V = normalize(u_cameraPos - v_worldPos);
${shadowBlock}
  float shininess = max(u_shininess, 1.0);
  float normSpec = (shininess + 8.0) / 25.1327412;
  vec3 direct = vec3(0.0);
${LOOP_G}
    vec3 H = normalize(V + L);
    float ndl = max(dot(N, L), 0.0);
    vec3 spec = u_specularColor * normSpec * pow(max(dot(N, H), 0.0), shininess);
    direct += (albedo.rgb / 3.14159265 + spec) * radiance * ndl;
  }
  vec3 hdr = albedo.rgb * ambientAt(N) + direct + u_emissive;
  fragColor = vec4(pow(acesToneMap(hdr), vec3(1.0 / 2.2)), albedo.a);`,
};

/** Cel shading: each light's diffuse term (including falloff and shadow) snaps to `toonSteps` bands, plus a Fresnel rim. */
export const toonShading: ShadingModelDef = {
	name: 'toon',
	lit: true,
	metallicRoughness: false,
	wgsl: (_graph, shadowBlock) => `  let N = normalize(in.normal);
  let V = normalize(frame.cameraPos - in.worldPos);
${shadowBlock}
  let steps = max(mat.u_toonSteps, 2.0);
  let rim = pow(1.0 - max(dot(N, V), 0.001), 3.0) * mat.u_rimStrength;
  var direct = vec3f(0.0);
${LOOP_W}
    let band = floor(max(dot(N, L), 0.0) * atten * steps + 0.5) / steps;
    direct = direct + albedo.rgb * band * lightColor + mat.u_specularColor * rim * radiance;
  }
  let hdr = albedo.rgb * ambientAt(N) + direct + mat.u_emissive;
  return vec4f(pow(acesToneMap(hdr), vec3f(1.0 / 2.2)), albedo.a);`,
	glsl: (_graph, shadowBlock) => `  vec3 N = normalize(v_normal);
  vec3 V = normalize(u_cameraPos - v_worldPos);
${shadowBlock}
  float steps = max(u_toonSteps, 2.0);
  float rim = pow(1.0 - max(dot(N, V), 0.001), 3.0) * u_rimStrength;
  vec3 direct = vec3(0.0);
${LOOP_G}
    float band = floor(max(dot(N, L), 0.0) * atten * steps + 0.5) / steps;
    direct += albedo.rgb * band * lightColor + u_specularColor * rim * radiance;
  }
  vec3 hdr = albedo.rgb * ambientAt(N) + direct + u_emissive;
  fragColor = vec4(pow(acesToneMap(hdr), vec3(1.0 / 2.2)), albedo.a);`,
};

/** PBR plus clearcoat, sheen, IOR and approximate transmission and iridescence. */
export const physicalShading: ShadingModelDef = {
	name: 'physical',
	lit: true,
	metallicRoughness: true,
	wgsl: (graph, shadowBlock) => `${mrWGSL(graph)}
  let N = normalize(in.normal);
  let V = normalize(frame.cameraPos - in.worldPos);
${shadowBlock}
  let ndv = max(dot(N, V), 0.001);
  let a = roughness * roughness;
  let a2 = max(a * a, 0.0001);
  let k = (roughness + 1.0) * (roughness + 1.0) * 0.125;
  let iorRatio = (mat.u_ior - 1.0) / (mat.u_ior + 1.0);
  let F0 = mix(vec3f(iorRatio * iorRatio), albedo.rgb, metallic);
  let iriPhase = (1.0 - ndv) * 6.2831853 * mat.u_iridescenceIOR;
  let iriTint = vec3f(0.5) + vec3f(0.5) * cos(vec3f(iriPhase, iriPhase + 2.094395, iriPhase + 4.18879));
  let transWeight = mat.u_transmission * (1.0 - metallic);
  let ccR = clamp(mat.u_clearcoatRoughness, 0.04, 1.0);
  let ccA2 = max(ccR * ccR * ccR * ccR, 0.0001);
  let sheenLobe = mat.u_sheen * mat.u_sheenColor * pow(1.0 - ndv, mix(5.0, 1.5, mat.u_sheenRoughness));
  var direct = vec3f(0.0);
${LOOP_W}
    let H = normalize(V + L);
    let ndl = max(dot(N, L), 0.0);
    let ndh = max(dot(N, H), 0.0);
    let vdh = max(dot(V, H), 0.0);
    let denom = ndh * ndh * (a2 - 1.0) + 1.0;
    let D = a2 / (3.14159265 * denom * denom);
    let G = (ndv / (ndv * (1.0 - k) + k)) * (ndl / (ndl * (1.0 - k) + k));
    var F = F0 + (vec3f(1.0) - F0) * pow(1.0 - vdh, 5.0);
    F = mix(F, F * (vec3f(0.5) + iriTint), mat.u_iridescence);
    let kD = (vec3f(1.0) - F) * (1.0 - metallic) * (1.0 - transWeight);
    let spec = (D * G * F) / max(4.0 * ndv * ndl, 0.001);
    let ccDenom = ndh * ndh * (ccA2 - 1.0) + 1.0;
    let ccD = ccA2 / (3.14159265 * ccDenom * ccDenom);
    let ccF = 0.04 + 0.96 * pow(1.0 - vdh, 5.0);
    let ccSpec = mat.u_clearcoat * (ccD * ccF) / max(4.0 * ndv * ndl, 0.05);
    let layer = (kD * albedo.rgb / 3.14159265 + spec) * (1.0 - mat.u_clearcoat * ccF) + vec3f(ccSpec) + sheenLobe / 3.14159265;
    direct = direct + layer * radiance * ndl;
  }
  let Fv = F0 + (vec3f(1.0) - F0) * pow(1.0 - ndv, 5.0);
  let hdr = albedo.rgb * ambientAt(N) * (1.0 - transWeight * 0.7) + direct + mat.u_emissive;
  let outAlpha = albedo.a * mix(1.0, max(Fv.r, 0.1), transWeight);
  return vec4f(pow(acesToneMap(hdr), vec3f(1.0 / 2.2)), outAlpha);`,
	glsl: (graph, shadowBlock) => `${mrGLSL(graph)}
  vec3 N = normalize(v_normal);
  vec3 V = normalize(u_cameraPos - v_worldPos);
${shadowBlock}
  float ndv = max(dot(N, V), 0.001);
  float a = roughness * roughness;
  float a2 = max(a * a, 0.0001);
  float k = (roughness + 1.0) * (roughness + 1.0) * 0.125;
  float iorRatio = (u_ior - 1.0) / (u_ior + 1.0);
  vec3 F0 = mix(vec3(iorRatio * iorRatio), albedo.rgb, metallic);
  float iriPhase = (1.0 - ndv) * 6.2831853 * u_iridescenceIOR;
  vec3 iriTint = vec3(0.5) + vec3(0.5) * cos(vec3(iriPhase, iriPhase + 2.094395, iriPhase + 4.18879));
  float transWeight = u_transmission * (1.0 - metallic);
  float ccR = clamp(u_clearcoatRoughness, 0.04, 1.0);
  float ccA2 = max(ccR * ccR * ccR * ccR, 0.0001);
  vec3 sheenLobe = u_sheen * u_sheenColor * pow(1.0 - ndv, mix(5.0, 1.5, u_sheenRoughness));
  vec3 direct = vec3(0.0);
${LOOP_G}
    vec3 H = normalize(V + L);
    float ndl = max(dot(N, L), 0.0);
    float ndh = max(dot(N, H), 0.0);
    float vdh = max(dot(V, H), 0.0);
    float denom = ndh * ndh * (a2 - 1.0) + 1.0;
    float D = a2 / (3.14159265 * denom * denom);
    float G = (ndv / (ndv * (1.0 - k) + k)) * (ndl / (ndl * (1.0 - k) + k));
    vec3 F = F0 + (vec3(1.0) - F0) * pow(1.0 - vdh, 5.0);
    F = mix(F, F * (vec3(0.5) + iriTint), u_iridescence);
    vec3 kD = (vec3(1.0) - F) * (1.0 - metallic) * (1.0 - transWeight);
    vec3 spec = (D * G * F) / max(4.0 * ndv * ndl, 0.001);
    float ccDenom = ndh * ndh * (ccA2 - 1.0) + 1.0;
    float ccD = ccA2 / (3.14159265 * ccDenom * ccDenom);
    float ccF = 0.04 + 0.96 * pow(1.0 - vdh, 5.0);
    float ccSpec = u_clearcoat * (ccD * ccF) / max(4.0 * ndv * ndl, 0.05);
    vec3 layer = (kD * albedo.rgb / 3.14159265 + spec) * (1.0 - u_clearcoat * ccF) + vec3(ccSpec) + sheenLobe / 3.14159265;
    direct += layer * radiance * ndl;
  }
  vec3 Fv = F0 + (vec3(1.0) - F0) * pow(1.0 - ndv, 5.0);
  vec3 hdr = albedo.rgb * ambientAt(N) * (1.0 - transWeight * 0.7) + direct + u_emissive;
  float outAlpha = albedo.a * mix(1.0, max(Fv.r, 0.1), transWeight);
  fragColor = vec4(pow(acesToneMap(hdr), vec3(1.0 / 2.2)), outAlpha);`,
};

export const customShading: ShadingModelDef = {
	name: 'custom',
	lit: false,
	metallicRoughness: false,
	wgsl: (graph, _shadowBlock) => {
		const expr = graph.customColor ? emitExpr(graph.customColor, 'wgsl') : 'albedo';
		return `  return ${expr};`;
	},
	glsl: (graph, _shadowBlock) => {
		const expr = graph.customColor ? emitExpr(graph.customColor, 'glsl') : 'albedo';
		return `  fragColor = ${expr};`;
	},
};

let shadingModels: Map<ShadingModel, ShadingModelDef> | undefined;

/** Makes a shading model available to the compiler and renderer. The material factories call this for you. */
export function useShadingModel(def: ShadingModelDef): void {
	(shadingModels ??= new Map()).set(def.name, def);
}

/** Returns the registered definition for a shading model, or throws if it was never loaded. */
export function getShadingModel(name: ShadingModel): ShadingModelDef {
	if (name === 'pbr') return pbrShading;
	const def = shadingModels?.get(name);
	if (def === undefined) {
		throw new Error(
			`ather3d: shading model "${name}" is not loaded. Create the material with its factory (for example ${name}Material() from ather3d/core), or call useShadingModel(${name}Shading) from ather3d/shading first.`,
		);
	}
	return def;
}

/**
 * Compiles a typed `MaterialGraph` AST purely to WGSL for any shading model
 * (`unlit`, `lambert`, `phong`, `toon`, `pbr`, `physical`, or `custom` AST),
 * sharing one vertex shader, 128-byte `MaterialUniforms`, 3x3 PCF shadows, and ACES tone mapping.
 */
export function compileToWGSL(graph: MaterialGraph): string {
	assertMaterialUniforms(graph);

	const def = getShadingModel(graph.shadingModel ?? 'pbr');
	const hasBaseTex = graph.hasBaseColorTexture === true;
	const hasMRTex = graph.hasMetallicRoughnessTexture === true && def.metallicRoughness;
	const alphaMask = graph.alphaMode === 'mask';
	const usesShadows = graph.receiveShadows && def.lit;

	const texBindings = [
		hasBaseTex ? '@group(1) @binding(1) var baseColorTex: texture_2d<f32>;\n@group(1) @binding(2) var baseColorSampler: sampler;' : '',
		hasMRTex ? '@group(1) @binding(3) var mrTex: texture_2d<f32>;\n@group(1) @binding(4) var mrSampler: sampler;' : '',
	].filter(Boolean).join('\n');

	const rawBody = def.wgsl(graph, '');
	const body = usesShadows ? rawBody : rawBody.replaceAll('shadowFactor(li, in.worldPos, N)', '1.0');

	return `${FRAME_WGSL}
struct ObjectUniforms {
  modelMatrix: mat4x4f,
  normalMatrix: mat4x4f,
}
struct MaterialUniforms {
  u_baseColor: vec4f,
  u_metallic: f32,
  u_roughness: f32,
  u_ior: f32,
  u_transmission: f32,
  u_emissive: vec3f,
  u_alphaCutoff: f32,
  u_specularColor: vec3f,
  u_shininess: f32,
  u_sheenColor: vec3f,
  u_sheen: f32,
  u_clearcoat: f32,
  u_clearcoatRoughness: f32,
  u_sheenRoughness: f32,
  u_iridescence: f32,
  u_toonSteps: f32,
  u_rimStrength: f32,
  u_iridescenceIOR: f32,
  u_pad0: f32,
  u_custom0: vec4f,
}
@group(0) @binding(0) var<uniform> frame: FrameUniforms;
${usesShadows ? '@group(0) @binding(1) var shadowMap: texture_depth_2d;\n@group(0) @binding(2) var shadowSampler: sampler_comparison;' : ''}
@group(1) @binding(0) var<uniform> mat: MaterialUniforms;
${texBindings}
@group(2) @binding(0) var<uniform> obj: ObjectUniforms;

struct VSIn {
  @location(0) pos: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) inst0: vec4f,
  @location(4) inst1: vec4f,
  @location(5) inst2: vec4f,
  @location(6) inst3: vec4f,
}
struct VSOut {
  @builtin(position) clipPos: vec4f,
  @location(0) worldPos: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
}

@vertex
fn vs_main(in: VSIn) -> VSOut {
  var out: VSOut;
  let instMat = mat4x4f(in.inst0, in.inst1, in.inst2, in.inst3);
  let worldMat = obj.modelMatrix * instMat;
  let worldP = worldMat * vec4f(in.pos, 1.0);
  out.worldPos = worldP.xyz;
  out.normal = normalize((obj.normalMatrix * (instMat * vec4f(in.normal, 0.0))).xyz);
  out.uv = in.uv;
  out.clipPos = frame.viewProj * worldP;
  return out;
}

fn acesToneMap(x: vec3f) -> vec3f {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3f(0.0), vec3f(1.0));
}

${LIGHT_HELPERS_WGSL}
${usesShadows ? SHADOW_HELPER_WGSL : ''}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4f {
  var albedo = ${emitExpr(graph.baseColor, 'wgsl')};
  ${hasBaseTex ? 'albedo = albedo * textureSample(baseColorTex, baseColorSampler, in.uv);' : ''}
  ${alphaMask ? 'if (albedo.a < mat.u_alphaCutoff) { discard; }' : ''}
${body}
}`;
}

/** Compiles the dedicated depth-only directional shadow pass shader to WGSL. */
export function compileShadowToWGSL(): string {
	return `${FRAME_WGSL}
struct ObjectUniforms {
  modelMatrix: mat4x4f,
  normalMatrix: mat4x4f,
}
@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(2) @binding(0) var<uniform> obj: ObjectUniforms;

struct VSIn {
  @location(0) pos: vec3f,
  @location(3) inst0: vec4f,
  @location(4) inst1: vec4f,
  @location(5) inst2: vec4f,
  @location(6) inst3: vec4f,
}

@vertex
fn vs_shadow(in: VSIn) -> @builtin(position) vec4f {
  let instMat = mat4x4f(in.inst0, in.inst1, in.inst2, in.inst3);
  return frame.lightViewProj * (obj.modelMatrix * (instMat * vec4f(in.pos, 1.0)));
}`;
}

/** Compiles the exact same typed `MaterialGraph` AST to GLSL 300 es for every shading model. */
export function compileToGLSL300(graph: MaterialGraph): { vertex: string; fragment: string } {
	assertMaterialUniforms(graph);

	const def = getShadingModel(graph.shadingModel ?? 'pbr');
	const hasBaseTex = graph.hasBaseColorTexture === true;
	const hasMRTex = graph.hasMetallicRoughnessTexture === true && def.metallicRoughness;
	const alphaMask = graph.alphaMode === 'mask';
	const usesShadows = graph.receiveShadows && def.lit;

	const vertex = `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec4 a_inst0;
layout(location = 4) in vec4 a_inst1;
layout(location = 5) in vec4 a_inst2;
layout(location = 6) in vec4 a_inst3;
uniform mat4 u_viewProj;
uniform mat4 u_modelMatrix;
uniform mat4 u_normalMatrix;
out vec3 v_worldPos;
out vec3 v_normal;
out vec2 v_uv;
void main() {
  mat4 instMat = mat4(a_inst0, a_inst1, a_inst2, a_inst3);
  vec4 worldP = u_modelMatrix * (instMat * vec4(a_pos, 1.0));
  v_worldPos = worldP.xyz;
  v_normal = normalize((u_normalMatrix * (instMat * vec4(a_normal, 0.0))).xyz);
  v_uv = a_uv;
  gl_Position = u_viewProj * worldP;
}`;

	const rawBody = def.glsl(graph, '');
	const body = usesShadows ? rawBody : rawBody.replaceAll('shadowFactor(li, v_worldPos, N)', '1.0');

	const fragment = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 v_worldPos;
in vec3 v_normal;
in vec2 v_uv;
${FRAME_GLSL}
uniform vec4 u_baseColor;
uniform float u_metallic;
uniform float u_roughness;
uniform float u_ior;
uniform float u_transmission;
uniform vec3 u_emissive;
uniform float u_alphaCutoff;
uniform vec3 u_specularColor;
uniform float u_shininess;
uniform vec3 u_sheenColor;
uniform float u_sheen;
uniform float u_clearcoat;
uniform float u_clearcoatRoughness;
uniform float u_sheenRoughness;
uniform float u_iridescence;
uniform float u_toonSteps;
uniform float u_rimStrength;
uniform float u_iridescenceIOR;
uniform vec4 u_custom0;
${usesShadows ? 'uniform sampler2DShadow u_shadowMap;' : ''}
${hasBaseTex ? 'uniform sampler2D u_baseColorTex;' : ''}
${hasMRTex ? 'uniform sampler2D u_mrTex;' : ''}
out vec4 fragColor;
vec3 acesToneMap(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
${LIGHT_HELPERS_GLSL}
${usesShadows ? SHADOW_HELPER_GLSL : ''}
void main() {
  vec4 albedo = ${emitExpr(graph.baseColor, 'glsl')};
  ${hasBaseTex ? 'albedo *= texture(u_baseColorTex, v_uv);' : ''}
  ${alphaMask ? 'if (albedo.a < u_alphaCutoff) discard;' : ''}
${body}
}`;

	return { vertex, fragment };
}

/** Compiles the dedicated depth-only directional shadow pass shader to GLSL 300 es. */
export function compileShadowToGLSL300(): { vertex: string; fragment: string } {
	return {
		vertex: `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
layout(location = 3) in vec4 a_inst0;
layout(location = 4) in vec4 a_inst1;
layout(location = 5) in vec4 a_inst2;
layout(location = 6) in vec4 a_inst3;
uniform mat4 u_lightViewProj;
uniform mat4 u_modelMatrix;
void main() {
  mat4 instMat = mat4(a_inst0, a_inst1, a_inst2, a_inst3);
  gl_Position = u_lightViewProj * (u_modelMatrix * (instMat * vec4(a_pos, 1.0)));
}`,
		fragment: `#version 300 es
precision highp float;
void main() {}`,
	};
}
