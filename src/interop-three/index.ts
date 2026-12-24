import { computeAABBFromPositions, type Vec3 } from '../math/index.ts';
import {
	SceneNode,
	type GeometryData,
	type LightAttachment,
	type MaterialData,
	type ResourceHandle,
	type SceneGraph,
	type TextureData,
	type TextureFilter,
	type TextureTransform,
	type TextureWrap,
} from '../core/index.ts';
import {
	lambertShading,
	matcapShading,
	phongShading,
	physicalShading,
	toonShading,
	unlitShading,
	useExtraMaps,
	useShadingModel,
	type MaterialTextureSlot,
	type ShadingModel,
	type ShadingModelDef,
} from '../shading/index.ts';
import { registerMaterial, uploadGeometry, uploadTexture, useBackgroundTextures, type Renderer } from '../renderer/index.ts';

/** Three.js material `type` → matching ather3d shading model. Anything else imports as PBR. */
const THREE_SHADING: Readonly<Record<string, ShadingModelDef>> = {
	MeshBasicMaterial: unlitShading,
	MeshLambertMaterial: lambertShading,
	MeshPhongMaterial: phongShading,
	MeshToonMaterial: toonShading,
	MeshMatcapMaterial: matcapShading,
	MeshPhysicalMaterial: physicalShading,
};

/** Structural duck-typed interfaces for zero-dependency Three.js interop. */
export interface ThreeAttributeLike {
	readonly array: ArrayLike<number> & ArrayBufferView;
	readonly itemSize: number;
}

export interface ThreeGeometryLike {
	readonly attributes: {
		readonly position?: ThreeAttributeLike;
		readonly normal?: ThreeAttributeLike;
		readonly uv?: ThreeAttributeLike;
		readonly uv1?: ThreeAttributeLike;
		/** The third UV set (r151+). Without `uv1`, the second set (older Three.js). */
		readonly uv2?: ThreeAttributeLike;
		readonly uv3?: ThreeAttributeLike;
	};
	readonly index?: ThreeAttributeLike | null;
}

/**
 * A texture's image: raw pixels (`DataTexture`, `ImageData`), or anything a 2D canvas can draw (an `<img>`,
 * `ImageBitmap`, canvas, `OffscreenCanvas`, `<video>` frame or `VideoFrame`), whose pixels the importer reads back.
 */
export interface ThreeImageLike {
	readonly width?: number;
	readonly height?: number;
	readonly data?: Uint8Array | Uint8ClampedArray | Uint16Array | Float32Array;
	/** `<img>`: its decoded size, and whether it finished loading. */
	readonly naturalWidth?: number;
	readonly naturalHeight?: number;
	readonly complete?: boolean;
	/** `<video>`: its frame size, and how much has loaded (`2` and up: a frame to draw). */
	readonly videoWidth?: number;
	readonly videoHeight?: number;
	readonly readyState?: number;
	/** `VideoFrame`: its size. */
	readonly displayWidth?: number;
	readonly displayHeight?: number;
	/** `<img>`: resolves once the image is decoded (`whenThreeImagesReady` awaits it). */
	decode?(): Promise<void>;
	addEventListener?(type: string, listener: () => void, options?: { once?: boolean }): void;
}

const warned = new Set<string>();
const warnOnce = (msg: string): void => {
	if (!warned.has(msg)) {
		warned.add(msg);
		console.warn(`ather3d: ${msg}`);
	}
};

/**
 * `img` as raw pixels: itself when it has them, else drawn on a 2D canvas and read back (8-bit RGBA, not premultiplied).
 * `null` when it isn't loaded yet, can't be read (a cross-origin image without CORS), or there is no canvas (Node).
 */
function imagePixels(img: ThreeImageLike): ThreeImageLike | null {
	if (img.data) return img;
	const w = img.naturalWidth ?? img.videoWidth ?? img.displayWidth ?? img.width ?? 0;
	const h = img.naturalHeight ?? img.videoHeight ?? img.displayHeight ?? img.height ?? 0;
	if (img.complete === false || (img.readyState ?? 2) < 2 || !(w > 0 && h > 0)) {
		warnOnce('a Three.js texture image is not loaded yet, so it was skipped: await whenThreeImagesReady(scene) before importing.');
		return null;
	}
	const g = globalThis as { OffscreenCanvas?: typeof OffscreenCanvas; document?: Document };
	const canvas = g.OffscreenCanvas ? new g.OffscreenCanvas(w, h) : g.document?.createElement('canvas');
	if (!canvas) return null;
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | null;
	if (!ctx) return null;
	try {
		ctx.drawImage(img as CanvasImageSource, 0, 0, w, h);
		return ctx.getImageData(0, 0, w, h);
	} catch (e) {
		warnOnce(`could not read a Three.js texture image's pixels (${(e as Error).message}); cross-origin images need crossOrigin = 'anonymous' and CORS headers.`);
		return null;
	}
}

type ThreeTextureRef = Pick<ThreeTextureLike, 'image'>;

/**
 * Resolves once every image in `root`'s textures (materials, `background`, `environment`) has loaded, so
 * `importThreeScene()` can read them: `<img>`s are decoded and `<video>`s have a frame. Images that fail to load are
 * skipped (the importer leaves their textures out).
 */
export async function whenThreeImagesReady(root: ThreeObject3DLike): Promise<void> {
	const waits: Promise<void>[] = [];
	const seen = new Set<object>();
	const visitTexture = (t: unknown): void => {
		if (!t || typeof t !== 'object' || seen.has(t) || !('image' in t)) return;
		seen.add(t);
		const image = (t as ThreeTextureRef).image;
		for (const img of Array.isArray(image) ? image : [image]) {
			if (!img || img.data) continue;
			if (img.complete === false && img.decode) waits.push(img.decode().catch(() => {}));
			else if ((img.readyState ?? 2) < 2 && img.addEventListener)
				waits.push(new Promise((done) => {
					img.addEventListener!('loadeddata', done, { once: true });
					img.addEventListener!('error', done, { once: true });
				}));
		}
	};
	const visit = (obj: ThreeObject3DLike): void => {
		visitTexture(obj.background);
		visitTexture(obj.environment);
		const mats = obj.material ? (Array.isArray(obj.material) ? obj.material : [obj.material]) : [];
		for (const m of mats as ThreeMaterialLike[]) for (const v of Object.values(m)) visitTexture(v);
		obj.children.forEach(visit);
	};
	visit(root);
	await Promise.all(waits);
}

export interface ThreeTextureLike {
	/** The pixels; for a `CubeTexture`, its 6 square faces (+X, −X, +Y, −Y, +Z, −Z). */
	readonly image?: ThreeImageLike | readonly ThreeImageLike[] | null;
	/** `true` for a Three.js `CubeTexture`. */
	readonly isCubeTexture?: boolean;
	/** `'srgb'` for sRGB color data (Three.js `SRGBColorSpace`). */
	readonly colorSpace?: string;
	/** Three.js wrap mode (`1000` Repeat, `1001` ClampToEdge, `1002` MirroredRepeat) or `TextureWrap`. */
	readonly wrapS?: number | TextureWrap;
	readonly wrapT?: number | TextureWrap;
	/** Three.js filter mode (`1003`/`1004`/`1005` Nearest*, `1006`/`1007`/`1008` Linear*) or `TextureFilter`. */
	readonly magFilter?: number | TextureFilter;
	readonly minFilter?: number | TextureFilter;
	readonly generateMipmaps?: boolean;
	readonly offset?: { readonly x: number; readonly y: number };
	readonly repeat?: { readonly x: number; readonly y: number };
	readonly rotation?: number;
	/** Rotation pivot (default `(0, 0)`). */
	readonly center?: { readonly x: number; readonly y: number };
	/** With `matrixAutoUpdate: false`, the UV transform used as-is (column-major `Matrix3` elements), as Three.js's glTF loader sets it. */
	readonly matrix?: { readonly elements: ArrayLike<number> };
	readonly matrixAutoUpdate?: boolean;
	/** UV channel (`0` to `3`, Three.js r151+). */
	readonly channel?: number;
	/** `true`: the image's first row is its top, shown at `v = 1` (Three.js's default for image textures; `DataTexture`s default to `false`). */
	readonly flipY?: boolean;
	/** Anisotropic filtering samples (default `1`). */
	readonly anisotropy?: number;
	/**
	 * Three.js mapping: `300` UV (a background drawn over the screen), `301`/`303` cube/equirectangular reflection,
	 * `302`/`304` cube/equirectangular refraction (an `envMap` looked up along the refracted view ray).
	 */
	readonly mapping?: number;
}

export interface ThreeMaterialLike {
	readonly type?: string;
	readonly color?: { readonly r: number; readonly g: number; readonly b: number };
	readonly emissive?: { readonly r: number; readonly g: number; readonly b: number };
	readonly emissiveIntensity?: number;
	readonly specular?: { readonly r: number; readonly g: number; readonly b: number };
	readonly specularIntensity?: number;
	readonly shininess?: number;
	readonly metalness?: number;
	readonly roughness?: number;
	readonly opacity?: number;
	readonly transparent?: boolean;
	readonly alphaTest?: number;
	readonly side?: number;
	readonly map?: ThreeTextureLike | null;
	readonly alphaMap?: ThreeTextureLike | null;
	readonly normalMap?: ThreeTextureLike | null;
	readonly normalScale?: number | { readonly x: number; readonly y: number };
	/** `0` tangent-space (default), `1` object-space (Three.js `ObjectSpaceNormalMap`). */
	readonly normalMapType?: number;
	readonly bumpMap?: ThreeTextureLike | null;
	readonly bumpScale?: number;
	readonly displacementMap?: ThreeTextureLike | null;
	readonly displacementScale?: number;
	readonly displacementBias?: number;
	readonly aoMap?: ThreeTextureLike | null;
	readonly aoMapIntensity?: number;
	readonly lightMap?: ThreeTextureLike | null;
	readonly lightMapIntensity?: number;
	readonly emissiveMap?: ThreeTextureLike | null;
	readonly roughnessMap?: ThreeTextureLike | null;
	readonly metalnessMap?: ThreeTextureLike | null;
	readonly specularMap?: ThreeTextureLike | null;
	/** Matcap image (sRGB). */
	readonly matcap?: ThreeTextureLike | null;
	/** Toon lighting ramp (red channel). */
	readonly gradientMap?: ThreeTextureLike | null;
	/** Physical dielectric specular strength (A channel), like glTF `KHR_materials_specular`. */
	readonly specularIntensityMap?: ThreeTextureLike | null;
	/** Physical dielectric specular tint (RGB, sRGB). */
	readonly specularColorMap?: ThreeTextureLike | null;
	readonly envMap?: ThreeTextureLike | null;
	readonly envMapIntensity?: number;
	/** Basic / Lambert / Phong: how `envMap` blends in (`0` Multiply, the default, `1` Mix, `2` Add). */
	readonly combine?: number;
	/** Basic / Lambert / Phong: `envMap` blend weight (default `1`). */
	readonly reflectivity?: number;
	/** Basic / Lambert / Phong: refraction ratio for refraction-mapped `envMap`s (default `0.98`). */
	readonly refractionRatio?: number;
	readonly envMapRotation?: number | { readonly x?: number; readonly y: number; readonly z?: number };
	readonly clearcoat?: number;
	readonly clearcoatMap?: ThreeTextureLike | null;
	readonly clearcoatRoughness?: number;
	readonly clearcoatRoughnessMap?: ThreeTextureLike | null;
	readonly clearcoatNormalMap?: ThreeTextureLike | null;
	readonly clearcoatNormalScale?: number | { readonly x: number; readonly y: number };
	readonly sheen?: number;
	readonly sheenColor?: { readonly r: number; readonly g: number; readonly b: number };
	readonly sheenColorMap?: ThreeTextureLike | null;
	readonly sheenRoughness?: number;
	readonly sheenRoughnessMap?: ThreeTextureLike | null;
	readonly ior?: number;
	readonly transmission?: number;
	readonly transmissionMap?: ThreeTextureLike | null;
	readonly iridescence?: number;
	readonly iridescenceMap?: ThreeTextureLike | null;
	readonly iridescenceIOR?: number;
	readonly iridescenceThicknessRange?: readonly [number, number];
	readonly iridescenceThicknessMap?: ThreeTextureLike | null;
	readonly thickness?: number;
	readonly thicknessMap?: ThreeTextureLike | null;
	readonly attenuationDistance?: number;
	readonly attenuationColor?: { readonly r: number; readonly g: number; readonly b: number };
	readonly anisotropy?: number;
	readonly anisotropyRotation?: number;
	readonly anisotropyMap?: ThreeTextureLike | null;
	readonly dispersion?: number;
}

export interface ThreeObject3DLike {
	readonly name?: string;
	readonly visible?: boolean;
	readonly position: { readonly x: number; readonly y: number; readonly z: number };
	readonly quaternion: { readonly x: number; readonly y: number; readonly z: number; readonly w: number };
	readonly scale: { readonly x: number; readonly y: number; readonly z: number };
	readonly children: readonly ThreeObject3DLike[];
	readonly geometry?: ThreeGeometryLike;
	readonly material?: ThreeMaterialLike | readonly ThreeMaterialLike[];
	readonly castShadow?: boolean;
	readonly receiveShadow?: boolean;
	/** Optional scene-level equirectangular environment texture (Three.js `Scene.environment`). */
	readonly environment?: ThreeTextureLike | null;
	readonly environmentIntensity?: number;
	readonly environmentRotation?: number | { readonly x?: number; readonly y: number; readonly z?: number };
	/** Scene background (Three.js `Scene.background`): a `Color` or a texture. */
	readonly background?: ThreeColorLike | ThreeTextureLike | null;
	readonly backgroundIntensity?: number;
	readonly backgroundBlurriness?: number;
	readonly backgroundRotation?: number | { readonly x?: number; readonly y: number; readonly z?: number };
	/** Three.js class name, e.g. `'PointLight'`. Lights are recognised by it. */
	readonly type?: string;
	readonly color?: ThreeColorLike;
	readonly groundColor?: ThreeColorLike;
	readonly intensity?: number;
	readonly distance?: number;
	readonly decay?: number;
	readonly angle?: number;
	readonly penumbra?: number;
	/** Directional / spot light target. Its `position` is read as a world position (true unless the target was re-parented). */
	readonly target?: { readonly position: { readonly x: number; readonly y: number; readonly z: number } };
}

export interface ThreeColorLike {
	readonly r: number;
	readonly g: number;
	readonly b: number;
}

const rgb = (c: ThreeColorLike | undefined): Vec3 => (c ? [c.r, c.g, c.b] : [1, 1, 1]);

/**
 * Converts a Three.js light to the matching ather3d light attachment, or returns `null` for
 * anything that is not a supported light. Three.js multiplies ambient and hemisphere light by
 * the Lambert `1 / π` term and ather3d does not, so their intensities are divided by π to look
 * the same. Hemisphere lights always blend along world +Y here. Point-light shadows are dropped.
 */
export function importThreeLight(src: ThreeObject3DLike): LightAttachment | null {
	const intensity = src.intensity ?? 1;
	const target: Vec3 | undefined = src.target ? [src.target.position.x, src.target.position.y, src.target.position.z] : undefined;
	switch (src.type) {
		case 'DirectionalLight':
			return { kind: 'directional-light', color: rgb(src.color), intensity, castShadow: src.castShadow ?? false, ...(target ? { target } : {}) };
		case 'PointLight':
			return { kind: 'point-light', color: rgb(src.color), intensity, ...(src.castShadow ? { castShadow: true } : {}), range: src.distance ?? 0, decay: src.decay ?? 2 };
		case 'SpotLight':
			return {
				kind: 'spot-light',
				color: rgb(src.color),
				intensity,
				castShadow: src.castShadow ?? false,
				...(target ? { target } : {}),
				angle: src.angle ?? Math.PI / 3,
				penumbra: src.penumbra ?? 0,
				range: src.distance ?? 0,
				decay: src.decay ?? 2,
			};
		case 'AmbientLight':
			return { kind: 'ambient-light', color: rgb(src.color), intensity: intensity / Math.PI };
		case 'HemisphereLight':
			return { kind: 'hemisphere-light', skyColor: rgb(src.color), groundColor: rgb(src.groundColor), intensity: intensity / Math.PI };
		default:
			return null;
	}
}

/**
 * Zero-copy import of a Three.js `BufferGeometry` — reuses underlying
 * `Float32Array` / `Uint16Array` / `Uint32Array` views directly when typed.
 */
export function importThreeGeometry(src: ThreeGeometryLike): GeometryData {
	const posAttr = src.attributes.position;
	if (!posAttr || !(posAttr.array instanceof Float32Array)) {
		throw new Error('ather3d/interop-three: geometry requires Float32Array position attribute');
	}
	const positions = posAttr.array;
	const normals =
		src.attributes.normal?.array instanceof Float32Array
			? src.attributes.normal.array
			: new Float32Array(positions.length);

	let indices: Uint16Array | Uint32Array;
	if (src.index?.array instanceof Uint16Array || src.index?.array instanceof Uint32Array) {
		indices = src.index.array;
	} else {
		const count = positions.length / 3;
		indices = count > 65535 ? new Uint32Array(count) : new Uint16Array(count);
		for (let i = 0; i < count; i++) indices[i] = i;
	}

	const uvs = src.attributes.uv?.array instanceof Float32Array ? src.attributes.uv.array : undefined;
	const a = src.attributes;
	// Before r151 Three.js named its second UV set `uv2`; from r151 that is the third, after `uv1`.
	const f32 = (attr: ThreeAttributeLike | undefined) => (attr?.array instanceof Float32Array ? attr.array : undefined);
	const uvs1 = f32(a.uv1 ?? a.uv2);
	const uvs2 = a.uv1 ? f32(a.uv2) : undefined;
	const uvs3 = f32(a.uv3);

	return {
		positions,
		normals,
		...(uvs ? { uvs } : {}),
		...(uvs1 ? { uvs1 } : {}),
		...(uvs2 ? { uvs2 } : {}),
		...(uvs3 ? { uvs3 } : {}),
		indices,
		bounds: computeAABBFromPositions(positions),
	};
}

export interface ImportThreeOptions {
	/** Optional renderer used to upload imported pixel textures onto the GPU. */
	readonly renderer?: Renderer;
	/**
	 * Custom resolver for Three.js `Texture` objects, used instead of `importThreeTexture` (which reads pixel data and,
	 * in the browser, images). Return the pixels as decoded, row 0 at the image's top: the importer applies `flipY` by
	 * flipping the texture's UVs (data from `importThreeTexture`, which reverses the rows itself, is left alone). Cube
	 * faces need Three.js's mirrored layout, which `importThreeTexture` builds.
	 */
	readonly resolveTexture?: (texture: ThreeTextureLike, srgb: boolean) => ResourceHandle<TextureData> | undefined;
}

function mapThreeWrap(w: number | TextureWrap | undefined): TextureWrap | undefined {
	if (typeof w === 'string') return w;
	if (w === 1000) return 'repeat';
	if (w === 1001) return 'clamp-to-edge';
	if (w === 1002) return 'mirrored-repeat';
	return undefined;
}

function mapThreeFilter(f: number | TextureFilter | undefined): TextureFilter | undefined {
	if (typeof f === 'string') return f;
	if (f === 1003 || f === 1004 || f === 1005) return 'nearest';
	if (f === 1006 || f === 1007 || f === 1008) return 'linear';
	return undefined;
}

/**
 * Converts a Three.js texture into `TextureData`: a `DataTexture` or `ImageData`'s pixels, or an image-backed
 * texture's (an `<img>`, `ImageBitmap`, canvas or video frame, drawn on a 2D canvas and read back in the browser).
 * Returns `null` when there are no pixels to read (an image not loaded yet, a cross-origin image, or no canvas).
 */
export function importThreeTexture(src: ThreeTextureLike, defaultSrgb = false): TextureData | null {
	const faces = (Array.isArray(src.image) ? src.image : [src.image]).map((f) => f && imagePixels(f));
	const cube = !!src.isCubeTexture && faces.length === 6;
	const img = faces[0] as ThreeImageLike | null | undefined;
	const raw = img?.data;
	const width = img?.width ?? 0;
	const height = img?.height ?? 0;
	if (!raw || width <= 0 || height <= 0 || (Array.isArray(src.image) && !cube)) return null;
	const isFloat = raw instanceof Float32Array || raw instanceof Uint16Array;
	const srgb = !isFloat && (src.colorSpace ? src.colorSpace === 'srgb' : defaultSrgb);
	const u8 = (a: NonNullable<ThreeImageLike['data']>) => (a instanceof Uint8ClampedArray ? new Uint8Array(a.buffer, a.byteOffset, a.byteLength) : a);
	let data = u8(raw);
	const row = width * 4;
	const make = (n: number) => new (data.constructor as new (n: number) => typeof data)(n);
	let flippedRows = false;
	if (cube) {
		// Three.js looks its own cube textures up with x negated: swap the ±X faces and mirror every face.
		const size = row * height;
		const out = make(size * 6);
		for (let f = 0; f < 6; f++) {
			const face = faces[f === 0 ? 1 : f === 1 ? 0 : f]?.data;
			if (!face || face.length !== size || u8(face).constructor !== data.constructor) return null;
			const fd = u8(face);
			for (let y = 0; y < height; y++)
				for (let x = 0; x < width; x++) out.set(fd.subarray(y * row + x * 4, y * row + x * 4 + 4), f * size + y * row + (width - 1 - x) * 4);
		}
		data = out;
	} else if (src.flipY) {
		// ather3d samples row 0 at v = 0; Three.js's flipY puts it at v = 1, so the rows are reversed.
		const flipped = make(data.length);
		for (let y = 0; y < height; y++) flipped.set(data.subarray((height - 1 - y) * row, (height - y) * row), y * row);
		data = flipped;
		flippedRows = true;
	}
	const wrapS = mapThreeWrap(src.wrapS);
	const wrapT = mapThreeWrap(src.wrapT);
	const magFilter = mapThreeFilter(src.magFilter);
	const minFilter = mapThreeFilter(src.minFilter);
	const out: TextureData = {
		width,
		height,
		format: isFloat ? 'rgba16float' : srgb ? 'rgba8unorm-srgb' : 'rgba8unorm',
		data,
		...(wrapS ? { wrapS } : {}),
		...(wrapT ? { wrapT } : {}),
		...(magFilter ? { magFilter } : {}),
		...(minFilter ? { minFilter } : {}),
		...(src.generateMipmaps !== undefined ? { generateMipmaps: src.generateMipmaps } : {}),
		...((src.anisotropy ?? 1) > 1 ? { anisotropy: src.anisotropy } : {}),
		...(cube ? { cube } : {}),
	};
	if (flippedRows) rowFlipped.add(out);
	return out;
}

/** Texture data whose rows `importThreeTexture` already reversed for `flipY` (the importer flips every other texture's UVs). */
const rowFlipped = new WeakSet<TextureData>();

type UVMatrix = [number, number, number, number, number, number];

/**
 * Three.js's UV matrix for `tex`, as Matrix3.setUvTransform builds it (or as given), in column-major
 * `[a, b, c, d, tx, ty]`, then `v` flipped for `flipY` when `h`'s pixels weren't reversed by `importThreeTexture`.
 */
function threeUVMatrix(tex: ThreeTextureLike, h: ResourceHandle<TextureData>): UVMatrix {
	let m: UVMatrix;
	const e = tex.matrixAutoUpdate === false ? tex.matrix?.elements : undefined;
	if (e && e.length >= 9) {
		m = [e[0]!, e[1]!, e[3]!, e[4]!, e[6]!, e[7]!];
	} else {
		const tx = tex.offset?.x ?? 0, ty = tex.offset?.y ?? 0, sx = tex.repeat?.x ?? 1, sy = tex.repeat?.y ?? 1;
		const cx = tex.center?.x ?? 0, cy = tex.center?.y ?? 0, r = tex.rotation ?? 0;
		const co = Math.cos(r), si = Math.sin(r);
		m = [sx * co, -sy * si, sx * si, sy * co, -sx * (co * cx + si * cy) + cx + tx, -sy * (-si * cx + co * cy) + cy + ty];
	}
	return tex.flipY && !h.value.cube && !rowFlipped.has(h.value) ? [m[0], -m[1], m[2], -m[3], m[4], 1 - m[5]] : m;
}

function threeTextureTransform(tex: ThreeTextureLike, h: ResourceHandle<TextureData>, defaultChannel: 0 | 1 = 0): TextureTransform | undefined {
	const c = tex.channel;
	const ch = c === 0 || c === 1 || c === 2 || c === 3 ? c : defaultChannel;
	const m = threeUVMatrix(tex, h);
	const [a, b, cc, d, tx, ty] = m;
	const identity = a === 1 && b === 0 && cc === 0 && d === 1 && tx === 0 && ty === 0;
	if (identity && ch === 0) return undefined;
	// Without rotation or shear, plain offset and scale (glTF's form) say the same thing.
	const plain = b === 0 && cc === 0;
	return {
		...(identity ? {} : plain ? { ...(tx || ty ? { offset: [tx, ty] as const } : {}), ...(a !== 1 || d !== 1 ? { scale: [a, d] as const } : {}) } : { matrix: m }),
		...(ch ? { texCoord: ch } : {}),
	};
}

function envRotationRadians(rot: number | { readonly y: number } | undefined): number | undefined {
	if (typeof rot === 'number') return rot;
	if (rot && typeof rot.y === 'number') return rot.y;
	return undefined;
}

export function importThreeMaterial(
	src: ThreeMaterialLike | undefined,
	options?: Pick<ImportThreeOptions, 'resolveTexture'>,
): MaterialData {
	const def = THREE_SHADING[src?.type ?? ''];
	if (def) useShadingModel(def);
	useExtraMaps();
	const shading: ShadingModel = def?.name ?? 'pbr';
	const resolve = options?.resolveTexture;
	const transforms: Partial<Record<MaterialTextureSlot, TextureTransform>> = {};
	const mapSlot = (
		tex: ThreeTextureLike | null | undefined,
		slot: MaterialTextureSlot,
		srgb: boolean,
		defaultChannel: 0 | 1 = 0,
	): ResourceHandle<TextureData> | undefined => {
		if (!tex || !resolve) return undefined;
		const h = resolve(tex, srgb);
		if (!h) return undefined;
		const xf = threeTextureTransform(tex, h, defaultChannel);
		if (xf) transforms[slot] = xf;
		return h;
	};

	const baseColorTexture = mapSlot(src?.map, 'baseColor', true);
	const alphaTexture = mapSlot(src?.alphaMap, 'alpha', false);
	const normalTexture = mapSlot(src?.normalMap, 'normal', false);
	const bumpTexture = mapSlot(src?.bumpMap, 'bump', false);
	const displacementTexture = mapSlot(src?.displacementMap, 'displacement', false);
	// In Three.js pre-r151, aoMap and lightMap defaulted to UV1; honor explicit `tex.channel` (0 or 1) and default lightMap to channel 1 when unspecified.
	const occlusionTexture = mapSlot(src?.aoMap, 'occlusion', false, 0);
	const lightMapTexture = mapSlot(src?.lightMap, 'lightMap', true, 1);
	const emissiveTexture = mapSlot(src?.emissiveMap, 'emissive', true);
	const sharedMR = src?.roughnessMap && src.roughnessMap === src.metalnessMap;
	const metallicRoughnessTexture = sharedMR ? mapSlot(src?.roughnessMap, 'mr', false) : undefined;
	const roughnessTexture = !sharedMR ? mapSlot(src?.roughnessMap, 'roughness', false) : undefined;
	const metalnessTexture = !sharedMR ? mapSlot(src?.metalnessMap, 'metalness', false) : undefined;
	// Phong's specularMap and the physical specularIntensityMap both land in the `specular` slot.
	const specularTexture = mapSlot(shading === 'physical' ? src?.specularIntensityMap : src?.specularMap, 'specular', false);
	const specularColorTexture = shading === 'physical' ? mapSlot(src?.specularColorMap, 'specularColor', true) : undefined;
	const envMapTexture = mapSlot(src?.envMap, 'envMap', true);
	const gradientTexture = shading === 'toon' ? mapSlot(src?.gradientMap, 'gradient', false) : undefined;
	const matcapTexture = shading === 'matcap' ? mapSlot(src?.matcap, 'matcap', true) : undefined;
	const clearcoatTexture = mapSlot(src?.clearcoatMap, 'clearcoat', false);
	const clearcoatRoughnessTexture = mapSlot(src?.clearcoatRoughnessMap, 'clearcoatRoughness', false);
	const clearcoatNormalTexture = mapSlot(src?.clearcoatNormalMap, 'clearcoatNormal', false);
	const sheenColorTexture = mapSlot(src?.sheenColorMap, 'sheenColor', true);
	const sheenRoughnessTexture = mapSlot(src?.sheenRoughnessMap, 'sheenRoughness', false);
	const transmissionTexture = mapSlot(src?.transmissionMap, 'transmission', false);
	const iridescenceTexture = mapSlot(src?.iridescenceMap, 'iridescence', false);
	const iridescenceThicknessTexture = mapSlot(src?.iridescenceThicknessMap, 'iridescenceThickness', false);
	const thicknessTexture = mapSlot(src?.thicknessMap, 'thickness', false);
	const anisotropyTexture = mapSlot(src?.anisotropyMap, 'anisotropy', false);

	const nScale =
		typeof src?.normalScale === 'number'
			? src.normalScale
			: src?.normalScale
				? Math.abs(src.normalScale.x)
				: undefined;
	const nSignY: 1 | -1 | undefined =
		typeof src?.normalScale === 'object' && src.normalScale !== null && src.normalScale.y < 0 ? -1 : undefined;
	const ccScale =
		typeof src?.clearcoatNormalScale === 'number'
			? src.clearcoatNormalScale
			: src?.clearcoatNormalScale
				? Math.abs(src.clearcoatNormalScale.x)
				: undefined;
	const emScale = src?.emissiveIntensity ?? 1;
	// Basic, Lambert and Phong blend their own envMap in (Three.js combine); scene.environment lights them instead.
	const classic = !!envMapTexture && (shading === 'unlit' || shading === 'lambert' || shading === 'phong');
	const refraction = src?.envMap?.mapping === 302 || src?.envMap?.mapping === 304;
	const envRot = envRotationRadians(src?.envMapRotation);
	const alphaTest = src?.alphaTest ?? 0;

	return {
		shading,
		baseColor: [src?.color?.r ?? 1, src?.color?.g ?? 1, src?.color?.b ?? 1, src?.opacity ?? 1],
		metallic: src?.metalness ?? 0,
		roughness: src?.roughness ?? 0.5,
		// Three.js decides shadow casting per object (Object3D.castShadow), which importThreeScene maps
		// onto the mesh attachment, so every imported material allows it.
		castsShadow: true,
		...(src?.side === 2 ? { doubleSided: true } : {}),
		...(src?.emissive
			? { emissiveFactor: [src.emissive.r * emScale, src.emissive.g * emScale, src.emissive.b * emScale] as [number, number, number] }
			: {}),
		...(src?.specular ? { specularColor: [src.specular.r, src.specular.g, src.specular.b] as [number, number, number] } : {}),
		...(src?.specularIntensity !== undefined ? { specularFactor: src.specularIntensity } : {}),
		...(src?.shininess !== undefined ? { shininess: src.shininess } : {}),
		...(src?.transparent ? { alphaMode: 'blend' as const } : alphaTest > 0 ? { alphaMode: 'mask' as const, alphaCutoff: alphaTest } : {}),
		...(baseColorTexture ? { baseColorTexture } : {}),
		...(alphaTexture ? { alphaTexture } : {}),
		...(normalTexture ? { normalTexture } : {}),
		...(nScale !== undefined ? { normalScale: nScale } : {}),
		...(nSignY !== undefined ? { normalSignY: nSignY } : {}),
		...(src?.normalMapType === 1 ? { normalMapType: 'object' as const } : {}),
		...(bumpTexture ? { bumpTexture } : {}),
		...(src?.bumpScale !== undefined ? { bumpScale: src.bumpScale } : {}),
		...(displacementTexture ? { displacementTexture } : {}),
		...(src?.displacementScale !== undefined ? { displacementScale: src.displacementScale } : {}),
		...(src?.displacementBias !== undefined ? { displacementBias: src.displacementBias } : {}),
		...(occlusionTexture ? { occlusionTexture } : {}),
		...(src?.aoMapIntensity !== undefined ? { occlusionStrength: src.aoMapIntensity } : {}),
		...(lightMapTexture ? { lightMapTexture } : {}),
		...(src?.lightMapIntensity !== undefined ? { lightMapIntensity: src.lightMapIntensity } : {}),
		...(emissiveTexture ? { emissiveTexture } : {}),
		...(metallicRoughnessTexture ? { metallicRoughnessTexture } : {}),
		...(roughnessTexture ? { roughnessTexture } : {}),
		...(metalnessTexture ? { metalnessTexture } : {}),
		...(specularTexture ? { specularTexture } : {}),
		...(specularColorTexture ? { specularColorTexture } : {}),
		...(envMapTexture ? { envMapTexture } : {}),
		...(gradientTexture ? { gradientTexture } : {}),
		...(matcapTexture ? { matcapTexture } : {}),
		...(src?.envMapIntensity !== undefined ? { envMapIntensity: src.envMapIntensity } : {}),
		...(envRot !== undefined ? { envMapRotation: envRot } : {}),
		...(classic
			? {
					envMapCombine: src?.combine === 1 ? ('mix' as const) : src?.combine === 2 ? ('add' as const) : ('multiply' as const),
					...(src?.reflectivity !== undefined ? { envMapReflectivity: src.reflectivity } : {}),
					...(refraction ? { envMapMode: 'refraction' as const } : {}),
					...(src?.refractionRatio !== undefined ? { envMapRefractionRatio: src.refractionRatio } : {}),
				}
			: {}),
		...(Object.keys(transforms).length > 0 ? { textureTransforms: transforms } : {}),
		...(src?.clearcoat !== undefined ? { clearcoat: src.clearcoat } : {}),
		...(clearcoatTexture ? { clearcoatTexture } : {}),
		...(src?.clearcoatRoughness !== undefined ? { clearcoatRoughness: src.clearcoatRoughness } : {}),
		...(clearcoatRoughnessTexture ? { clearcoatRoughnessTexture } : {}),
		...(clearcoatNormalTexture ? { clearcoatNormalTexture } : {}),
		...(ccScale !== undefined ? { clearcoatNormalScale: ccScale } : {}),
		...(src?.sheen !== undefined ? { sheen: src.sheen } : {}),
		...(src?.sheenColor ? { sheenColor: [src.sheenColor.r, src.sheenColor.g, src.sheenColor.b] as [number, number, number] } : {}),
		...(sheenColorTexture ? { sheenColorTexture } : {}),
		...(src?.sheenRoughness !== undefined ? { sheenRoughness: src.sheenRoughness } : {}),
		...(sheenRoughnessTexture ? { sheenRoughnessTexture } : {}),
		...(src?.ior !== undefined ? { ior: src.ior } : {}),
		...(src?.transmission !== undefined ? { transmission: src.transmission } : {}),
		...(transmissionTexture ? { transmissionTexture } : {}),
		...(src?.iridescence !== undefined ? { iridescence: src.iridescence } : {}),
		...(iridescenceTexture ? { iridescenceTexture } : {}),
		...(src?.iridescenceIOR !== undefined ? { iridescenceIOR: src.iridescenceIOR } : {}),
		...(src?.iridescenceThicknessRange ? { iridescenceThicknessRange: [src.iridescenceThicknessRange[0], src.iridescenceThicknessRange[1]] as [number, number] } : {}),
		...(iridescenceThicknessTexture ? { iridescenceThicknessTexture } : {}),
		...(src?.thickness !== undefined ? { thickness: src.thickness } : {}),
		...(thicknessTexture ? { thicknessTexture } : {}),
		...(src?.attenuationDistance !== undefined ? { attenuationDistance: src.attenuationDistance } : {}),
		...(src?.attenuationColor ? { attenuationColor: [src.attenuationColor.r, src.attenuationColor.g, src.attenuationColor.b] as [number, number, number] } : {}),
		...(src?.anisotropy !== undefined ? { anisotropy: src.anisotropy } : {}),
		...(src?.anisotropyRotation !== undefined ? { anisotropyRotation: src.anisotropyRotation } : {}),
		...(anisotropyTexture ? { anisotropyTexture } : {}),
		...(src?.dispersion !== undefined ? { dispersion: src.dispersion } : {}),
	};
}

/** Recursively imports a duck-typed Three.js scene graph into an `ather3d` `SceneGraph`. */
export function importThreeScene(root: ThreeObject3DLike, target: SceneGraph, options: ImportThreeOptions = {}): SceneNode {
	const geomCache = new WeakMap<ThreeGeometryLike, ReturnType<typeof target.registry.create<GeometryData>>>();
	const matCache = new WeakMap<ThreeMaterialLike, ReturnType<typeof target.registry.create<MaterialData>>>();
	const texSrgbCache = new WeakMap<ThreeTextureLike, ResourceHandle<TextureData>>();
	const texLinearCache = new WeakMap<ThreeTextureLike, ResourceHandle<TextureData>>();
	const builderHandles: Array<{ release(): void }> = [];

	const resolveTexture = (tex: ThreeTextureLike, srgb: boolean): ResourceHandle<TextureData> | undefined => {
		if (options.resolveTexture) return options.resolveTexture(tex, srgb);
		const cache = srgb ? texSrgbCache : texLinearCache;
		let handle = cache.get(tex);
		if (!handle) {
			const data = importThreeTexture(tex, srgb);
			if (!data) return undefined;
			handle = options.renderer
				? uploadTexture(target, options.renderer, 'three:tex', data)
				: target.registry.create('three:tex', data, data.data.byteLength, () => {});
			cache.set(tex, handle);
			builderHandles.push(handle);
		}
		return handle;
	};

	if (root.environment) {
		const envHandle = resolveTexture(root.environment, true);
		if (envHandle) target.environment = envHandle;
	}
	if (root.environmentIntensity !== undefined) target.environmentIntensity = root.environmentIntensity;
	const sceneEnvRot = envRotationRadians(root.environmentRotation);
	if (sceneEnvRot !== undefined) target.environmentRotation = sceneEnvRot;
	const bg = root.background;
	if (bg && 'r' in bg) target.background = [bg.r, bg.g, bg.b];
	else if (bg) {
		useBackgroundTextures();
		const h = resolveTexture(bg, true);
		if (h) {
			target.background = h;
			if (!h.value.cube && (bg.mapping === 300 || bg.mapping === undefined)) {
				target.backgroundMapping = 'screen';
				// Three.js's screen UVs have v = 0 at the bottom, ather3d's at the top.
				const [a, b, c, d, tx, ty] = threeUVMatrix(bg, h);
				target.backgroundTransform = { matrix: [a, b, -c, -d, c + tx, d + ty] };
			}
		}
	}
	if (root.backgroundIntensity !== undefined) target.backgroundIntensity = root.backgroundIntensity;
	if (root.backgroundBlurriness !== undefined) target.backgroundBlurriness = root.backgroundBlurriness;
	const bgRot = envRotationRadians(root.backgroundRotation);
	if (bgRot !== undefined) target.backgroundRotation = bgRot;

	const convert = (obj: ThreeObject3DLike): SceneNode => {
		const node = new SceneNode({
			...(obj.name !== undefined ? { name: obj.name } : {}),
			...(obj.visible !== undefined ? { visible: obj.visible } : {}),
			position: [obj.position.x, obj.position.y, obj.position.z],
			quaternion: [obj.quaternion.x, obj.quaternion.y, obj.quaternion.z, obj.quaternion.w],
			scale: [obj.scale.x, obj.scale.y, obj.scale.z],
		});

		const light = importThreeLight(obj);
		if (light) node.attach(light);
		else if (obj.geometry) {
			let gHandle = geomCache.get(obj.geometry);
			if (!gHandle) {
				const data = importThreeGeometry(obj.geometry);
				if (options.renderer) {
					gHandle = uploadGeometry(target, options.renderer, `three:geom:${obj.name ?? ''}`, data);
				} else {
					let bytes = data.positions.byteLength + data.normals.byteLength + data.indices.byteLength;
					for (const uvs of [data.uvs, data.uvs1, data.uvs2, data.uvs3]) bytes += uvs?.byteLength ?? 0;
					gHandle = target.registry.create(`three:geom:${obj.name ?? ''}`, data, bytes, () => {});
				}
				geomCache.set(obj.geometry, gHandle);
				builderHandles.push(gHandle);
			}
			const rawMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
			let mHandle = rawMat ? matCache.get(rawMat) : undefined;
			if (!mHandle) {
				const mData = importThreeMaterial(rawMat, { resolveTexture });
				mHandle = registerMaterial(target, `three:mat:${obj.name ?? ''}`, mData);
				if (rawMat) matCache.set(rawMat, mHandle);
				builderHandles.push(mHandle);
			}
			node.attach({
				kind: 'mesh',
				geometry: gHandle,
				material: mHandle,
				castShadow: obj.castShadow ?? false,
				receiveShadow: obj.receiveShadow ?? false,
			});
		}

		for (let i = 0; i < obj.children.length; i++) {
			node.add(convert(obj.children[i]!));
		}
		return node;
	};

	const importedRoot = convert(root);
	// Release temporary builder references now that nodes, materials, and scene.environment retain their handles.
	for (const h of builderHandles) h.release();
	target.add(importedRoot);
	return importedRoot;
}
