import {
	computeAABBFromPositions,
	createMat4,
	composeInstanceMatrices,
	decomposeTRS,
	type Quat,
	type Vec3,
} from '../math/index.ts';
import {
	SceneNode,
	unlitMaterial,
	type GeometryData,
	type LightAttachment,
	type MaterialData,
	type MorphTarget,
	type ResourceHandle,
	type SceneGraph,
	type SkeletonData,
	type TextureData,
	type TextureFilter,
	type TextureTransform,
	type TextureWrap,
} from '../core/index.ts';
import type { MaterialTextureSlot } from '../shading/index.ts';
import { useMeshDeformation, type AnimationClip, type InterpolationMode, type KeyframeTrack, type NodeTrackPath } from '../animation/index.ts';
import { loadRefraction, registerMaterial, registerPrimitives, uploadGeometry, uploadTexture, type Renderer } from '../renderer/index.ts';
import { decodeImageFile } from '../renderer/decode.ts';
import { isCompressedFormat, type CompressedTextureFormat } from '../hal/index.ts';
import type { KTX2Info } from './ktx2.ts';
import type { MeshoptFilter, MeshoptMode } from './meshopt.ts';
import {
	extensionMaterial,
	extractTextureTransform,
	uvSetsOf,
	type GLTFMaterialExtensions,
	type GLTFTextureColorSpace,
	type GLTFTextureInfo,
} from './materials.ts';

export type { KTX2Info } from './ktx2.ts';
export { exportGLB, type ExportGLBOptions } from './export.ts';
export { createKTX2Video, type KTX2Video, type KTX2VideoOptions } from './ktx2-video.ts';
export { createBasisTranscoder, createDracoDecoder, type BasisTranscoder, type DecoderOptions, type DracoDecoder } from './decoders.ts';

/** What the loader asks `decodeDraco` for: one entry per glTF attribute (`POSITION`, `NORMAL`, ...). */
export interface DracoAttributeRequest {
	/** The attribute's unique id in the Draco data. */
	readonly id: number;
	/** The array type the glTF accessor declares; return the attribute as this type. */
	readonly type: 'Float32Array' | 'Int8Array' | 'Uint8Array' | 'Int16Array' | 'Uint16Array' | 'Uint32Array';
	/** Components per vertex (3 for `POSITION`, 2 for `TEXCOORD_0`, ...). */
	readonly itemSize: number;
}

/** A decoded Draco mesh: the triangle indices and each requested attribute, keyed like the request. */
export interface DracoMeshData {
	readonly indices?: Uint16Array | Uint32Array;
	readonly attributes: Readonly<Record<string, Float32Array | Int8Array | Uint8Array | Int16Array | Uint16Array | Uint32Array>>;
}

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

export interface ParsedGLB {
	readonly version: number;
	readonly json: Record<string, unknown>;
	readonly binaryChunk: Uint8Array;
}

export interface LoadGLTFOptions {
	readonly signal?: AbortSignal;
	readonly castShadow?: boolean;
	readonly receiveShadow?: boolean;
	readonly decodeImage?: (bytes: Uint8Array, mimeType: string) => Promise<TextureData> | TextureData;
	/**
	 * URL of the `.gltf` file itself. Relative image URIs are resolved against it (glTF 2.0 §2.8);
	 * without it they are passed through unchanged, so `fetch` resolves them against the page.
	 */
	readonly baseUri?: string | URL;
	/** Optional loader for external `.gltf` images, given the resolved URI (defaults to `fetch`). */
	readonly loadUri?: (uri: string, signal?: AbortSignal) => Promise<Uint8Array>;
	/**
	 * Called for each part of the file the loader approximates or skips, such as an unsupported
	 * optional extension. Defaults to `console.warn`. The messages are also in `warnings` on the result.
	 */
	readonly onWarning?: (message: string) => void;
	/** Load the file's `KHR_lights_punctual` lights (default `true`). */
	readonly lights?: boolean;
	/**
	 * Decodes `KHR_draco_mesh_compression` data instead of ather3d's own decoder, which loads when a file needs it and
	 * runs on the calling thread: `createDracoDecoder()` decodes in Web Workers.
	 */
	readonly decodeDraco?: (data: Uint8Array, attributes: Readonly<Record<string, DracoAttributeRequest>>) => Promise<DracoMeshData> | DracoMeshData;
	/**
	 * Transcodes `KHR_texture_basisu` (KTX2) textures instead of ather3d's own transcoder, which loads when a file needs
	 * it and runs on the calling thread: `createBasisTranscoder()` transcodes in Web Workers. `formats` lists the
	 * compressed formats the device can sample, best first; return one of them with its `mipmaps`, or `rgba8unorm`
	 * texels when the list is empty.
	 */
	readonly transcodeBasis?: (ktx2: Uint8Array, info: KTX2Info, formats: readonly CompressedTextureFormat[]) => Promise<TextureData> | TextureData;
}

export interface LoadedGLTFScene extends Disposable {
	readonly root: SceneNode;
	readonly geometries: readonly ResourceHandle<GeometryData>[];
	readonly materials: readonly ResourceHandle<MaterialData>[];
	readonly textures: readonly ResourceHandle<TextureData>[];
	readonly skins: readonly SkeletonData[];
	readonly animations: readonly AnimationClip[];
	/**
	 * Nodes carrying the file's `KHR_lights_punctual` lights. They don't cast shadows (glTF has no
	 * shadow setting); attach a copy with `castShadow: true` to change that.
	 */
	readonly lights: readonly SceneNode[];
	/** Nodes carrying the file's cameras: pass one to `renderer.render()`. They are as wide as the canvas makes them, and one without a far end sees 10,000 times as far as its near one. */
	readonly cameras: readonly SceneNode[];
	/** What the loader approximated or skipped, in order (see `LoadGLTFOptions.onWarning`). */
	readonly warnings: readonly string[];
	dispose(): void;
}

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

function checkAborted(signal?: AbortSignal): void {
	if (signal?.aborted) {
		throw signal.reason ?? new DOMException('glTF load aborted', 'AbortError');
	}
}

/**
 * Zero-dependency binary glTF 2.0 (`.glb`) container parser supporting `AbortSignal`.
 */
export function parseGLB(buffer: ArrayBuffer, signal?: AbortSignal): ParsedGLB {
	checkAborted(signal);
	if (buffer.byteLength < 12) {
		throw new Error('ather3d/gltf: buffer too small to be a valid GLB header');
	}
	const view = new DataView(buffer);
	const magic = view.getUint32(0, true);
	if (magic !== GLB_MAGIC) {
		throw new Error(`ather3d/gltf: invalid GLB magic 0x${magic.toString(16)}`);
	}
	const version = view.getUint32(4, true);
	if (version !== 2) {
		throw new Error(`ather3d/gltf: unsupported GLB version ${version}`);
	}
	const totalLength = view.getUint32(8, true);
	if (totalLength > buffer.byteLength) {
		throw new Error('ather3d/gltf: truncated GLB payload');
	}

	let offset = 12;
	let json: Record<string, unknown> = {};
	let binaryChunk = new Uint8Array(0);

	while (offset + 8 <= totalLength) {
		checkAborted(signal);
		const chunkLength = view.getUint32(offset, true);
		const chunkType = view.getUint32(offset + 4, true);
		offset += 8;
		if (offset + chunkLength > totalLength) {
			throw new Error('ather3d/gltf: chunk extends past end of GLB');
		}
		const bytes = new Uint8Array(buffer, offset, chunkLength);
		if (chunkType === CHUNK_JSON) {
			json = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
		} else if (chunkType === CHUNK_BIN) {
			binaryChunk = bytes;
		}
		offset += chunkLength;
	}

	return { version, json, binaryChunk };
}

interface GLTFMeshoptBufferView {
	readonly buffer: number;
	readonly byteOffset?: number;
	readonly byteLength: number;
	readonly byteStride: number;
	readonly count: number;
	readonly mode: MeshoptMode;
	readonly filter?: MeshoptFilter;
}

interface GLTFBufferView {
	readonly buffer: number;
	readonly byteOffset?: number;
	readonly byteLength: number;
	readonly byteStride?: number;
	readonly extensions?: {
		readonly EXT_meshopt_compression?: GLTFMeshoptBufferView;
		readonly KHR_meshopt_compression?: GLTFMeshoptBufferView;
	};
}

interface GLTFAccessor {
	readonly bufferView?: number;
	readonly byteOffset?: number;
	readonly componentType: number;
	readonly normalized?: boolean;
	readonly count: number;
	readonly type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4' | 'MAT4';
	readonly sparse?: {
		readonly count: number;
		readonly indices: { readonly bufferView: number; readonly byteOffset?: number; readonly componentType: number };
		readonly values: { readonly bufferView: number; readonly byteOffset?: number };
	};
}

interface GLTFSampler {
	readonly magFilter?: number;
	readonly minFilter?: number;
	readonly wrapS?: number;
	readonly wrapT?: number;
}

interface GLTFImage {
	readonly bufferView?: number;
	readonly mimeType?: string;
	readonly uri?: string;
}

interface GLTFTexture {
	readonly source?: number;
	readonly sampler?: number;
	readonly extensions?: { readonly [K in 'KHR_texture_basisu' | 'EXT_texture_webp' | 'EXT_texture_avif']?: { readonly source: number } };
}

interface GLTFMaterial {
	readonly name?: string;
	readonly doubleSided?: boolean;
	readonly alphaMode?: 'OPAQUE' | 'MASK' | 'BLEND';
	readonly alphaCutoff?: number;
	readonly emissiveFactor?: [number, number, number];
	readonly normalTexture?: GLTFTextureInfo;
	readonly occlusionTexture?: GLTFTextureInfo;
	readonly emissiveTexture?: GLTFTextureInfo;
	readonly pbrMetallicRoughness?: {
		readonly baseColorFactor?: [number, number, number, number];
		readonly metallicFactor?: number;
		readonly roughnessFactor?: number;
		readonly baseColorTexture?: GLTFTextureInfo;
		readonly metallicRoughnessTexture?: GLTFTextureInfo;
	};
	readonly extensions?: GLTFMaterialExtensions & { readonly [name: string]: object | undefined };
}

type RGB = [number, number, number];

/** Extensions that move a material onto the `physical` shading model. */
const PHYSICAL_EXTENSIONS = [
	'KHR_materials_clearcoat',
	'KHR_materials_sheen',
	'KHR_materials_ior',
	'KHR_materials_transmission',
	'KHR_materials_specular',
	'KHR_materials_iridescence',
	'KHR_materials_volume',
	'KHR_materials_anisotropy',
	'KHR_materials_dispersion',
] as const;

interface GLTFPrimitive {
	readonly attributes: Record<string, number>;
	readonly indices?: number;
	readonly material?: number;
	readonly mode?: number;
	readonly targets?: readonly Record<string, number>[];
	readonly extensions?: { readonly KHR_draco_mesh_compression?: { readonly bufferView: number; readonly attributes: Record<string, number> } };
}

interface GLTFMesh {
	readonly name?: string;
	readonly primitives: readonly GLTFPrimitive[];
	readonly weights?: readonly number[];
	/** Morph target names, as exporters (Blender, three.js) write them. */
	readonly extras?: { readonly targetNames?: readonly unknown[] };
}

interface GLTFNode {
	readonly name?: string;
	readonly mesh?: number;
	readonly camera?: number;
	readonly skin?: number;
	readonly weights?: readonly number[];
	readonly children?: readonly number[];
	readonly translation?: [number, number, number];
	readonly rotation?: [number, number, number, number];
	readonly scale?: [number, number, number];
	readonly matrix?: readonly number[];
	readonly extras?: Record<string, unknown>;
	readonly extensions?: {
		readonly KHR_lights_punctual?: { readonly light: number };
		readonly EXT_mesh_gpu_instancing?: { readonly attributes: Readonly<Record<string, number>> };
	};
}

/** `KHR_lights_punctual` light: intensity in lux (directional) or candela (point, spot), shining along local -Z. */
interface GLTFLight {
	readonly name?: string;
	readonly type: 'directional' | 'point' | 'spot';
	readonly color?: [number, number, number];
	readonly intensity?: number;
	readonly range?: number;
	readonly spot?: { readonly innerConeAngle?: number; readonly outerConeAngle?: number };
}

interface GLTFCamera {
	readonly perspective?: { readonly yfov: number; readonly znear: number; readonly zfar?: number };
	readonly orthographic?: { readonly ymag: number; readonly znear: number; readonly zfar: number };
}

interface GLTFSkin {
	readonly name?: string;
	readonly inverseBindMatrices?: number;
	readonly skeleton?: number;
	readonly joints: readonly number[];
}

interface GLTFAnimationSampler {
	readonly input: number;
	readonly output: number;
	readonly interpolation?: InterpolationMode;
}

interface GLTFAnimationChannel {
	readonly sampler: number;
	readonly target: {
		readonly node?: number;
		readonly path: string;
	};
}

interface GLTFAnimation {
	readonly name?: string;
	readonly channels: readonly GLTFAnimationChannel[];
	readonly samplers: readonly GLTFAnimationSampler[];
}

interface GLTFDocument {
	readonly scene?: number;
	readonly scenes?: readonly { readonly nodes?: readonly number[] }[];
	readonly nodes?: readonly GLTFNode[];
	readonly meshes?: readonly GLTFMesh[];
	readonly materials?: readonly GLTFMaterial[];
	readonly textures?: readonly GLTFTexture[];
	readonly images?: readonly GLTFImage[];
	readonly samplers?: readonly GLTFSampler[];
	readonly accessors?: readonly GLTFAccessor[];
	readonly bufferViews?: readonly GLTFBufferView[];
	readonly cameras?: readonly GLTFCamera[];
	readonly skins?: readonly GLTFSkin[];
	readonly animations?: readonly GLTFAnimation[];
	readonly extensionsUsed?: readonly string[];
	readonly extensionsRequired?: readonly string[];
	readonly extensions?: { readonly KHR_lights_punctual?: { readonly lights?: readonly GLTFLight[] } };
}

/**
 * Maps a `KHR_lights_punctual` light to an ather3d light. The units already match: the renderer's
 * lighting is physically based, so lux and candela are used as `intensity` as they are.
 */
function toLightAttachment(l: GLTFLight): LightAttachment | undefined {
	const color: Vec3 = l.color ? [l.color[0], l.color[1], l.color[2]] : [1, 1, 1];
	const intensity = l.intensity ?? 1;
	const range = l.range !== undefined && l.range > 0 ? { range: l.range } : {};
	const direction: Vec3 = [0, 0, -1];
	if (l.type === 'directional') return { kind: 'directional-light', color, intensity, castShadow: false, direction };
	if (l.type === 'point') return { kind: 'point-light', color, intensity, castShadow: false, decay: 2, ...range };
	if (l.type === 'spot') {
		const outer = Math.min(Math.max(l.spot?.outerConeAngle ?? Math.PI / 4, 1e-3), Math.PI / 2);
		const inner = Math.min(Math.max(l.spot?.innerConeAngle ?? 0, 0), outer);
		return { kind: 'spot-light', color, intensity, castShadow: false, direction, angle: outer, penumbra: 1 - inner / outer, decay: 2, ...range };
	}
	return undefined;
}

const TYPE_COMPONENTS: Record<GLTFAccessor['type'], number> = {
	SCALAR: 1,
	VEC2: 2,
	VEC3: 3,
	VEC4: 4,
	MAT4: 16,
};

function componentByteSize(componentType: number): number {
	switch (componentType) {
		case 5120: // BYTE
		case 5121: // UNSIGNED_BYTE
			return 1;
		case 5122: // SHORT
		case 5123: // UNSIGNED_SHORT
			return 2;
		case 5125: // UNSIGNED_INT
		case 5126: // FLOAT
			return 4;
		default:
			throw new Error(`ather3d/gltf: unsupported componentType ${componentType}`);
	}
}

function readComponent(view: DataView, byteOffset: number, componentType: number, normalized: boolean): number {
	switch (componentType) {
		case 5120: {
			const v = view.getInt8(byteOffset);
			return normalized ? Math.max(v / 127, -1) : v;
		}
		case 5121: {
			const v = view.getUint8(byteOffset);
			return normalized ? v / 255 : v;
		}
		case 5122: {
			const v = view.getInt16(byteOffset, true);
			return normalized ? Math.max(v / 32767, -1) : v;
		}
		case 5123: {
			const v = view.getUint16(byteOffset, true);
			return normalized ? v / 65535 : v;
		}
		case 5125:
			return view.getUint32(byteOffset, true);
		case 5126:
			return view.getFloat32(byteOffset, true);
		default:
			throw new Error(`ather3d/gltf: unsupported componentType ${componentType}`);
	}
}

function bufferViewData(
	doc: GLTFDocument,
	buffers: readonly Uint8Array[],
	viewIndex: number,
	byteOffset: number,
): { readonly dv: DataView; readonly byteStride: number | undefined } {
	const bv = doc.bufferViews?.[viewIndex];
	if (!bv) throw new Error(`ather3d/gltf: missing bufferView ${viewIndex}`);
	const buf = buffers[bv.buffer];
	if (!buf) throw new Error(`ather3d/gltf: missing binary buffer ${bv.buffer}`);
	const start = (bv.byteOffset ?? 0) + byteOffset;
	return { dv: new DataView(buf.buffer, buf.byteOffset + start, Math.max(0, buf.byteLength - start)), byteStride: bv.byteStride };
}

/**
 * Reads an accessor into `out`: the dense data (or zeros when it has no bufferView), then any
 * sparse substitutions on top. Exporters often store morph targets as sparse accessors.
 */
function readAccessorInto(
	doc: GLTFDocument,
	buffers: readonly Uint8Array[],
	acc: GLTFAccessor,
	out: Float32Array | Uint16Array | Uint32Array,
	normalized: boolean,
): void {
	const comps = TYPE_COMPONENTS[acc.type];
	const elemSize = componentByteSize(acc.componentType);
	if (acc.bufferView !== undefined) {
		const { dv, byteStride } = bufferViewData(doc, buffers, acc.bufferView, acc.byteOffset ?? 0);
		const stride = byteStride ?? comps * elemSize;
		for (let i = 0; i < acc.count; i++) {
			const row = i * stride;
			const dst = i * comps;
			for (let c = 0; c < comps; c++) out[dst + c] = readComponent(dv, row + c * elemSize, acc.componentType, normalized);
		}
	}
	const sparse = acc.sparse;
	if (sparse && sparse.count > 0) {
		const idx = bufferViewData(doc, buffers, sparse.indices.bufferView, sparse.indices.byteOffset ?? 0).dv;
		const idxSize = componentByteSize(sparse.indices.componentType);
		const vals = bufferViewData(doc, buffers, sparse.values.bufferView, sparse.values.byteOffset ?? 0).dv;
		for (let k = 0; k < sparse.count; k++) {
			const target = readComponent(idx, k * idxSize, sparse.indices.componentType, false);
			if (target >= acc.count) throw new Error(`ather3d/gltf: sparse index ${target} is out of range for an accessor of ${acc.count} elements`);
			for (let c = 0; c < comps; c++) out[target * comps + c] = readComponent(vals, (k * comps + c) * elemSize, acc.componentType, normalized);
		}
	}
}

function readAccessorAsFloat32(
	doc: GLTFDocument,
	buffers: readonly Uint8Array[],
	index: number,
	forceNormalized = false,
): Float32Array {
	const acc = doc.accessors?.[index];
	if (!acc) throw new Error(`ather3d/gltf: missing accessor ${index}`);
	const out = new Float32Array(acc.count * TYPE_COMPONENTS[acc.type]);
	readAccessorInto(doc, buffers, acc, out, acc.normalized === true || (forceNormalized && acc.componentType !== 5126));
	return out;
}

function readAccessorAsUint16(doc: GLTFDocument, buffers: readonly Uint8Array[], index: number): Uint16Array {
	const acc = doc.accessors?.[index];
	if (!acc) throw new Error(`ather3d/gltf: missing accessor ${index}`);
	const out = new Uint16Array(acc.count * TYPE_COMPONENTS[acc.type]);
	readAccessorInto(doc, buffers, acc, out, false);
	return out;
}

function readAccessorAsIndices(doc: GLTFDocument, buffers: readonly Uint8Array[], index: number): Uint16Array | Uint32Array {
	const acc = doc.accessors?.[index];
	if (!acc) throw new Error(`ather3d/gltf: missing index accessor ${index}`);
	const use32 = acc.componentType === 5125 || acc.count > 65535;
	const out = use32 ? new Uint32Array(acc.count) : new Uint16Array(acc.count);
	readAccessorInto(doc, buffers, acc, out, false);
	return out;
}

/** Reads every `JOINTS_n` / `WEIGHTS_n` pair, 4 bones per vertex each. Sets past the first are kept only when some vertex gives them weight. */
function readSkinInfluences(
	doc: GLTFDocument,
	buffers: readonly Uint8Array[],
	attributes: Record<string, number>,
	vertCount: number,
): { joints: Uint16Array; weights: Float32Array } | undefined {
	const sets: Array<{ j: Uint16Array; w: Float32Array }> = [];
	for (let n = 0; attributes[`JOINTS_${n}`] !== undefined && attributes[`WEIGHTS_${n}`] !== undefined; n++) {
		const w = readAccessorAsFloat32(doc, buffers, attributes[`WEIGHTS_${n}`]!, true);
		if (n > 0 && !w.some((x) => x !== 0)) continue;
		sets.push({ j: readAccessorAsUint16(doc, buffers, attributes[`JOINTS_${n}`]!), w });
	}
	if (sets.length === 0) return undefined;
	if (sets.length === 1) return { joints: sets[0]!.j, weights: sets[0]!.w };
	const K = sets.length * 4;
	const joints = new Uint16Array(vertCount * K);
	const weights = new Float32Array(vertCount * K);
	for (let v = 0; v < vertCount; v++) {
		sets.forEach(({ j, w }, s) => {
			joints.set(j.subarray(v * 4, v * 4 + 4), v * K + s * 4);
			weights.set(w.subarray(v * 4, v * 4 + 4), v * K + s * 4);
		});
	}
	return { joints, weights };
}

/** Extensions the loader reads. */
const SUPPORTED_EXTENSIONS = new Set([
	'KHR_lights_punctual',
	'KHR_materials_unlit',
	'KHR_materials_emissive_strength',
	...PHYSICAL_EXTENSIONS,
	'KHR_texture_transform',
	'KHR_mesh_quantization',
	'EXT_meshopt_compression',
	'KHR_meshopt_compression',
	'KHR_draco_mesh_compression',
	'KHR_texture_basisu',
	'EXT_mesh_gpu_instancing',
	'EXT_texture_webp',
	'EXT_texture_avif',
]);

/** Throws for a required extension the loader can't read; warns for an optional one it skips. */
function checkExtensions(doc: GLTFDocument, warn: (m: string) => void): void {
	const required = doc.extensionsRequired ?? [];
	for (const name of required) if (!SUPPORTED_EXTENSIONS.has(name)) throw new Error(`ather3d/gltf: this file requires ${name}, which ather3d doesn't support`);
	for (const name of doc.extensionsUsed ?? []) if (!SUPPORTED_EXTENSIONS.has(name)) warn(`${name} is not supported; ignoring it`);
}

const ARRAY_COMPONENT: ReadonlyArray<readonly [DracoAttributeRequest['type'], number]> = [
	['Int8Array', 5120],
	['Uint8Array', 5121],
	['Int16Array', 5122],
	['Uint16Array', 5123],
	['Uint32Array', 5125],
	['Float32Array', 5126],
];

/**
 * Returns `doc` and `buffers` with every `EXT_meshopt_compression` buffer view decoded and every
 * Draco primitive's accessors pointed at its decoded data, so the rest of the loader reads plain data.
 */
async function decompress(
	doc: GLTFDocument,
	buffers: readonly Uint8Array[],
	options: LoadGLTFOptions,
): Promise<{ doc: GLTFDocument; buffers: readonly Uint8Array[] }> {
	const views = [...(doc.bufferViews ?? [])];
	const accessors = [...(doc.accessors ?? [])];
	const out = [...buffers];
	const add = (bytes: Uint8Array, byteStride?: number): number => {
		out.push(bytes);
		views.push({ buffer: out.length - 1, byteLength: bytes.byteLength, ...(byteStride !== undefined ? { byteStride } : {}) });
		return views.length - 1;
	};
	if (views.some((v) => v.extensions?.EXT_meshopt_compression || v.extensions?.KHR_meshopt_compression)) {
		const { decodeMeshopt } = await import('./meshopt.ts');
		for (let i = 0; i < views.length; i++) {
			const v = views[i]!;
			const khr = v.extensions?.KHR_meshopt_compression;
			const ext = v.extensions?.EXT_meshopt_compression;
			if (khr && ext) {
				throw new Error(`ather3d/gltf: bufferView ${i} cannot use both KHR_meshopt_compression and EXT_meshopt_compression`);
			}
			const m = khr ?? ext;
			if (!m) continue;
			const extName = khr ? 'KHR_meshopt_compression' : 'EXT_meshopt_compression';
			const src = out[m.buffer];
			if (!src) throw new Error(`ather3d/gltf: ${extName} buffer ${m.buffer} is missing`);
			const at = m.byteOffset ?? 0;
			const bytes = decodeMeshopt(src.subarray(at, at + m.byteLength), m.count, m.byteStride, m.mode, m.filter ?? 'NONE', extName);
			out.push(bytes);
			views[i] = { buffer: out.length - 1, byteLength: bytes.byteLength, ...(v.byteStride !== undefined ? { byteStride: v.byteStride } : {}) };
		}
	}
	if (doc.meshes?.some((m) => m.primitives.some((p) => p.extensions?.KHR_draco_mesh_compression))) {
		const decodeDraco = options.decodeDraco ?? (await import('./draco.ts')).decodeDraco;
		// Every mesh is sent to the decoder before any is awaited, so a decoder with workers decodes them at once.
		const pending: Array<() => Promise<void>> = [];
		for (const mesh of doc.meshes ?? []) {
			for (const prim of mesh.primitives) {
				const draco = prim.extensions?.KHR_draco_mesh_compression;
				if (!draco) continue;
				const view = views[draco.bufferView];
				const src = view ? out[view.buffer] : undefined;
				if (!view || !src) throw new Error(`ather3d/gltf: Draco bufferView ${draco.bufferView} is missing`);
				const bytes = src.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
				const request: Record<string, DracoAttributeRequest> = {};
				for (const [name, id] of Object.entries(draco.attributes)) {
					const acc = prim.attributes[name] !== undefined ? accessors[prim.attributes[name]!] : undefined;
					if (!acc) continue;
					const type = ARRAY_COMPONENT.find(([, c]) => c === acc.componentType)?.[0] ?? 'Float32Array';
					request[name] = { id, type, itemSize: TYPE_COMPONENTS[acc.type] };
				}
				const decoding = Promise.resolve(decodeDraco(bytes, request));
				decoding.catch(() => {});
				pending.push(async () => {
					const decoded = await decoding;
					// The data says how many vertices there are: some exporters write other counts in the accessors.
					let vertices: number | undefined;
					const replace = (index: number, array: ArrayBufferView & { length: number }, what: string): void => {
						const acc = accessors[index];
						if (!acc) return;
						const componentType = ARRAY_COMPONENT.find(([t]) => t === array.constructor.name)?.[1];
						if (componentType === undefined) throw new Error(`ather3d/gltf: decodeDraco returned an unsupported array for ${what}`);
						const count = array.length / TYPE_COMPONENTS[acc.type];
						if (what !== 'indices' && count !== (vertices ??= Math.floor(count))) throw new Error(`ather3d/gltf: decodeDraco returned ${array.length} values for ${what}, which isn't ${vertices} vertices`);
						const raw = new Uint8Array(array.buffer, array.byteOffset, array.byteLength).slice();
						const { sparse: _s, byteOffset: _o, ...rest } = acc;
						accessors[index] = { ...rest, count, bufferView: add(raw), componentType, normalized: componentType !== 5126 && acc.normalized === true };
					};
					for (const name of Object.keys(request)) {
						const array = decoded.attributes[name];
						if (!array) throw new Error(`ather3d/gltf: decodeDraco returned no ${name} attribute`);
						replace(prim.attributes[name]!, array, name);
					}
					if (prim.indices !== undefined) {
						if (!decoded.indices) throw new Error('ather3d/gltf: decodeDraco returned no indices for an indexed primitive');
						replace(prim.indices, decoded.indices, 'indices');
					}
				});
			}
		}
		for (const apply of pending) await apply();
	}
	return { doc: { ...doc, bufferViews: views, accessors }, buffers: out };
}

/** The same texel bits read as sRGB or as linear: only 8-bit RGBA and compressed formats have both forms. */
function colorSpaceFormat(format: TextureData['format'], srgb: boolean): TextureData['format'] {
	if (format === 'rgba8unorm' || format === 'rgba8unorm-srgb') return srgb ? 'rgba8unorm-srgb' : 'rgba8unorm';
	if (isCompressedFormat(format)) {
		const base = format.replace(/-srgb$/, '') as CompressedTextureFormat;
		return srgb ? (`${base}-srgb` as CompressedTextureFormat) : base;
	}
	return format;
}

function computeSmoothNormals(positions: Float32Array, indices: Uint16Array | Uint32Array): Float32Array {
	const normals = new Float32Array(positions.length);
	for (let t = 0; t + 2 < indices.length; t += 3) {
		const i0 = indices[t]! * 3;
		const i1 = indices[t + 1]! * 3;
		const i2 = indices[t + 2]! * 3;
		const ax = positions[i1]! - positions[i0]!, ay = positions[i1 + 1]! - positions[i0 + 1]!, az = positions[i1 + 2]! - positions[i0 + 2]!;
		const bx = positions[i2]! - positions[i0]!, by = positions[i2 + 1]! - positions[i0 + 1]!, bz = positions[i2 + 2]! - positions[i0 + 2]!;
		const nx = ay * bz - az * by;
		const ny = az * bx - ax * bz;
		const nz = ax * by - ay * bx;
		normals[i0] = normals[i0]! + nx; normals[i0 + 1] = normals[i0 + 1]! + ny; normals[i0 + 2] = normals[i0 + 2]! + nz;
		normals[i1] = normals[i1]! + nx; normals[i1 + 1] = normals[i1 + 1]! + ny; normals[i1 + 2] = normals[i1 + 2]! + nz;
		normals[i2] = normals[i2]! + nx; normals[i2 + 1] = normals[i2 + 1]! + ny; normals[i2 + 2] = normals[i2 + 2]! + nz;
	}
	for (let i = 0; i < normals.length; i += 3) {
		const len = Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!) || 1;
		normals[i] = normals[i]! / len;
		normals[i + 1] = normals[i + 1]! / len;
		normals[i + 2] = normals[i + 2]! / len;
	}
	return normals;
}

function decodeDataUri(uri: string): { bytes: Uint8Array; mimeType: string } {
	const comma = uri.indexOf(',');
	if (comma === -1) throw new Error('ather3d/gltf: malformed data URI');
	const meta = uri.slice(5, comma);
	const payload = uri.slice(comma + 1);
	const isBase64 = /;base64$/i.test(meta);
	const mimeType = meta.split(';')[0]!.trim() || 'application/octet-stream';
	if (isBase64) {
		const bin = atob(payload);
		const bytes = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
		return { bytes, mimeType };
	}
	return { bytes: percentDecodeBytes(payload), mimeType };
}

/**
 * Decodes percent-escapes to raw bytes (RFC 3986). Unlike `decodeURIComponent`, escapes such as
 * `%FF` are kept as single bytes instead of being parsed as UTF-8, so binary payloads survive.
 */
function percentDecodeBytes(s: string): Uint8Array {
	const out: number[] = [];
	const enc = new TextEncoder();
	let i = 0;
	while (i < s.length) {
		if (s.charCodeAt(i) === 37 && /^[0-9a-fA-F]{2}$/.test(s.slice(i + 1, i + 3))) {
			out.push(parseInt(s.slice(i + 1, i + 3), 16));
			i += 3;
			continue;
		}
		const cp = s.codePointAt(i)!;
		if (cp < 0x80) {
			out.push(cp);
			i += 1;
			continue;
		}
		const ch = String.fromCodePoint(cp);
		for (const b of enc.encode(ch)) out.push(b);
		i += ch.length;
	}
	return Uint8Array.from(out);
}

function resolveUri(uri: string, baseUri?: string | URL): string {
	if (baseUri === undefined) return uri;
	return new URL(uri, baseUri).href;
}

function triangulateIndices(raw: Uint16Array | Uint32Array, mode: number): Uint16Array | Uint32Array {
	if (mode === 4) return raw; // TRIANGLES
	const is32 = raw instanceof Uint32Array;
	if (mode === 5) {
		// TRIANGLE_STRIP
		const tris = Math.max(0, raw.length - 2);
		const out = is32 ? new Uint32Array(tris * 3) : new Uint16Array(tris * 3);
		for (let i = 0; i < tris; i++) {
			const o = i * 3;
			if ((i & 1) === 0) {
				out[o] = raw[i]!; out[o + 1] = raw[i + 1]!; out[o + 2] = raw[i + 2]!;
			} else {
				out[o] = raw[i + 1]!; out[o + 1] = raw[i]!; out[o + 2] = raw[i + 2]!;
			}
		}
		return out;
	}
	if (mode === 6) {
		// TRIANGLE_FAN
		const tris = Math.max(0, raw.length - 2);
		const out = is32 ? new Uint32Array(tris * 3) : new Uint16Array(tris * 3);
		for (let i = 0; i < tris; i++) {
			const o = i * 3;
			out[o] = raw[0]!; out[o + 1] = raw[i + 1]!; out[o + 2] = raw[i + 2]!;
		}
		return out;
	}
	if (mode === 2 || mode === 3) {
		// LINE_LOOP, LINE_STRIP: as segment pairs (LINES)
		const segs = raw.length < 2 ? 0 : mode === 2 ? raw.length : raw.length - 1;
		const out = is32 ? new Uint32Array(segs * 2) : new Uint16Array(segs * 2);
		for (let i = 0; i < segs; i++) {
			out[i * 2] = raw[i]!;
			out[i * 2 + 1] = raw[(i + 1) % raw.length]!;
		}
		return out;
	}
	return raw;
}

/** `data`'s `size`-float items in the order `indices` lists them. */
function gatherItems(data: Float32Array, size: number, indices: ArrayLike<number>): Float32Array {
	const out = new Float32Array(indices.length * size);
	for (let i = 0; i < indices.length; i++) out.set(data.subarray(indices[i]! * size, indices[i]! * size + size), i * size);
	return out;
}

function mapWrap(glWrap?: number): TextureWrap {
	if (glWrap === 33071) return 'clamp-to-edge';
	if (glWrap === 33648) return 'mirrored-repeat';
	return 'repeat';
}

function mapFilter(glFilter?: number): TextureFilter {
	if (glFilter === 9728 || glFilter === 9984 || glFilter === 9986) return 'nearest';
	return 'linear';
}

/**
 * Loads a complete glTF 2.0 scene graph (nodes, transforms, meshes, UVs, normals,
 * PBR materials, embedded textures) into `scene` with ref-counted `ResourceHandle`s
 * and full `AbortSignal` cleanup.
 */
export async function loadGLTF(
	rawJson: Record<string, unknown>,
	buffers: readonly Uint8Array[],
	scene: SceneGraph,
	renderer: Renderer,
	options: LoadGLTFOptions = {},
): Promise<LoadedGLTFScene> {
	const signal = options.signal;
	let doc = rawJson as unknown as GLTFDocument;
	const castShadow = options.castShadow ?? true;
	const receiveShadow = options.receiveShadow ?? true;

	const textures: ResourceHandle<TextureData>[] = [];
	const materials: ResourceHandle<MaterialData>[] = [];
	const geometries: ResourceHandle<GeometryData>[] = [];
	const root = new SceneNode({ name: 'gltf:root' });
	const warnings: string[] = [];
	const warn = (message: string): void => {
		const text = `ather3d/gltf: ${message}`;
		warnings.push(text);
		(options.onWarning ?? console.warn)(text);
	};

	const cleanupPartial = (): void => {
		root.dispose();
		for (const g of geometries) g.release();
		for (const m of materials) m.release();
		for (const t of textures) t.release();
	};

	try {
		checkAborted(signal);
		checkExtensions(doc, warn);
		({ doc, buffers } = await decompress(doc, buffers, options));
		checkAborted(signal);

		// 1. Decode embedded textures. Base color, emissive, sheen color and specular color are sRGB;
		// metallic-roughness, normal, occlusion and single-channel/vector extension maps hold linear
		// data (glTF 2.0 §3.9). Alpha-only maps (sheenRoughness, specular strength) can share an sRGB
		// upload when packed into the same texture, because hardware sRGB leaves alpha linear.
		const srgbTextures = new Set<number>();
		const linearTextures = new Set<number>();
		const alphaTextures = new Set<number>();
		for (const m of doc.materials ?? []) {
			const p = m.pbrMetallicRoughness;
			const ext = m.extensions;
			if (p?.baseColorTexture !== undefined) srgbTextures.add(p.baseColorTexture.index);
			if (p?.metallicRoughnessTexture !== undefined) linearTextures.add(p.metallicRoughnessTexture.index);
			if (m.normalTexture !== undefined) linearTextures.add(m.normalTexture.index);
			if (m.occlusionTexture !== undefined) linearTextures.add(m.occlusionTexture.index);
			if (m.emissiveTexture !== undefined) srgbTextures.add(m.emissiveTexture.index);
			const cc = ext?.KHR_materials_clearcoat;
			if (cc?.clearcoatTexture !== undefined) linearTextures.add(cc.clearcoatTexture.index);
			if (cc?.clearcoatRoughnessTexture !== undefined) linearTextures.add(cc.clearcoatRoughnessTexture.index);
			if (cc?.clearcoatNormalTexture !== undefined) linearTextures.add(cc.clearcoatNormalTexture.index);
			const sh = ext?.KHR_materials_sheen;
			if (sh?.sheenColorTexture !== undefined) srgbTextures.add(sh.sheenColorTexture.index);
			if (sh?.sheenRoughnessTexture !== undefined) alphaTextures.add(sh.sheenRoughnessTexture.index);
			const tr = ext?.KHR_materials_transmission;
			if (tr?.transmissionTexture !== undefined) linearTextures.add(tr.transmissionTexture.index);
			const sp = ext?.KHR_materials_specular;
			if (sp?.specularTexture !== undefined) alphaTextures.add(sp.specularTexture.index);
			if (sp?.specularColorTexture !== undefined) srgbTextures.add(sp.specularColorTexture.index);
			const ir = ext?.KHR_materials_iridescence;
			if (ir?.iridescenceTexture !== undefined) linearTextures.add(ir.iridescenceTexture.index);
			if (ir?.iridescenceThicknessTexture !== undefined) linearTextures.add(ir.iridescenceThicknessTexture.index);
			const vol = ext?.KHR_materials_volume;
			if (vol?.thicknessTexture !== undefined) linearTextures.add(vol.thicknessTexture.index);
			const an = ext?.KHR_materials_anisotropy;
			if (an?.anisotropyTexture !== undefined) linearTextures.add(an.anisotropyTexture.index);
		}
		for (const idx of alphaTextures) {
			if (!srgbTextures.has(idx)) linearTextures.add(idx);
		}
		const srgbTextureByIndex = new Map<number, ResourceHandle<TextureData>>();
		const linearTextureByIndex = new Map<number, ResourceHandle<TextureData>>();
		const gltfTextures = doc.textures ?? [];
		const loadImage = async (i: number, source: number, basis: boolean): Promise<TextureData | undefined> => {
			const imgDef = doc.images?.[source];
			if (!imgDef) return undefined;

			let bytes: Uint8Array;
			let mime = imgDef.mimeType ?? 'image/png';
			if (imgDef.bufferView !== undefined) {
				const bv = doc.bufferViews?.[imgDef.bufferView];
				const buf = bv && buffers[bv.buffer];
				if (!buf) return undefined;
				bytes = buf.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
			} else if (imgDef.uri !== undefined) {
				if (imgDef.uri.startsWith('data:')) {
					const parsedUri = decodeDataUri(imgDef.uri);
					bytes = parsedUri.bytes;
					if (!imgDef.mimeType) mime = parsedUri.mimeType;
				} else if (options.loadUri) {
					bytes = await options.loadUri(resolveUri(imgDef.uri, options.baseUri), signal);
				} else if (typeof fetch === 'function') {
					const url = resolveUri(imgDef.uri, options.baseUri);
					const resp = await fetch(url, signal ? { signal } : undefined);
					if (!resp.ok) throw new Error(`ather3d/gltf: failed to fetch image URI "${url}" (${resp.status})`);
					bytes = new Uint8Array(await resp.arrayBuffer());
					if (!imgDef.mimeType) mime = resp.headers.get('content-type')?.split(';')[0]?.trim() || mime;
				} else {
					return undefined;
				}
			} else {
				return undefined;
			}
			checkAborted(signal);
			if (!basis) return (options.decodeImage ?? decodeImageFile)(bytes, mime);
			const { readKTX2 } = await import('./ktx2.ts');
			const transcode = options.transcodeBasis ?? (await import('./basis.ts')).transcodeBasis;
			const info = readKTX2(bytes);
			const supported = renderer.backend.compressedTextureFormats;
			// Unorm forms only (the loader picks sRGB or linear per use), best quality first.
			const formats = (['bc7-rgba-unorm', 'astc-4x4-unorm', 'etc2-rgba8unorm'] as const).filter((f) => supported.has(f));
			const decoded = await transcode(bytes, info, formats);
			if (!isCompressedFormat(decoded.format)) return decoded;
			if (!supported.has(decoded.format)) throw new Error(`ather3d/gltf: transcodeBasis returned ${decoded.format}, which this device can't sample`);
			if (decoded.width % 4 !== 0 || decoded.height % 4 !== 0) throw new Error(`ather3d/gltf: compressed texture ${i} is ${decoded.width}x${decoded.height}; compressed sizes must be multiples of 4`);
			return { ...decoded, generateMipmaps: false };
		};
		for (let i = 0; i < gltfTextures.length; i++) {
			checkAborted(signal);
			const texDef = gltfTextures[i]!;
			const ext = texDef.extensions;
			const basis = ext?.KHR_texture_basisu?.source;
			const best = basis ?? ext?.EXT_texture_webp?.source ?? ext?.EXT_texture_avif?.source;
			const plain = texDef.source;
			let decoded: TextureData | undefined;
			if (best !== undefined) {
				try {
					decoded = await loadImage(i, best, basis !== undefined);
				} catch (e) {
					// A WebP or AVIF image that can't be decoded here: the PNG or JPEG beside it, if there is one.
					if (basis !== undefined || plain === undefined || signal?.aborted) throw e;
				}
			}
			if (!decoded && plain !== undefined) decoded = await loadImage(i, plain, false);
			checkAborted(signal);
			if (!decoded) continue;

			const sampler = texDef.sampler !== undefined ? doc.samplers?.[texDef.sampler] : undefined;
			const texData: TextureData = {
				...decoded,
				magFilter: sampler ? mapFilter(sampler.magFilter) : (decoded.magFilter ?? 'linear'),
				minFilter: sampler ? mapFilter(sampler.minFilter) : (decoded.minFilter ?? 'linear'),
				wrapS: sampler ? mapWrap(sampler.wrapS) : (decoded.wrapS ?? 'repeat'),
				wrapT: sampler ? mapWrap(sampler.wrapT) : (decoded.wrapT ?? 'repeat'),
			};
			const wantsLinear = linearTextures.has(i);
			const wantsSrgb = srgbTextures.has(i) || !wantsLinear;
			if (wantsSrgb) {
				const srgbData: TextureData = { ...texData, format: colorSpaceFormat(texData.format, true) };
				const handle = uploadTexture(scene, renderer, `gltf:tex:${i}`, srgbData);
				textures.push(handle);
				srgbTextureByIndex.set(i, handle);
			}
			if (wantsLinear) {
				const linearData: TextureData = { ...texData, format: colorSpaceFormat(texData.format, false) };
				const handle = uploadTexture(scene, renderer, wantsSrgb ? `gltf:tex:${i}:linear` : `gltf:tex:${i}`, linearData);
				textures.push(handle);
				linearTextureByIndex.set(i, handle);
			}
		}

		// 2. Register PBR and Physical materials
		const materialByIndex = new Map<number, ResourceHandle<MaterialData>>();
		const uvSetsByMaterial = new Map<number, readonly number[]>();
		const gltfMaterials = doc.materials ?? [];
		for (let i = 0; i < gltfMaterials.length; i++) {
			checkAborted(signal);
			const mDef = gltfMaterials[i]!;
			const matName = mDef.name ?? `${i}`;
			const pbr = mDef.pbrMetallicRoughness;
			const sets = uvSetsOf(mDef, (left) => warn(`material "${matName}" reads more than 17 UV sets; its maps on TEXCOORD_${left.join(', TEXCOORD_')} use another`));
			const textureTransforms: Partial<Record<MaterialTextureSlot, TextureTransform>> = {};
			const resolveTex = (
				info: GLTFTextureInfo | undefined,
				slot: MaterialTextureSlot,
				space: GLTFTextureColorSpace,
			): ResourceHandle<TextureData> | undefined => {
				if (!info) return undefined;
				const handle =
					space === 'srgb'
						? srgbTextureByIndex.get(info.index)
						: space === 'linear'
							? linearTextureByIndex.get(info.index)
							: (linearTextureByIndex.get(info.index) ?? srgbTextureByIndex.get(info.index));
				const xf = extractTextureTransform(info, sets);
				if (xf) textureTransforms[slot] = xf;
				return handle;
			};

			const baseTex = resolveTex(pbr?.baseColorTexture, 'baseColor', 'srgb');
			const mrTex = resolveTex(pbr?.metallicRoughnessTexture, 'mr', 'linear');
			const normalTex = resolveTex(mDef.normalTexture, 'normal', 'linear');
			const occTex = resolveTex(mDef.occlusionTexture, 'occlusion', 'linear');
			const emissiveTex = resolveTex(mDef.emissiveTexture, 'emissive', 'srgb');
			const alphaMode =
				mDef.alphaMode === 'MASK' ? 'mask' :
				mDef.alphaMode === 'BLEND' ? 'blend' : 'opaque';
			const ext = mDef.extensions ?? {};
			const emissiveStrength = ext.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
			// glTF's default is black, with a map too.
			const emissiveFactor = (mDef.emissiveFactor?.map((c) => c * emissiveStrength) ?? (emissiveTex && [0, 0, 0])) as RGB | undefined;
			const base: MaterialData = {
				baseColor: pbr?.baseColorFactor ? [...pbr.baseColorFactor] : [1, 1, 1, 1],
				metallic: pbr?.metallicFactor ?? 1.0,
				roughness: pbr?.roughnessFactor ?? 1.0,
				castsShadow: castShadow,
				doubleSided: mDef.doubleSided === true,
				alphaMode,
				...(mDef.alphaCutoff !== undefined ? { alphaCutoff: mDef.alphaCutoff } : {}),
				...(emissiveFactor !== undefined ? { emissiveFactor } : {}),
				...(baseTex !== undefined ? { baseColorTexture: baseTex } : {}),
				...(mrTex !== undefined ? { metallicRoughnessTexture: mrTex } : {}),
				...(normalTex !== undefined
					? {
							normalTexture: normalTex,
							...(mDef.normalTexture?.scale !== undefined ? { normalScale: mDef.normalTexture.scale } : {}),
						}
					: {}),
				...(occTex !== undefined
					? {
							occlusionTexture: occTex,
							...(mDef.occlusionTexture?.strength !== undefined ? { occlusionStrength: mDef.occlusionTexture.strength } : {}),
						}
					: {}),
				...(emissiveTex !== undefined ? { emissiveTexture: emissiveTex } : {}),
			};
			let matData = base;
			if (ext.KHR_materials_unlit || PHYSICAL_EXTENSIONS.some((name) => ext[name] !== undefined)) {
				matData = extensionMaterial(base, ext, castShadow, resolveTex);
			}
			if (Object.keys(textureTransforms).length > 0) {
				matData = { ...matData, textureTransforms };
			}
			const handle = registerMaterial(scene, mDef.name ?? `gltf:mat:${i}`, matData);
			materials.push(handle);
			materialByIndex.set(i, handle);
			uvSetsByMaterial.set(i, sets);
			if (matData.transmission) await loadRefraction();
		}

		// Points and lines draw unlit with their material's color, texture and alpha, points 1 pixel wide whatever
		// their distance, as Three.js's GLTFLoader makes them (PointsMaterial, LineBasicMaterial).
		const primitiveMaterials = new Map<string, ResourceHandle<MaterialData>>();
		const primitiveMaterial = (src: ResourceHandle<MaterialData>, topology: 'points' | 'lines'): ResourceHandle<MaterialData> => {
			const key = `${materials.indexOf(src)}|${topology}`;
			let handle = primitiveMaterials.get(key);
			if (!handle) {
				const m = src.value;
				const xf = m.textureTransforms?.baseColor;
				handle = registerMaterial(scene, `${src.label}:${topology}`, unlitMaterial({
					baseColor: m.baseColor,
					...(m.baseColorTexture ? { baseColorTexture: m.baseColorTexture } : {}),
					...(xf ? { textureTransforms: { baseColor: xf } } : {}),
					...(m.alphaMode ? { alphaMode: m.alphaMode } : {}),
					...(m.alphaCutoff !== undefined ? { alphaCutoff: m.alphaCutoff } : {}),
					...(m.vertexColors ? { vertexColors: true } : {}),
					...(topology === 'points' ? { pointSize: 1, sizeAttenuation: false } : {}),
				}));
				materials.push(handle);
				primitiveMaterials.set(key, handle);
			}
			return handle;
		};

		let defaultMaterial: ResourceHandle<MaterialData> | null = null;
		const getDefaultMaterial = (): ResourceHandle<MaterialData> => {
			if (!defaultMaterial) {
				defaultMaterial = registerMaterial(scene, 'gltf:defaultMat', {
					baseColor: [0.8, 0.8, 0.8, 1],
					metallic: 0,
					roughness: 0.6,
					castsShadow: castShadow,
				});
				materials.push(defaultMaterial);
			}
			return defaultMaterial;
		};

		// 3. Upload mesh primitives (points draw with code loaded on demand)
		if ((doc.meshes ?? []).some((m) => m.primitives.some((p) => p.mode === 0))) {
			const { pointCorners, primitiveVertex, spriteBounds } = await import('../primitives/support.ts');
			registerPrimitives(primitiveVertex, spriteBounds, pointCorners);
		}
		const meshPrimitives = new Map<number, Array<{ geometry: ResourceHandle<GeometryData>; material: ResourceHandle<MaterialData> }>>();
		const gltfMeshes = doc.meshes ?? [];
		for (let mi = 0; mi < gltfMeshes.length; mi++) {
			checkAborted(signal);
			const meshDef = gltfMeshes[mi]!;
			const list: Array<{ geometry: ResourceHandle<GeometryData>; material: ResourceHandle<MaterialData> }> = [];
			for (let pi = 0; pi < meshDef.primitives.length; pi++) {
				const prim = meshDef.primitives[pi]!;
				const mode = prim.mode ?? 4;
				if (mode < 0 || mode > 6) continue;
				// POINTS (0); LINES (1), LINE_LOOP (2) and LINE_STRIP (3) as segment pairs; the rest triangles.
				const topology = mode === 0 ? 'points' : mode < 4 ? 'lines' : undefined;
				const posAcc = prim.attributes['POSITION'];
				if (posAcc === undefined) continue;
				let positions = readAccessorAsFloat32(doc, buffers, posAcc);
				let vertCount = Math.floor(positions.length / 3);
				let rawIndices: Uint16Array | Uint32Array;
				if (prim.indices !== undefined) {
					rawIndices = readAccessorAsIndices(doc, buffers, prim.indices);
				} else {
					rawIndices = vertCount > 65535 ? new Uint32Array(vertCount) : new Uint16Array(vertCount);
					for (let k = 0; k < vertCount; k++) rawIndices[k] = k;
				}
				// Points draw every vertex in order: indexed points are gathered into that order (their skin and morphs dropped).
				const pointOrder = topology === 'points' && prim.indices !== undefined && rawIndices.some((v, k) => v !== k) ? rawIndices : undefined;
				const attr = (acc: number | undefined, size: number, normalized?: boolean): Float32Array | undefined => {
					if (acc === undefined) return undefined;
					const data = readAccessorAsFloat32(doc, buffers, acc, normalized);
					return pointOrder ? gatherItems(data, size, pointOrder) : data;
				};
				if (pointOrder) {
					positions = gatherItems(positions, 3, pointOrder);
					vertCount = pointOrder.length;
					rawIndices = vertCount > 65535 ? new Uint32Array(vertCount) : new Uint16Array(vertCount);
					for (let k = 0; k < vertCount; k++) rawIndices[k] = k;
					if (prim.targets?.length || prim.attributes['JOINTS_0'] !== undefined) warn(`mesh "${meshDef.name ?? mi}": indexed points keep no skin or morph targets`);
				}
				const indices = triangulateIndices(rawIndices, mode);
				// Points and lines have no faces to make normals from: without NORMAL they are left zero (and drawn unlit).
				const normals = attr(prim.attributes['NORMAL'], 3) ?? (topology ? new Float32Array(vertCount * 3) : computeSmoothNormals(positions, indices));
				const uvSets = (uvSetsByMaterial.get(prim.material!) ?? [0, 1, 2, 3]).map((k) => attr(prim.attributes[`TEXCOORD_${k}`], 2));
				// Past 12, all but the first are one array; past 4, those are.
				const many = uvSets.length > 12;
				const more = uvSets.splice(many ? 1 : 4);
				const [uvs, uvs1, uvs2, uvs3] = uvSets;
				const stride = many ? 32 : 16;
				const moreUVs = more.length ? new Float32Array(vertCount * stride) : undefined;
				more.forEach((a, k) => a?.forEach((x, i) => (moreUVs![(i >> 1) * stride + k * 2 + (i & 1)] = x)));
				// COLOR_0 as linear RGBA (integer colors are always normalized, as the spec says).
				const rgba = (acc: number | undefined, alpha: number): Float32Array | undefined => {
					if (acc === undefined) return undefined;
					const vec3 = doc.accessors?.[acc]?.type === 'VEC3';
					const c = attr(acc, vec3 ? 3 : 4, true)!;
					if (!vec3) return c;
					const out = new Float32Array(vertCount * 4).fill(alpha);
					for (let v = 0; v < vertCount; v++) out.set(c.subarray(v * 3, v * 3 + 3), v * 4);
					return out;
				};
				const colors = rgba(prim.attributes['COLOR_0'], 1);
				const influences = pointOrder ? undefined : readSkinInfluences(doc, buffers, prim.attributes, vertCount);
				const joints = influences?.joints;
				const weights = influences?.weights;
				let morphTargets: MorphTarget[] | undefined;
				if (prim.targets && prim.targets.length > 0 && !pointOrder) {
					const names = meshDef.extras?.targetNames;
					morphTargets = prim.targets.map((t, ti) => ({
						...(typeof names?.[ti] === 'string' ? { name: names[ti] as string } : {}),
						...(t['POSITION'] !== undefined ? { positions: readAccessorAsFloat32(doc, buffers, t['POSITION']!) } : {}),
						...(t['NORMAL'] !== undefined ? { normals: readAccessorAsFloat32(doc, buffers, t['NORMAL']!) } : {}),
						...(t['COLOR_0'] !== undefined ? { colors: rgba(t['COLOR_0'], 0)! } : {}),
					}));
				}

				const geomData: GeometryData = {
					positions,
					normals,
					...(uvs !== undefined ? { uvs } : {}),
					...(uvs1 !== undefined ? { uvs1 } : {}),
					...(uvs2 !== undefined ? { uvs2 } : {}),
					...(uvs3 !== undefined ? { uvs3 } : {}),
					...(moreUVs ? { [many ? 'allUVs' : 'moreUVs']: moreUVs } : {}),
					...(colors !== undefined ? { colors } : {}),
					indices,
					...(topology ? { topology } : {}),
					bounds: computeAABBFromPositions(positions),
					...(joints !== undefined ? { joints } : {}),
					...(weights !== undefined ? { weights } : {}),
					...(morphTargets !== undefined ? { morphTargets } : {}),
				};
				const gHandle = uploadGeometry(scene, renderer, `${meshDef.name ?? `gltf:mesh:${mi}`}:p${pi}`, geomData);
				geometries.push(gHandle);
				const meshMaterial = prim.material !== undefined ? (materialByIndex.get(prim.material) ?? getDefaultMaterial()) : getDefaultMaterial();
				const mHandle = topology ? primitiveMaterial(meshMaterial, topology) : meshMaterial;
				// glTF multiplies the base color by COLOR_0 (morphed with the targets' COLOR_0). Other primitives of
				// the material read white, so they don't change.
				if (colors || morphTargets?.some((t) => t.colors)) (mHandle.value as { vertexColors?: boolean }).vertexColors = true;
				list.push({ geometry: gHandle, material: mHandle });
			}
			meshPrimitives.set(mi, list);
		}

		// 4. Reconstruct all nodes in two passes so skins and animations can resolve any node index
		const gltfNodes = doc.nodes ?? [];
		const nodeByIndex = new Map<number, SceneNode>();
		for (let ni = 0; ni < gltfNodes.length; ni++) {
			const nDef = gltfNodes[ni]!;
			const pos: Vec3 = [0, 0, 0];
			const quat: Quat = [0, 0, 0, 1];
			const scale: Vec3 = [1, 1, 1];
			if (nDef.matrix && nDef.matrix.length === 16) {
				const m = createMat4();
				m.set(nDef.matrix);
				decomposeTRS(m, pos, quat, scale);
			} else {
				if (nDef.translation) { pos[0] = nDef.translation[0]; pos[1] = nDef.translation[1]; pos[2] = nDef.translation[2]; }
				if (nDef.rotation) { quat[0] = nDef.rotation[0]; quat[1] = nDef.rotation[1]; quat[2] = nDef.rotation[2]; quat[3] = nDef.rotation[3]; }
				if (nDef.scale) { scale[0] = nDef.scale[0]; scale[1] = nDef.scale[1]; scale[2] = nDef.scale[2]; }
			}
			nodeByIndex.set(ni, new SceneNode({
				name: nDef.name ?? `gltf:node:${ni}`,
				position: pos,
				quaternion: quat,
				scale,
			}));
			if (nDef.extras) nodeByIndex.get(ni)!.extras = nDef.extras;
		}

		if ((doc.skins?.length ?? 0) > 0 || gltfMeshes.some((m) => m.primitives.some((p) => (p.targets?.length ?? 0) > 0))) useMeshDeformation();

		// 5. Build skins
		const skins: SkeletonData[] = [];
		for (const sDef of doc.skins ?? []) {
			// JOINTS_0 values index this list by position, so a missing joint must fail loudly rather than shift the rest.
			const joints = sDef.joints.map((ji) => {
				const joint = nodeByIndex.get(ji);
				if (!joint) throw new Error(`ather3d/gltf: skin "${sDef.name ?? skins.length}" references missing joint node ${ji}`);
				return joint;
			});
			const inverseBindMatrices =
				sDef.inverseBindMatrices !== undefined
					? readAccessorAsFloat32(doc, buffers, sDef.inverseBindMatrices)
					: undefined;
			const skeletonRoot = sDef.skeleton !== undefined ? nodeByIndex.get(sDef.skeleton) : undefined;
			skins.push({
				joints,
				...(inverseBindMatrices !== undefined ? { inverseBindMatrices } : {}),
				...(skeletonRoot !== undefined ? { skeletonRoot } : {}),
			});
		}

		// Wire node children, meshes, skins, initial morph weights and lights
		const lights: SceneNode[] = [], cameras: SceneNode[] = [];
		for (let ni = 0; ni < gltfNodes.length; ni++) {
			const nDef = gltfNodes[ni]!;
			const node = nodeByIndex.get(ni)!;
			if (nDef.mesh !== undefined) {
				const meshDef = gltfMeshes[nDef.mesh];
				const prims = meshPrimitives.get(nDef.mesh) ?? [];
				const skin = nDef.skin !== undefined ? skins[nDef.skin] : undefined;
				const defaultWeights = nDef.weights ?? meshDef?.weights;
				const makeWeights = (g: GeometryData): Float32Array | undefined => {
					const count = g.morphTargets?.length ?? 0;
					if (count === 0) return undefined;
					const arr = new Float32Array(count);
					if (defaultWeights) {
						for (let wi = 0; wi < Math.min(count, defaultWeights.length); wi++) arr[wi] = defaultWeights[wi]!;
					}
					return arr;
				};
				// EXT_mesh_gpu_instancing: a translation, rotation and scale (any of them) for each copy.
				const copies = nDef.extensions?.EXT_mesh_gpu_instancing?.attributes;
				let instances: Float32Array | undefined;
				if (copies) {
					const [t, r, s] = ['TRANSLATION', 'ROTATION', 'SCALE'].map((name) => (copies[name] === undefined ? undefined : readAccessorAsFloat32(doc, buffers, copies[name], name === 'ROTATION')));
					const count = t ? t.length / 3 : r ? r.length / 4 : s ? s.length / 3 : 0;
					const item = <V>(a: Float32Array | undefined, i: number, n: number, or: V): V => (a ? ([...a.subarray(i * n, i * n + n)] as V) : or);
					instances = composeInstanceMatrices(Array.from({ length: count }, (_, i) => ({ position: item<Vec3>(t, i, 3, [0, 0, 0]), quaternion: item<Quat>(r, i, 4, [0, 0, 0, 1]), scale: item<Vec3>(s, i, 3, [1, 1, 1]) })));
				}
				if (prims.length === 1) {
					const p0 = prims[0]!;
					const morphWeights = makeWeights(p0.geometry.value);
					node.attach({
						kind: 'mesh',
						geometry: p0.geometry,
						material: p0.material,
						castShadow,
						receiveShadow,
						...(skin !== undefined ? { skin } : {}),
						...(morphWeights !== undefined ? { morphWeights } : {}),
						...(instances ? { instances } : {}),
					});
				} else {
					for (let pi = 0; pi < prims.length; pi++) {
						const p = prims[pi]!;
						const morphWeights = makeWeights(p.geometry.value);
						node.add(new SceneNode({
							name: `${node.name}:prim${pi}`,
							attachment: {
								kind: 'mesh',
								geometry: p.geometry,
								material: p.material,
								castShadow,
								receiveShadow,
								...(skin !== undefined ? { skin } : {}),
								...(morphWeights !== undefined ? { morphWeights } : {}),
								...(instances ? { instances } : {}),
							},
						}));
					}
				}
			}
			const view = doc.cameras?.[nDef.camera!], lens = view?.perspective ?? view?.orthographic;
			if (lens) {
				// A node holds one attachment, so a camera on a mesh node gets a child at the same place.
				const holder = node.attachment ? new SceneNode({ name: `${node.name}:camera` }) : node;
				if (holder !== node) node.add(holder);
				holder.attach({ kind: 'camera', fovRad: view!.perspective?.yfov ?? 1, near: lens.znear, far: lens.zfar ?? lens.znear * 1e4, reverseZ: true, ...(view!.orthographic ? { ortho: { halfHeight: Math.abs(view!.orthographic.ymag) } } : {}) });
				cameras.push(holder);
			}
			const lightRef = nDef.extensions?.KHR_lights_punctual;
			if (lightRef !== undefined && options.lights !== false) {
				const lDef = doc.extensions?.KHR_lights_punctual?.lights?.[lightRef.light];
				const attachment = lDef ? toLightAttachment(lDef) : undefined;
				if (!attachment) {
					warn(`node "${node.name}" references light ${lightRef.light}, which is missing or of an unknown type`);
				} else if (!node.attachment) {
					node.attach(attachment);
					lights.push(node);
				} else {
					// A node holds one attachment, so a light on a mesh node gets a child at the same place.
					const child = new SceneNode({ name: `${node.name}:${lDef!.name ?? 'light'}`, attachment });
					node.add(child);
					lights.push(child);
				}
			}
			if (nDef.children) {
				for (let ci = 0; ci < nDef.children.length; ci++) {
					const child = nodeByIndex.get(nDef.children[ci]!);
					if (child) node.add(child);
				}
			}
		}

		// 6. Build animation clips
		const animations: AnimationClip[] = [];
		const VALID_PATHS = new Set<NodeTrackPath>(['translation', 'rotation', 'scale', 'weights']);
		for (let ai = 0; ai < (doc.animations ?? []).length; ai++) {
			const aDef = doc.animations![ai]!;
			const tracks: KeyframeTrack[] = [];
			let duration = 0;
			for (const ch of aDef.channels) {
				if (ch.target.node === undefined) continue;
				if (!VALID_PATHS.has(ch.target.path as NodeTrackPath)) continue;
				const target = nodeByIndex.get(ch.target.node);
				const sampler = aDef.samplers[ch.sampler];
				if (!target || !sampler) continue;
				const path = ch.target.path as NodeTrackPath;
				const times = readAccessorAsFloat32(doc, buffers, sampler.input);
				const values = readAccessorAsFloat32(doc, buffers, sampler.output, path === 'rotation' || path === 'weights');
				const interpolation: InterpolationMode = sampler.interpolation ?? 'LINEAR';
				if (times.length > 0) {
					const end = times[times.length - 1]!;
					if (end > duration) duration = end;
				}
				tracks.push({ target, path, times, values, interpolation });
			}
			animations.push({ name: aDef.name ?? `gltf:anim:${ai}`, duration, tracks });
		}

		const defaultSceneIdx = doc.scene ?? 0;
		const rootIndices = doc.scenes?.[defaultSceneIdx]?.nodes ?? (gltfNodes.length > 0 ? [0] : []);
		for (let i = 0; i < rootIndices.length; i++) {
			const child = nodeByIndex.get(rootIndices[i]!);
			if (child) root.add(child);
		}

		scene.add(root);

		let disposed = false;
		const dispose = (): void => {
			if (disposed) return;
			disposed = true;
			cleanupPartial();
		};

		return {
			root,
			geometries,
			materials,
			textures,
			skins,
			animations,
			warnings,
			lights,
			cameras,
			dispose,
			[DISPOSE_SYMBOL](): void {
				dispose();
			},
		};
	} catch (err) {
		cleanupPartial();
		throw err;
	}
}

/** Parses and loads a binary `.glb` file directly into an `ather3d` `SceneGraph`. */
export async function loadGLB(
	buffer: ArrayBuffer,
	scene: SceneGraph,
	renderer: Renderer,
	options: LoadGLTFOptions = {},
): Promise<LoadedGLTFScene> {
	const parsed = parseGLB(buffer, options.signal);
	return loadGLTF(parsed.json, [parsed.binaryChunk], scene, renderer, options);
}
