import {
	computeAABBFromPositions,
	createMat4,
	decomposeTRS,
	type Quat,
	type Vec3,
} from '../math/index.ts';
import {
	SceneNode,
	type GeometryData,
	type MaterialData,
	type MorphTarget,
	type ResourceHandle,
	type SceneGraph,
	type SkeletonData,
	type TextureData,
	type TextureFilter,
	type TextureWrap,
} from '../core/index.ts';
import { useMeshDeformation, type AnimationClip, type InterpolationMode, type KeyframeTrack, type TrackPath } from '../animation/index.ts';
import { registerMaterial, uploadGeometry, uploadTexture, type Renderer } from '../renderer/index.ts';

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
}

export interface LoadedGLTFScene extends Disposable {
	readonly root: SceneNode;
	readonly geometries: readonly ResourceHandle<GeometryData>[];
	readonly materials: readonly ResourceHandle<MaterialData>[];
	readonly textures: readonly ResourceHandle<TextureData>[];
	readonly skins: readonly SkeletonData[];
	readonly animations: readonly AnimationClip[];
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

interface GLTFBufferView {
	readonly buffer: number;
	readonly byteOffset?: number;
	readonly byteLength: number;
	readonly byteStride?: number;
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
}

interface GLTFMaterial {
	readonly name?: string;
	readonly doubleSided?: boolean;
	readonly alphaMode?: 'OPAQUE' | 'MASK' | 'BLEND';
	readonly alphaCutoff?: number;
	readonly emissiveFactor?: [number, number, number];
	readonly pbrMetallicRoughness?: {
		readonly baseColorFactor?: [number, number, number, number];
		readonly metallicFactor?: number;
		readonly roughnessFactor?: number;
		readonly baseColorTexture?: { readonly index: number };
		readonly metallicRoughnessTexture?: { readonly index: number };
	};
}

interface GLTFPrimitive {
	readonly attributes: Record<string, number>;
	readonly indices?: number;
	readonly material?: number;
	readonly mode?: number;
	readonly targets?: readonly Record<string, number>[];
}

interface GLTFMesh {
	readonly name?: string;
	readonly primitives: readonly GLTFPrimitive[];
	readonly weights?: readonly number[];
}

interface GLTFNode {
	readonly name?: string;
	readonly mesh?: number;
	readonly skin?: number;
	readonly weights?: readonly number[];
	readonly children?: readonly number[];
	readonly translation?: [number, number, number];
	readonly rotation?: [number, number, number, number];
	readonly scale?: [number, number, number];
	readonly matrix?: readonly number[];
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
	readonly skins?: readonly GLTFSkin[];
	readonly animations?: readonly GLTFAnimation[];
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
	return raw;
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

async function defaultDecodeImage(bytes: Uint8Array, mimeType: string): Promise<TextureData> {
	if (typeof createImageBitmap !== 'function') {
		throw new Error('ather3d/gltf: image decoding requires browser createImageBitmap or options.decodeImage');
	}
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	const blob = new Blob([copy], { type: mimeType });
	const bitmap = await createImageBitmap(blob);
	try {
		const w = bitmap.width;
		const h = bitmap.height;
		const canvas =
			typeof OffscreenCanvas !== 'undefined'
				? new OffscreenCanvas(w, h)
				: Object.assign(document.createElement('canvas'), { width: w, height: h });
		const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
		if (!ctx) throw new Error('ather3d/gltf: failed to create 2D canvas for image decode');
		ctx.drawImage(bitmap, 0, 0);
		const imgData = ctx.getImageData(0, 0, w, h);
		return {
			width: w,
			height: h,
			format: 'rgba8unorm-srgb',
			data: new Uint8Array(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength),
			generateMipmaps: true,
		};
	} finally {
		bitmap.close();
	}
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
	const doc = rawJson as unknown as GLTFDocument;
	const castShadow = options.castShadow ?? true;
	const receiveShadow = options.receiveShadow ?? true;

	const textures: ResourceHandle<TextureData>[] = [];
	const materials: ResourceHandle<MaterialData>[] = [];
	const geometries: ResourceHandle<GeometryData>[] = [];
	const root = new SceneNode({ name: 'gltf:root' });

	const cleanupPartial = (): void => {
		root.dispose();
		for (const g of geometries) g.release();
		for (const m of materials) m.release();
		for (const t of textures) t.release();
	};

	try {
		checkAborted(signal);

		// 1. Decode embedded textures. Base color is sRGB; metallic-roughness holds linear data
		// (glTF 2.0 §3.9), so a texture is uploaded once per color space its materials need.
		const srgbTextures = new Set<number>();
		const linearTextures = new Set<number>();
		for (const m of doc.materials ?? []) {
			const p = m.pbrMetallicRoughness;
			if (p?.baseColorTexture !== undefined) srgbTextures.add(p.baseColorTexture.index);
			if (p?.metallicRoughnessTexture !== undefined) linearTextures.add(p.metallicRoughnessTexture.index);
		}
		const srgbTextureByIndex = new Map<number, ResourceHandle<TextureData>>();
		const linearTextureByIndex = new Map<number, ResourceHandle<TextureData>>();
		const gltfTextures = doc.textures ?? [];
		for (let i = 0; i < gltfTextures.length; i++) {
			checkAborted(signal);
			const texDef = gltfTextures[i]!;
			if (texDef.source === undefined) continue;
			const imgDef = doc.images?.[texDef.source];
			if (!imgDef) continue;

			let bytes: Uint8Array;
			let mime = imgDef.mimeType ?? 'image/png';
			if (imgDef.bufferView !== undefined) {
				const bv = doc.bufferViews?.[imgDef.bufferView];
				if (!bv) continue;
				const buf = buffers[bv.buffer];
				if (!buf) continue;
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
					continue;
				}
			} else {
				continue;
			}
			checkAborted(signal);
			const decode = options.decodeImage ?? defaultDecodeImage;
			const decoded = await decode(bytes, mime);
			checkAborted(signal);

			const sampler = texDef.sampler !== undefined ? doc.samplers?.[texDef.sampler] : undefined;
			const texData: TextureData = {
				...decoded,
				magFilter: sampler ? mapFilter(sampler.magFilter) : (decoded.magFilter ?? 'linear'),
				minFilter: sampler ? mapFilter(sampler.minFilter) : (decoded.minFilter ?? 'linear'),
				wrapS: sampler ? mapWrap(sampler.wrapS) : (decoded.wrapS ?? 'repeat'),
				wrapT: sampler ? mapWrap(sampler.wrapT) : (decoded.wrapT ?? 'repeat'),
			};
			const is8Bit = texData.format === 'rgba8unorm' || texData.format === 'rgba8unorm-srgb';
			const wantsLinear = linearTextures.has(i);
			const wantsSrgb = srgbTextures.has(i) || !wantsLinear;
			if (wantsSrgb) {
				const srgbData: TextureData = is8Bit ? { ...texData, format: 'rgba8unorm-srgb' } : texData;
				const handle = uploadTexture(scene, renderer, `gltf:tex:${i}`, srgbData);
				textures.push(handle);
				srgbTextureByIndex.set(i, handle);
			}
			if (wantsLinear) {
				const linearData: TextureData = is8Bit ? { ...texData, format: 'rgba8unorm' } : texData;
				const handle = uploadTexture(scene, renderer, wantsSrgb ? `gltf:tex:${i}:linear` : `gltf:tex:${i}`, linearData);
				textures.push(handle);
				linearTextureByIndex.set(i, handle);
			}
		}

		// 2. Register PBR materials
		const materialByIndex = new Map<number, ResourceHandle<MaterialData>>();
		const gltfMaterials = doc.materials ?? [];
		for (let i = 0; i < gltfMaterials.length; i++) {
			checkAborted(signal);
			const mDef = gltfMaterials[i]!;
			const pbr = mDef.pbrMetallicRoughness;
			const baseTex = pbr?.baseColorTexture !== undefined ? srgbTextureByIndex.get(pbr.baseColorTexture.index) : undefined;
			const mrTex = pbr?.metallicRoughnessTexture !== undefined ? linearTextureByIndex.get(pbr.metallicRoughnessTexture.index) : undefined;
			const alphaMode =
				mDef.alphaMode === 'MASK' ? 'mask' :
				mDef.alphaMode === 'BLEND' ? 'blend' : 'opaque';
			const matData: MaterialData = {
				baseColor: pbr?.baseColorFactor ? [...pbr.baseColorFactor] : [1, 1, 1, 1],
				metallic: pbr?.metallicFactor ?? 1.0,
				roughness: pbr?.roughnessFactor ?? 1.0,
				castsShadow: castShadow,
				doubleSided: mDef.doubleSided === true,
				alphaMode,
				...(mDef.alphaCutoff !== undefined ? { alphaCutoff: mDef.alphaCutoff } : {}),
				...(mDef.emissiveFactor !== undefined ? { emissiveFactor: [...mDef.emissiveFactor] } : {}),
				...(baseTex !== undefined ? { baseColorTexture: baseTex } : {}),
				...(mrTex !== undefined ? { metallicRoughnessTexture: mrTex } : {}),
			};
			const handle = registerMaterial(scene, mDef.name ?? `gltf:mat:${i}`, matData);
			materials.push(handle);
			materialByIndex.set(i, handle);
		}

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

		// 3. Upload mesh primitives
		const meshPrimitives = new Map<number, Array<{ geometry: ResourceHandle<GeometryData>; material: ResourceHandle<MaterialData> }>>();
		const gltfMeshes = doc.meshes ?? [];
		for (let mi = 0; mi < gltfMeshes.length; mi++) {
			checkAborted(signal);
			const meshDef = gltfMeshes[mi]!;
			const list: Array<{ geometry: ResourceHandle<GeometryData>; material: ResourceHandle<MaterialData> }> = [];
			for (let pi = 0; pi < meshDef.primitives.length; pi++) {
				const prim = meshDef.primitives[pi]!;
				const mode = prim.mode ?? 4;
				// Only triangle topologies (TRIANGLES=4, TRIANGLE_STRIP=5, TRIANGLE_FAN=6) are renderable meshes;
				// skip POINTS (0) and LINES (1..3) instead of interpreting them as triangles.
				if (mode !== 4 && mode !== 5 && mode !== 6) continue;
				const posAcc = prim.attributes['POSITION'];
				if (posAcc === undefined) continue;
				const positions = readAccessorAsFloat32(doc, buffers, posAcc);
				const vertCount = Math.floor(positions.length / 3);
				let rawIndices: Uint16Array | Uint32Array;
				if (prim.indices !== undefined) {
					rawIndices = readAccessorAsIndices(doc, buffers, prim.indices);
				} else {
					rawIndices = vertCount > 65535 ? new Uint32Array(vertCount) : new Uint16Array(vertCount);
					for (let k = 0; k < vertCount; k++) rawIndices[k] = k;
				}
				const indices = triangulateIndices(rawIndices, mode);
				const normals =
					prim.attributes['NORMAL'] !== undefined
						? readAccessorAsFloat32(doc, buffers, prim.attributes['NORMAL']!)
						: computeSmoothNormals(positions, indices);
				const uvs =
					prim.attributes['TEXCOORD_0'] !== undefined
						? readAccessorAsFloat32(doc, buffers, prim.attributes['TEXCOORD_0']!)
						: undefined;
				const joints =
					prim.attributes['JOINTS_0'] !== undefined
						? readAccessorAsUint16(doc, buffers, prim.attributes['JOINTS_0']!)
						: undefined;
				const weights =
					prim.attributes['WEIGHTS_0'] !== undefined
						? readAccessorAsFloat32(doc, buffers, prim.attributes['WEIGHTS_0']!, true)
						: undefined;
				let morphTargets: MorphTarget[] | undefined;
				if (prim.targets && prim.targets.length > 0) {
					morphTargets = prim.targets.map((t) => ({
						...(t['POSITION'] !== undefined ? { positions: readAccessorAsFloat32(doc, buffers, t['POSITION']!) } : {}),
						...(t['NORMAL'] !== undefined ? { normals: readAccessorAsFloat32(doc, buffers, t['NORMAL']!) } : {}),
					}));
				}

				const geomData: GeometryData = {
					positions,
					normals,
					...(uvs !== undefined ? { uvs } : {}),
					indices,
					bounds: computeAABBFromPositions(positions),
					...(joints !== undefined ? { joints } : {}),
					...(weights !== undefined ? { weights } : {}),
					...(morphTargets !== undefined ? { morphTargets } : {}),
				};
				const gHandle = uploadGeometry(scene, renderer, `${meshDef.name ?? `gltf:mesh:${mi}`}:p${pi}`, geomData);
				geometries.push(gHandle);
				const mHandle = prim.material !== undefined ? (materialByIndex.get(prim.material) ?? getDefaultMaterial()) : getDefaultMaterial();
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

		// Wire node children, meshes, skins, and initial morph weights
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
							},
						}));
					}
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
		const VALID_PATHS = new Set<TrackPath>(['translation', 'rotation', 'scale', 'weights']);
		for (let ai = 0; ai < (doc.animations ?? []).length; ai++) {
			const aDef = doc.animations![ai]!;
			const tracks: KeyframeTrack[] = [];
			let duration = 0;
			for (const ch of aDef.channels) {
				if (ch.target.node === undefined) continue;
				if (!VALID_PATHS.has(ch.target.path as TrackPath)) continue;
				const target = nodeByIndex.get(ch.target.node);
				const sampler = aDef.samplers[ch.sampler];
				if (!target || !sampler) continue;
				const path = ch.target.path as TrackPath;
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
