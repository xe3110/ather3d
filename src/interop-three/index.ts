import { computeAABBFromPositions, multiplyMat4, type Mat4, type Vec3 } from '../math/index.ts';
import {
	SceneNode,
	type CameraAttachment,
	type ClipPlane,
	type ToneMapping,
	type GeometryData,
	type LightAttachment,
	type MaterialData,
	type MeshAttachment,
	type MorphTarget,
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
	registerExtraMaps,
	useClippingPlanes,
	useFog,
	useLightCookies,
	useRectAreaLights,
	useShadingModel,
	useToneMapping,
	type MaterialTextureSlot,
	type ShadingModel,
	type ShadingModelDef,
} from '../shading/index.ts';
import { createExtraMaps } from '../shading/extra-maps.ts';
import { imports } from './imported.ts';
import { playVideo } from '../renderer/live-texture.ts';
import { additiveBlend, multiplyBlend, subtractiveBlend } from '../renderer/blend-modes.ts';
import { loadRefraction, registerMaterial, uploadGeometry, uploadTexture, useBackgroundTextures, type Renderer } from '../renderer/index.ts';
import { lineIndices, spriteGeometry, usePrimitives, useWideLines } from '../primitives/index.ts';

/** Three.js material `type` → matching ather3d shading model. Anything else imports as PBR. */
const THREE_SHADING: Readonly<Record<string, ShadingModelDef>> = {
	MeshBasicMaterial: unlitShading,
	MeshLambertMaterial: lambertShading,
	MeshPhongMaterial: phongShading,
	MeshToonMaterial: toonShading,
	MeshMatcapMaterial: matcapShading,
	MeshPhysicalMaterial: physicalShading,
	LineBasicMaterial: unlitShading,
	LineDashedMaterial: unlitShading,
	PointsMaterial: unlitShading,
	SpriteMaterial: unlitShading,
};

/** Structural duck-typed interfaces for zero-dependency Three.js interop. */
export interface ThreeAttributeLike {
	readonly array: ArrayLike<number> & ArrayBufferView;
	readonly itemSize: number;
	/** Integer data that stands for 0 to 1 (Three.js `normalized`), as 8- or 16-bit skin weights are. */
	readonly normalized?: boolean;
	/** A morph attribute's name (the glTF loader and Blender set it): the target's name. */
	readonly name?: string;
	/** An `InterleavedBufferAttribute`'s buffer, read from `offset` every `stride` floats. */
	readonly data?: { readonly array: ArrayLike<number>; readonly stride: number };
	readonly offset?: number;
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
		/** A skinned mesh's 4 joint indices a vertex (into its skeleton's bones). */
		readonly skinIndex?: ThreeAttributeLike;
		/** A skinned mesh's 4 joint weights a vertex. */
		readonly skinWeight?: ThreeAttributeLike;
		/** Vertex colors, RGB or RGBA (linear), which materials with `vertexColors` multiply in. */
		readonly color?: ThreeAttributeLike;
		/** `LineSegmentsGeometry` (wide lines, `Line2` and `LineSegments2`): each segment's start and end, and their colors. */
		readonly instanceStart?: ThreeAttributeLike;
		readonly instanceEnd?: ThreeAttributeLike;
		readonly instanceColorStart?: ThreeAttributeLike;
		readonly instanceColorEnd?: ThreeAttributeLike;
		/** Lines: each vertex's distance along the line, from `computeLineDistances()`, which dashes are laid out by. */
		readonly lineDistance?: ThreeAttributeLike;
		/** `LineSegmentsGeometry`: each segment's start and end distances (`computeLineDistances()`). */
		readonly instanceDistanceStart?: ThreeAttributeLike;
		readonly instanceDistanceEnd?: ThreeAttributeLike;
	};
	readonly index?: ThreeAttributeLike | null;
	/** Morph targets (blend shapes): per target, its positions, normals and vertex colors. */
	readonly morphAttributes?: { readonly position?: readonly ThreeAttributeLike[]; readonly normal?: readonly ThreeAttributeLike[]; readonly color?: readonly ThreeAttributeLike[] };
	/** `true`: the targets hold offsets from the base shape (as glTF's do). `false` (Three.js's default): whole shapes. */
	readonly morphTargetsRelative?: boolean;
}

/** A Three.js `Matrix4`: 16 column-major `elements`. */
export interface ThreeMatrix4Like {
	readonly elements: ArrayLike<number>;
}

/** A Three.js `Skeleton`: its bones (objects in the scene) and each one's inverse bind matrix. */
export interface ThreeSkeletonLike {
	readonly bones: readonly ThreeObject3DLike[];
	readonly boneInverses: readonly ThreeMatrix4Like[];
}

/**
 * A texture's image: raw pixels (`DataTexture`, `ImageData`), or anything a 2D canvas can draw (an `<img>`,
 * `ImageBitmap`, canvas, `OffscreenCanvas`, `<video>` frame or `VideoFrame`), whose pixels the importer reads back.
 */
export interface ThreeImageLike {
	readonly width?: number;
	readonly height?: number;
	readonly data?: Uint8Array | Uint8ClampedArray | Uint16Array | Float32Array;
	/** `<img>`: its address, which `whenThreeImagesReady` loads and decodes where there is no canvas (or a PNG or JPEG file's bytes). */
	readonly src?: string | Uint8Array;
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

/** Images that `whenThreeImagesReady` decoded because there is no canvas (Node). */
const decodedImages = new WeakMap<object, ThreeImageLike>();
const hasCanvas = (): boolean => typeof OffscreenCanvas !== 'undefined' || typeof document !== 'undefined';

/**
 * `img` as raw pixels: itself when it has them, else drawn on a 2D canvas and read back (8-bit RGBA, not premultiplied).
 * `null` when it isn't loaded yet, can't be read (a cross-origin image without CORS), or there is no canvas (Node) and
 * `whenThreeImagesReady` didn't decode it.
 */
function imagePixels(img: ThreeImageLike): ThreeImageLike | null {
	if (img.data) return img;
	const decoded = decodedImages.get(img);
	if (decoded) return decoded;
	const w = img.naturalWidth ?? img.videoWidth ?? img.displayWidth ?? img.width ?? 0;
	const h = img.naturalHeight ?? img.videoHeight ?? img.displayHeight ?? img.height ?? 0;
	if (img.complete === false || (img.readyState ?? 2) < 2 || !(w > 0 && h > 0) || !hasCanvas()) {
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
 * `importThreeScene()` can read them: `<img>`s are decoded and `<video>`s have a frame. Where there is no canvas (Node),
 * PNG and JPEG images are loaded from their `src` and decoded here. Images that fail to load are skipped (the importer
 * leaves their textures out).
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
			if (!hasCanvas()) {
				const src = img.src;
				if (src)
					waits.push(
						(async () => {
							const bytes = typeof src === 'string' ? new Uint8Array(await (await fetch(src)).arrayBuffer()) : src;
							const { width, height, data } = await (await import('../renderer/image.ts')).decodeImage(bytes);
							decodedImages.set(img, { width, height, data: data as Uint8Array });
						})().catch((e: Error) => warnOnce(`could not decode a Three.js texture image (${e.message}).`)),
					);
			} else if (img.complete === false && img.decode) waits.push(img.decode().catch(() => {}));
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
	/** `PointsMaterial`: the points' width in pixels. */
	readonly size?: number;
	/** `LineBasicMaterial` and `LineMaterial`: the lines' width (which Three.js draws only with `LineMaterial`). */
	readonly linewidth?: number;
	/** `LineMaterial`: `linewidth` is in world units. */
	readonly worldUnits?: boolean;
	/** `LineMaterial` (a `ShaderMaterial`, so its `type` doesn't say). */
	readonly isLineMaterial?: boolean;
	/** `LineMaterial`: dashed (`LineDashedMaterial` always is). */
	readonly dashed?: boolean;
	/** `LineDashedMaterial` and dashed `LineMaterial`s: dash and gap lengths. */
	readonly dashSize?: number;
	readonly gapSize?: number;
	/** `LineDashedMaterial`: scales the line's distances (as `LineMaterial.dashScale` does). */
	readonly scale?: number;
	readonly dashScale?: number;
	/** `LineMaterial`: how far into the pattern its lines start. */
	readonly dashOffset?: number;
	/** `PointsMaterial` and `SpriteMaterial`: whether they shrink with distance. */
	readonly sizeAttenuation?: boolean;
	/** `SpriteMaterial`: its rotation in radians. */
	readonly rotation?: number;
	readonly depthTest?: boolean;
	readonly depthWrite?: boolean;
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
	/** `1` normal (the default), `2` additive, `3` subtractive, `4` multiply. */
	readonly blending?: number;
	/** Multiply the color by the geometry's vertex colors. */
	readonly vertexColors?: boolean;
	/** `false` hides every mesh using the material, and its shadow. */
	readonly visible?: boolean;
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
	readonly fog?: boolean;
	readonly toneMapped?: boolean;
	readonly clippingPlanes?: readonly { readonly normal: { readonly x: number; readonly y: number; readonly z: number }; readonly constant: number }[] | null;
	readonly clipIntersection?: boolean;
	readonly clipShadows?: boolean;
}

export interface ThreeFogLike {
	readonly isFog?: boolean;
	readonly isFogExp2?: boolean;
	readonly color?: ThreeColorLike;
	readonly near?: number;
	readonly far?: number;
	readonly density?: number;
}

export interface ThreeObject3DLike {
	readonly name?: string;
	/** Animation tracks may name an object by its `uuid` instead of its name. */
	readonly uuid?: string;
	readonly visible?: boolean;
	readonly position: { readonly x: number; readonly y: number; readonly z: number };
	readonly quaternion: { readonly x: number; readonly y: number; readonly z: number; readonly w: number };
	readonly scale: { readonly x: number; readonly y: number; readonly z: number };
	readonly children: readonly ThreeObject3DLike[];
	readonly geometry?: ThreeGeometryLike;
	readonly material?: ThreeMaterialLike | readonly ThreeMaterialLike[];
	readonly castShadow?: boolean;
	readonly receiveShadow?: boolean;
	/** A `SpotLight`'s cookie. */
	readonly map?: ThreeTextureLike | null;
	/** Optional scene-level equirectangular environment texture (Three.js `Scene.environment`). */
	readonly environment?: ThreeTextureLike | null;
	readonly environmentIntensity?: number;
	readonly environmentRotation?: number | { readonly x?: number; readonly y: number; readonly z?: number };
	/** Scene background (Three.js `Scene.background`): a `Color` or a texture. */
	readonly background?: ThreeColorLike | ThreeTextureLike | null;
	readonly backgroundIntensity?: number;
	readonly backgroundBlurriness?: number;
	readonly backgroundRotation?: number | { readonly x?: number; readonly y: number; readonly z?: number };
	/** Distance fog (Three.js `Scene.fog`: `Fog` or `FogExp2`). */
	readonly fog?: ThreeFogLike | null;
	/** Three.js class name, e.g. `'PointLight'`. Lights are recognised by it. */
	readonly type?: string;
	readonly color?: ThreeColorLike;
	readonly groundColor?: ThreeColorLike;
	readonly intensity?: number;
	readonly distance?: number;
	readonly decay?: number;
	readonly angle?: number;
	readonly penumbra?: number;
	/** `RectAreaLight`'s size. */
	readonly width?: number;
	readonly height?: number;
	/** Directional / spot light target. Its `position` is read as a world position (true unless the target was re-parented). */
	readonly target?: { readonly position: { readonly x: number; readonly y: number; readonly z: number } };
	/** Light probe spherical harmonics (Three.js `LightProbe.sh`): 9 coefficients. */
	readonly sh?: { readonly coefficients: readonly { readonly x: number; readonly y: number; readonly z: number }[] };
	/** A `SkinnedMesh`'s skeleton. */
	readonly skeleton?: ThreeSkeletonLike;
	/** A `SkinnedMesh`'s bind matrix: the mesh's world matrix when it was bound to its skeleton. */
	readonly bindMatrix?: ThreeMatrix4Like;
	/** `'attached'` (default) or `'detached'`. */
	readonly bindMode?: string;
	/** A morphed mesh's weight for each morph target. */
	readonly morphTargetInfluences?: ArrayLike<number>;
	/** Morph target names → index, so animation tracks can name targets. */
	readonly morphTargetDictionary?: Readonly<Record<string, number>>;
	/** Euler angles, which `rotation` tracks animate (the import itself reads `quaternion`). */
	readonly rotation?: { readonly x: number; readonly y: number; readonly z: number; readonly order?: string };
	/** A `PerspectiveCamera`'s vertical field of view in degrees; a camera's `zoom` and clip planes. */
	readonly fov?: number;
	readonly zoom?: number;
	readonly near?: number;
	readonly far?: number;
	/** An `OrthographicCamera`'s box, in its own space. */
	readonly left?: number;
	readonly right?: number;
	readonly top?: number;
	readonly bottom?: number;
	/** Animation clips (Three.js `Object3D.animations`, where loaders and apps keep them); see `importThreeAnimations()`. */
	readonly animations?: readonly ThreeAnimationClipLike[];
	/** A `Sprite`'s anchor, in UV units (default `(0.5, 0.5)`). */
	readonly center?: { readonly x: number; readonly y: number };
}

/** A Three.js `KeyframeTrack`, or its JSON. */
export interface ThreeKeyframeTrackLike {
	/** Which property it animates: `'Bone.quaternion'`, `'Face.morphTargetInfluences[smile]'`, `'Lamp.intensity'`, … */
	readonly name: string;
	readonly times: ArrayLike<number>;
	/** Numbers; true/false for `'bool'` tracks; text for `'string'` ones. */
	readonly values: ArrayLike<number | boolean | string>;
	/** `'vector'`, `'quaternion'`, `'number'`, `'color'`, `'bool'` or `'string'` (Three.js `ValueTypeName`). */
	readonly ValueTypeName?: string;
	/** The JSON form's `ValueTypeName`. */
	readonly type?: string;
	/**
	 * `2300` discrete, `2301` linear, `2302` smooth, `2303` Bezier (Three.js `getInterpolation()`); `undefined` when
	 * the track has an interpolant of its own (`createInterpolant`).
	 */
	getInterpolation?(): number | undefined;
	/** The JSON form's interpolation. */
	readonly interpolation?: number;
	/** A Bezier track's handles (`2303`): `[time, value]` per key and component. */
	readonly settings?: { readonly inTangents?: ArrayLike<number>; readonly outTangents?: ArrayLike<number> };
	/**
	 * Three.js's interpolant factory. One of your own (a track whose `getInterpolation()` is `undefined`) is used as is:
	 * the clip asks it for every value. The glTF loader marks cubic-spline tracks, whose values hold in-tangent,
	 * value and out-tangent, with `isInterpolantFactoryMethodGLTFCubicSpline`.
	 */
	readonly createInterpolant?: ThreeInterpolantFactory | { readonly isInterpolantFactoryMethodGLTFCubicSpline?: boolean };
}

/** Three.js `KeyframeTrack.createInterpolant`: makes an `Interpolant` over the track's `times` and `values`. */
export interface ThreeInterpolantFactory {
	(this: ThreeKeyframeTrackLike, result?: Float32Array): { evaluate(time: number): ArrayLike<number> };
	readonly isInterpolantFactoryMethodGLTFCubicSpline?: boolean;
}

/** A Three.js `AnimationClip`, or its JSON. */
export interface ThreeAnimationClipLike {
	readonly name: string;
	/** In seconds; negative: until the last key. */
	readonly duration?: number;
	readonly tracks: readonly ThreeKeyframeTrackLike[];
	/** `2500` normal, `2501` additive (Three.js `blendMode`). */
	readonly blendMode?: number;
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
 * Light probes keep their coefficients as they are. A `RectAreaLight` installs `useRectAreaLights()`, whose table
 * loads on demand: await that promise before the first frame to see the light in it. A `SpotLight`'s `map` needs
 * the scene's textures, so only `importThreeScene()` brings it (and installs `useLightCookies()`).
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
		case 'RectAreaLight':
			void useRectAreaLights();
			return { kind: 'rect-area-light', color: rgb(src.color), intensity, width: src.width ?? 10, height: src.height ?? 10 };
		case 'LightProbe': {
			const c = src.sh?.coefficients ?? [];
			const sh = new Float32Array(27);
			for (let j = 0; j < 9 && j < c.length; j++) sh.set([c[j]!.x, c[j]!.y, c[j]!.z], j * 3);
			return { kind: 'light-probe', sh, intensity };
		}
		default:
			return null;
	}
}

/**
 * A Three.js camera as a camera attachment. A `PerspectiveCamera` keeps its vertical `fov` (degrees) narrowed by
 * `zoom`; an `OrthographicCamera` its box (`left`, `right`, `top`, `bottom`) and `zoom`, which shrinks the box about
 * its center as in Three.js. Both keep their clip planes.
 */
export function importThreeCamera(src: ThreeObject3DLike): CameraAttachment {
	const ortho = src.type === 'OrthographicCamera';
	return {
		kind: 'camera',
		fovRad: threeFovRad(src.fov ?? 50, ortho ? 1 : (src.zoom ?? 1)),
		near: src.near ?? 0.1,
		far: src.far ?? 2000,
		reverseZ: true,
		...(ortho ? { ortho: { left: src.left ?? -1, right: src.right ?? 1, top: src.top ?? 1, bottom: src.bottom ?? -1, zoom: src.zoom ?? 1 } } : {}),
	};
}

/** Three.js's effective vertical field of view, in radians: `fov` degrees, zoomed. */
export function threeFovRad(fovDegrees: number, zoom: number): number {
	return 2 * Math.atan(Math.tan((fovDegrees * Math.PI) / 360) / (zoom || 1));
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

	// Skinning: 4 joints and weights a vertex, as both libraries keep them.
	const vertexCount = positions.length / 3;
	let joints: Uint16Array | undefined;
	let weights: Float32Array | undefined;
	if (a.skinIndex?.itemSize === 4 && a.skinWeight?.itemSize === 4 && a.skinIndex.array.length >= vertexCount * 4 && a.skinWeight.array.length >= vertexCount * 4) {
		const ji = a.skinIndex.array;
		joints = ji instanceof Uint16Array ? ji : Uint16Array.from(ji);
		const wa = a.skinWeight.array;
		// Normalized integer weights stand for 0 to 1 (as glTF's 8- and 16-bit ones do).
		const max = !a.skinWeight.normalized ? 1 : wa instanceof Uint8Array ? 255 : wa instanceof Uint16Array ? 65535 : wa instanceof Uint32Array ? 4294967295 : 1;
		weights = wa instanceof Float32Array ? wa : Float32Array.from(wa, (w) => w / max);
	}

	// Morph targets: ather3d keeps offsets from the base shape; Three.js keeps those or (by default) whole shapes.
	const morphTargets: MorphTarget[] = [];
	const mp = src.morphAttributes?.position ?? [];
	const mn = src.morphAttributes?.normal ?? [];
	const relative = src.morphTargetsRelative === true;
	const delta = (attr: ThreeAttributeLike | undefined, base: Float32Array | undefined): Float32Array | undefined => {
		if (!attr || attr.itemSize !== 3 || attr.array.length < vertexCount * 3) return undefined;
		const arr = attr.array instanceof Float32Array ? attr.array : Float32Array.from(attr.array);
		if (relative) return arr;
		if (!base) return undefined;
		const out = new Float32Array(vertexCount * 3);
		for (let i = 0; i < out.length; i++) out[i] = arr[i]! - base[i]!;
		return out;
	};
	const baseNormals = src.attributes.normal?.array instanceof Float32Array ? normals : undefined;
	// Vertex colors as RGBA floats (alpha 1 for RGB, or 0 for a morph target's RGB offset); normalized integers stand for 0 to 1.
	const rgba = (attr: ThreeAttributeLike | undefined, alpha: number): Float32Array | undefined => {
		if (!attr || (attr.itemSize !== 3 && attr.itemSize !== 4) || attr.array.length < vertexCount * attr.itemSize) return undefined;
		const v = attr.array;
		const max = !attr.normalized ? 1 : v instanceof Uint8Array || v instanceof Uint8ClampedArray ? 255 : v instanceof Uint16Array ? 65535 : v instanceof Int8Array ? 127 : v instanceof Int16Array ? 32767 : 1;
		const out = new Float32Array(vertexCount * 4).fill(alpha);
		for (let i = 0; i < vertexCount; i++) for (let c = 0; c < attr.itemSize; c++) out[i * 4 + c] = Math.max(-1, v[i * attr.itemSize + c]! / max);
		return out;
	};
	const colors = rgba(a.color, 1);
	const mc = src.morphAttributes?.color ?? [];
	for (let t = 0; t < Math.max(mp.length, mn.length, mc.length); t++) {
		const p = delta(mp[t], positions);
		const n = delta(mn[t], baseNormals);
		// A color target: an offset, or (by default) whole colors, from which the base colors are taken away.
		let c = rgba(mc[t], relative ? 0 : 1);
		if (c && !relative) {
			if (!colors) c = undefined;
			else for (let i = 0; i < c.length; i++) c[i] = c[i]! - colors[i]!;
		}
		const name = (mp[t] ?? mn[t] ?? mc[t])?.name;
		morphTargets.push({ ...(name ? { name } : {}), ...(p ? { positions: p } : {}), ...(n ? { normals: n } : {}), ...(c ? { colors: c } : {}) });
	}

	return {
		positions,
		normals,
		...(uvs ? { uvs } : {}),
		...(uvs1 ? { uvs1 } : {}),
		...(uvs2 ? { uvs2 } : {}),
		...(uvs3 ? { uvs3 } : {}),
		...(colors ? { colors } : {}),
		...(joints && weights ? { joints, weights } : {}),
		...(morphTargets.length > 0 ? { morphTargets } : {}),
		...(a.lineDistance ? { lineDistances: attributeValues(a.lineDistance) } : {}),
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
	/**
	 * Whether materials' own clipping planes clip (default `true`). Three.js applies them only with
	 * `renderer.localClippingEnabled`, which is off by default: pass that value to match. See also `importThreeRendererSettings()`.
	 */
	readonly localClipping?: boolean;
}

/** The Three.js `WebGLRenderer` settings `importThreeRendererSettings()` reads. */
export interface ThreeRendererLike {
	readonly toneMapping?: number;
	readonly toneMappingExposure?: number;
	readonly clippingPlanes?: readonly { readonly normal: { readonly x: number; readonly y: number; readonly z: number }; readonly constant: number }[];
}

// Three.js's tone-mapping constants, NoToneMapping (0) to NeutralToneMapping (7); CustomToneMapping (5) has no match.
const THREE_TONE: readonly (ToneMapping | undefined)[] = ['none', 'linear', 'reinhard', 'cineon', 'aces-filmic', undefined, 'agx', 'neutral'];
const threePlane = (p: { readonly normal: { readonly x: number; readonly y: number; readonly z: number }; readonly constant: number }): ClipPlane => [p.normal.x, p.normal.y, p.normal.z, p.constant];

/**
 * Copies a Three.js renderer's tone mapping, exposure and clipping planes to `renderer`, installing
 * `useToneMapping()` and `useClippingPlanes()` as needed. Three.js's `ACESFilmicToneMapping` becomes `'aces-filmic'`,
 * the same curve; every Three.js tone mapping but `CustomToneMapping` has its match.
 */
export function importThreeRendererSettings(three: ThreeRendererLike, renderer: Renderer): void {
	const mode = THREE_TONE[three.toneMapping ?? 0];
	if (mode) useToneMapping(), (renderer.toneMapping = mode);
	if (three.toneMappingExposure !== undefined && three.toneMappingExposure !== 1) useToneMapping(), (renderer.toneMappingExposure = three.toneMappingExposure);
	if (three.clippingPlanes?.length) useClippingPlanes(), (renderer.clippingPlanes = three.clippingPlanes.map(threePlane));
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

/** While importThreeScene imports a material: told of each texture slot, so texture tracks can redo its transform. */
let textureSink: ((tex: ThreeTextureLike, slot: MaterialTextureSlot, h: ResourceHandle<TextureData>, defaultChannel: 0 | 1, flipV: boolean) => void) | null = null;

/** The values Three.js builds a texture's UV transform from, which texture tracks animate. */
export interface ThreeTextureState {
	offset: [number, number];
	repeat: [number, number];
	center: [number, number];
	rotation: number;
}

function threeTextureTransform(tex: ThreeTextureLike, h: ResourceHandle<TextureData>, defaultChannel: 0 | 1 = 0, flipV = false): TextureTransform | undefined {
	const c = tex.channel;
	const ch = c === 0 || c === 1 || c === 2 || c === 3 ? c : defaultChannel;
	let m = threeUVMatrix(tex, h);
	// Points: Three.js reads their maps at (x, 1 − y) of the point, ather3d at (x, y), y down from the top.
	if (flipV) m = [m[0], m[1], -m[2], -m[3], m[2] + m[4], m[3] + m[5]];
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
	options?: Pick<ImportThreeOptions, 'resolveTexture' | 'localClipping'>,
): MaterialData {
	const def = THREE_SHADING[src?.isLineMaterial ? 'LineBasicMaterial' : src?.type ?? ''];
	if (def) useShadingModel(def);
	// Installed at once (not loaded on demand): imported scenes draw their bump, light and environment maps from the first frame.
	registerExtraMaps(createExtraMaps);
	const shading: ShadingModel = def?.name ?? 'pbr';
	const resolve = options?.resolveTexture;
	const points = src?.type === 'PointsMaterial';
	// Lines are as wide as `linewidth` says, also from a LineBasicMaterial (which Three.js draws 1 pixel wide on most platforms).
	const line = src?.isLineMaterial === true || src?.type === 'LineBasicMaterial' || src?.type === 'LineDashedMaterial';
	const lineWidth = line ? src.linewidth ?? 1 : 1;
	const worldUnits = !!src?.isLineMaterial && src.worldUnits === true;
	// Three.js's defaults: LineDashedMaterial's dashes 3 long, LineMaterial's 1.
	const dashed = src?.type === 'LineDashedMaterial' || (!!src?.isLineMaterial && src.dashed === true);
	const dash = dashed
		? { dashSize: src.dashSize ?? (src.isLineMaterial ? 1 : 3), gapSize: src.gapSize ?? 1, dashScale: (src.isLineMaterial ? src.dashScale : src.scale) ?? 1, dashOffset: src.dashOffset ?? 0 }
		: {};
	if (points || src?.type === 'SpriteMaterial') usePrimitives();
	if (lineWidth !== 1 || worldUnits || dashed) useWideLines();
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
		const xf = threeTextureTransform(tex, h, defaultChannel, points);
		if (xf) transforms[slot] = xf;
		textureSink?.(tex, slot, h, defaultChannel, points);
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
	if (shading === 'physical' && src?.transmission) void loadRefraction();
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
	const blend = [additiveBlend, subtractiveBlend, multiplyBlend][(src?.blending ?? 1) - 2];

	return {
		shading,
		baseColor: [src?.color?.r ?? 1, src?.color?.g ?? 1, src?.color?.b ?? 1, src?.opacity ?? 1],
		metallic: src?.metalness ?? 0,
		roughness: src?.roughness ?? 0.5,
		// Three.js decides shadow casting per object (Object3D.castShadow), which importThreeScene maps
		// onto the mesh attachment, so every imported material allows it.
		castsShadow: true,
		...(src?.side === 2 ? { doubleSided: true } : {}),
		...(src?.depthTest === false ? { depthTest: false } : {}),
		...(src?.depthWrite === false ? { depthWrite: false } : {}),
		...(src?.visible === false ? { visible: false } : {}),
		...(src?.vertexColors ? { vertexColors: true } : {}),
		...(points ? { pointSize: src.size ?? 1 } : {}),
		...(lineWidth !== 1 ? { lineWidth } : {}),
		...(worldUnits ? { worldUnits } : {}),
		...dash,
		...(src?.sizeAttenuation === false ? { sizeAttenuation: false } : {}),
		...(src?.rotation ? { rotation: src.rotation } : {}),
		...(src?.emissive
			? { emissiveFactor: [src.emissive.r * emScale, src.emissive.g * emScale, src.emissive.b * emScale] as [number, number, number] }
			: emissiveTexture ? { emissiveFactor: [0, 0, 0] as [number, number, number] } : {}),
		...(src?.specular ? { specularColor: [src.specular.r, src.specular.g, src.specular.b] as [number, number, number] } : {}),
		...(src?.specularIntensity !== undefined ? { specularFactor: src.specularIntensity } : {}),
		...(src?.shininess !== undefined ? { shininess: src.shininess } : {}),
		...(blend ? { blend } : {}),
		...(src?.transparent || blend ? { alphaMode: 'blend' as const } : alphaTest > 0 ? { alphaMode: 'mask' as const, alphaCutoff: alphaTest } : {}),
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
		...(src?.fog === false ? { fog: false } : {}),
		...(src?.toneMapped === false ? (useToneMapping(), { toneMapped: false }) : {}),
		...(src?.clippingPlanes && src.clippingPlanes.length > 0 && options?.localClipping !== false
			? (useClippingPlanes(),
				{
					clippingPlanes: src.clippingPlanes.map(threePlane),
					...(src.clipIntersection ? { clipIntersection: true } : {}),
					...(src.clipShadows ? { clipShadows: true } : {}),
				})
			: {}),
	};
}

/**
 * `mesh` with `obj`'s skeleton as its skin, if every bone was imported. Three.js skins a vertex by
 * `bindMatrixInverse · bone.matrixWorld · boneInverse · bindMatrix`, and with the default `'attached'` bind mode
 * `bindMatrixInverse` is the mesh's inverse world matrix, so `boneInverse · bindMatrix` is exactly ather3d's
 * inverse bind matrix. With `'detached'`, `bindMatrixInverse` stays `inverse(bindMatrix)`, which the skin's
 * `bindMatrix` reproduces.
 */
function withSkin(obj: ThreeObject3DLike, mesh: MeshAttachment, nodes: ReadonlyMap<ThreeObject3DLike, SceneNode>): MeshAttachment {
	const { bones, boneInverses } = obj.skeleton!;
	const joints: SceneNode[] = [];
	for (const bone of bones) {
		const joint = nodes.get(bone);
		if (!joint) {
			console.warn(`ather3d/interop-three: bone "${bone.name ?? ''}" of skinned mesh "${obj.name ?? ''}" is outside the imported scene, so the mesh imports unskinned`);
			return mesh;
		}
		joints.push(joint);
	}
	const bind = (obj.bindMatrix?.elements ?? IDENTITY) as Mat4;
	const ibms = new Float32Array(bones.length * 16);
	const m = new Float32Array(16);
	for (let j = 0; j < bones.length; j++) ibms.set(multiplyMat4(m, (boneInverses[j]?.elements ?? IDENTITY) as Mat4, bind), j * 16);
	// Detached: Three.js keeps bindMatrixInverse = inverse(bindMatrix), fixed, instead of the mesh's inverse world matrix.
	const detached = obj.bindMode === 'detached' && obj.bindMatrix ? { bindMatrix: Float32Array.from(bind) } : {};
	return { ...mesh, skin: { joints, inverseBindMatrices: ibms, ...detached } };
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

type PrimitiveKind = 'segments' | 'strip' | 'loop' | 'points' | 'sprite' | 'wide';
/** How a Three.js object type draws its geometry, past a mesh's triangles. */
function primitiveKind(type: string | undefined): PrimitiveKind | undefined {
	switch (type) {
		// The wide-line addon's objects: their LineSegmentsGeometry lists segments as instances.
		case 'Line2':
		case 'LineSegments2':
		case 'Wireframe': return 'wide';
		case 'LineSegments': return 'segments';
		case 'Line': return 'strip';
		case 'LineLoop': return 'loop';
		case 'Points': return 'points';
		case 'Sprite': return 'sprite';
		default: return undefined;
	}
}

/**
 * An imported geometry as a `Line`, `LineLoop`, `LineSegments` or `Points` draws it: its index list (or vertices
 * in order) joined into segments as Three.js joins them, or, for points, every vertex once in order (an indexed
 * one's attributes gathered into that order, keeping colors but not its skin or morph targets).
 */
function asPrimitive(g: GeometryData, kind: Exclude<PrimitiveKind, 'sprite' | 'wide'>): GeometryData {
	const list = g.indices;
	if (kind === 'points') {
		if (list.every((v, i) => v === i) && list.length === g.positions.length / 3) return { ...g, topology: 'points' };
		const pick = (a: Float32Array | undefined, n: number): Float32Array | undefined => {
			if (!a) return undefined;
			const out = new Float32Array(list.length * n);
			for (let i = 0; i < list.length; i++) out.set(a.subarray(list[i]! * n, list[i]! * n + n), i * n);
			return out;
		};
		const positions = pick(g.positions, 3)!;
		const indices = list.length > 65535 ? new Uint32Array(list.length) : new Uint16Array(list.length);
		for (let i = 0; i < indices.length; i++) indices[i] = i;
		const uvs = pick(g.uvs, 2), colors = pick(g.colors, 4);
		return { positions, normals: pick(g.normals, 3)!, ...(uvs ? { uvs } : {}), ...(colors ? { colors } : {}), indices, topology: 'points', bounds: computeAABBFromPositions(positions) };
	}
	const pairs = lineIndices(list.length, kind);
	const indices = g.positions.length / 3 > 65535 ? new Uint32Array(pairs.length) : new Uint16Array(pairs.length);
	for (let i = 0; i < pairs.length; i++) indices[i] = list[pairs[i]!]!;
	return { ...g, indices, topology: 'lines' };
}

/** Float32 values of an attribute, interleaved or not: `itemSize` a vertex. */
function attributeValues(a: ThreeAttributeLike): Float32Array {
	const n = a.itemSize;
	if (!a.data) return Float32Array.from(a.array as ArrayLike<number>);
	const { array, stride } = a.data;
	const count = Math.floor(array.length / stride);
	const out = new Float32Array(count * n);
	for (let i = 0; i < count; i++) for (let j = 0; j < n; j++) out[i * n + j] = array[i * stride + (a.offset ?? 0) + j]!;
	return out;
}

/**
 * A `Line2`, `LineSegments2` or `Wireframe`'s geometry (`LineSegmentsGeometry`): each instance a segment from
 * `instanceStart` to `instanceEnd`, with `instanceColorStart` and `instanceColorEnd` (RGB) as its colors.
 */
function threeWideLines(src: ThreeGeometryLike): GeometryData {
	const a = src.attributes;
	if (!a.instanceStart || !a.instanceEnd) throw new Error('ather3d/interop-three: a Line2 geometry needs instanceStart and instanceEnd');
	const start = attributeValues(a.instanceStart), end = attributeValues(a.instanceEnd);
	const count = Math.min(start.length, end.length) / 3;
	const positions = new Float32Array(count * 6);
	for (let i = 0; i < count; i++) positions.set(start.subarray(i * 3, i * 3 + 3), i * 6), positions.set(end.subarray(i * 3, i * 3 + 3), i * 6 + 3);
	const colorStart = a.instanceColorStart && attributeValues(a.instanceColorStart);
	const colorEnd = a.instanceColorEnd && attributeValues(a.instanceColorEnd);
	let colors: Float32Array | undefined;
	if (colorStart && colorEnd) {
		colors = new Float32Array(count * 8).fill(1);
		for (let i = 0; i < count; i++) for (let j = 0; j < 3; j++) (colors[i * 8 + j] = colorStart[i * 3 + j]!), (colors[i * 8 + 4 + j] = colorEnd[i * 3 + j]!);
	}
	const distStart = a.instanceDistanceStart && attributeValues(a.instanceDistanceStart);
	const distEnd = a.instanceDistanceEnd && attributeValues(a.instanceDistanceEnd);
	let lineDistances: Float32Array | undefined;
	if (distStart && distEnd) {
		lineDistances = new Float32Array(count * 2);
		for (let i = 0; i < count; i++) (lineDistances[i * 2] = distStart[i]!), (lineDistances[i * 2 + 1] = distEnd[i]!);
	}
	const indices = count * 2 > 65535 ? new Uint32Array(count * 2) : new Uint16Array(count * 2);
	for (let i = 0; i < indices.length; i++) indices[i] = i;
	return { positions, normals: new Float32Array(positions.length), indices, ...(colors ? { colors } : {}), ...(lineDistances ? { lineDistances } : {}), topology: 'lines', bounds: computeAABBFromPositions(positions) };
}

/** A `Sprite`'s quad, anchored at its `center`, with Three.js's UVs (`v = 1` at the top), which its flipped maps expect. */
function threeSprite(obj: ThreeObject3DLike): GeometryData {
	const g = spriteGeometry([obj.center?.x ?? 0.5, obj.center?.y ?? 0.5]);
	return { ...g, uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]) };
}

/** Recursively imports a duck-typed Three.js scene graph into an `ather3d` `SceneGraph`. */
export function importThreeScene(root: ThreeObject3DLike, target: SceneGraph, options: ImportThreeOptions = {}): SceneNode {
	const geomCache = new WeakMap<ThreeGeometryLike, Map<string, ReturnType<typeof target.registry.create<GeometryData>>>>();
	const matCache = new WeakMap<ThreeMaterialLike, ReturnType<typeof target.registry.create<MaterialData>>>();
	const texSrgbCache = new WeakMap<ThreeTextureLike, ResourceHandle<TextureData>>();
	const texLinearCache = new WeakMap<ThreeTextureLike, ResourceHandle<TextureData>>();
	const cookieTextures = new WeakMap<ThreeTextureLike, ThreeTextureLike>();
	const builderHandles: Array<{ release(): void }> = [];
	const nodes = new Map<ThreeObject3DLike, SceneNode>();
	const materials = new Map<ThreeMaterialLike, ResourceHandle<MaterialData>>();
	const textureUses = new Map<ThreeTextureLike, Array<{ data: MaterialData; slot: MaterialTextureSlot; h: ResourceHandle<TextureData>; channel: 0 | 1; flipV: boolean }>>();
	// Skinned meshes get their attachment once every bone has a node.
	const skinned: Array<{ obj: ThreeObject3DLike; node: SceneNode; mesh: MeshAttachment }> = [];

	const resolveTexture = (tex: ThreeTextureLike, srgb: boolean): ResourceHandle<TextureData> | undefined => {
		if (options.resolveTexture) return options.resolveTexture(tex, srgb);
		const cache = srgb ? texSrgbCache : texLinearCache;
		let handle = cache.get(tex);
		if (!handle) {
			const video = options.renderer && (tex.image as ThreeImageLike | undefined)?.videoWidth !== undefined ? (tex.image as unknown as HTMLVideoElement) : undefined;
			// A video plays into its texture, its rows as they are (flipY turns the UVs over); until then, black (more
			// bytes than pixels, so the texture packer leaves it alone).
			const data = importThreeTexture(video ? (Object.create(tex, { flipY: { value: false }, image: { value: { width: 1, height: 1, data: Uint8Array.of(0, 0, 0, 255, 0, 0, 0, 0) } } }) as ThreeTextureLike) : tex, srgb);
			if (!data) return undefined;
			if (video)
				playVideo(options.renderer!, data, video).catch((e: unknown) => warnOnce(`could not play a Three.js VideoTexture, so it stays black (${e})`));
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
	if (root.fog) {
		useFog();
		const fc = rgb(root.fog.color);
		target.fog = root.fog.isFogExp2 || root.fog.density !== undefined
			? { kind: 'exp2', color: fc, density: root.fog.density ?? 0.00025 }
			: { kind: 'linear', color: fc, near: root.fog.near ?? 1, far: root.fog.far ?? 1000 };
	}

	const convert = (obj: ThreeObject3DLike): SceneNode => {
		const node = new SceneNode({
			...(obj.name !== undefined ? { name: obj.name } : {}),
			...(obj.visible !== undefined ? { visible: obj.visible } : {}),
			position: [obj.position.x, obj.position.y, obj.position.z],
			quaternion: [obj.quaternion.x, obj.quaternion.y, obj.quaternion.z, obj.quaternion.w],
			scale: [obj.scale.x, obj.scale.y, obj.scale.z],
		});

		let light = importThreeLight(obj);
		// A spot light's cookie needs the scene's textures, so it is added here. Three.js projects it with v up, and
		// ather3d with v down (row 0 at the top), so it is read with flipY the other way.
		const map = light?.kind === 'spot-light' && obj.map;
		if (map) {
			let flipped = cookieTextures.get(map);
			if (!flipped) cookieTextures.set(map, (flipped = Object.create(map, { flipY: { value: !map.flipY } }) as ThreeTextureLike));
			const cookie = resolveTexture(flipped, true);
			if (cookie) useLightCookies(), (light = { ...light, map: cookie } as LightAttachment);
		}
		if (light) node.attach(light);
		else if (obj.type === 'PerspectiveCamera' || obj.type === 'OrthographicCamera') node.attach(importThreeCamera(obj));
		else if (obj.geometry) {
			const kind = primitiveKind(obj.type);
			const cacheKey = kind === 'sprite' ? `sprite:${obj.center?.x ?? 0.5},${obj.center?.y ?? 0.5}` : kind ?? 'mesh';
			let byKind = geomCache.get(obj.geometry);
			if (!byKind) geomCache.set(obj.geometry, (byKind = new Map()));
			let gHandle = byKind.get(cacheKey);
			if (!gHandle) {
				const data =
					kind === 'sprite' ? threeSprite(obj) : kind === 'wide' ? threeWideLines(obj.geometry) : kind ? asPrimitive(importThreeGeometry(obj.geometry), kind) : importThreeGeometry(obj.geometry);
				if (options.renderer) {
					gHandle = uploadGeometry(target, options.renderer, `three:geom:${obj.name ?? ''}`, data);
				} else {
					let bytes = data.positions.byteLength + data.normals.byteLength + data.indices.byteLength;
					for (const arr of [data.uvs, data.uvs1, data.uvs2, data.uvs3, data.colors, data.joints, data.weights]) bytes += arr?.byteLength ?? 0;
					for (const t of data.morphTargets ?? []) bytes += (t.positions?.byteLength ?? 0) + (t.normals?.byteLength ?? 0);
					gHandle = target.registry.create(`three:geom:${obj.name ?? ''}`, data, bytes, () => {});
				}
				byKind.set(cacheKey, gHandle);
				builderHandles.push(gHandle);
			}
			const rawMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
			let mHandle = rawMat ? matCache.get(rawMat) : undefined;
			if (!mHandle) {
				const slots: Array<[ThreeTextureLike, MaterialTextureSlot, ResourceHandle<TextureData>, 0 | 1, boolean]> = [];
				textureSink = (...use) => void slots.push(use);
				let mData: MaterialData;
				try {
					mData = importThreeMaterial(rawMat, { resolveTexture, ...(options.localClipping === false ? { localClipping: false } : {}) });
				} finally {
					textureSink = null;
				}
				for (const [tex, slot, h, channel, flipV] of slots) {
					let uses = textureUses.get(tex);
					if (!uses) textureUses.set(tex, (uses = []));
					uses.push({ data: mData, slot, h, channel, flipV });
				}
				mHandle = registerMaterial(target, `three:mat:${obj.name ?? ''}`, mData);
				if (rawMat) matCache.set(rawMat, mHandle);
				builderHandles.push(mHandle);
			}
			if (rawMat) materials.set(rawMat, mHandle);
			const influences = obj.morphTargetInfluences;
			const mesh: MeshAttachment = {
				kind: 'mesh',
				geometry: gHandle,
				material: mHandle,
				castShadow: obj.castShadow ?? false,
				receiveShadow: obj.receiveShadow ?? false,
				...(influences && influences.length > 0 && gHandle.value.morphTargets ? { morphWeights: Float32Array.from(influences) } : {}),
			};
			if (obj.skeleton && gHandle.value.joints) skinned.push({ obj, node, mesh });
			else node.attach(mesh);
		}
		nodes.set(obj, node);

		for (let i = 0; i < obj.children.length; i++) {
			node.add(convert(obj.children[i]!));
		}
		return node;
	};

	const importedRoot = convert(root);
	for (const { obj, node, mesh } of skinned) node.attach(withSkin(obj, mesh, nodes));
	const retexture = (tex: ThreeTextureLike, st: ThreeTextureState): void => {
		// The animated values win, even on a texture with matrixAutoUpdate: false, whose fixed matrix Three.js keeps
		// (so that there, animating its offset silently does nothing).
		const moved: ThreeTextureLike = { ...tex, matrixAutoUpdate: true, offset: { x: st.offset[0], y: st.offset[1] }, repeat: { x: st.repeat[0], y: st.repeat[1] }, center: { x: st.center[0], y: st.center[1] }, rotation: st.rotation };
		for (const { data, slot, h, channel, flipV } of textureUses.get(tex) ?? []) {
			const xf = threeTextureTransform(moved, h, channel, flipV);
			const all = { ...data.textureTransforms };
			if (xf) all[slot] = xf;
			else delete all[slot];
			(data as { textureTransforms?: MaterialData['textureTransforms'] }).textureTransforms = all;
		}
	};
	imports.set(importedRoot, { threeRoot: root, nodes, materials, textures: textureUses, retexture });
	// Release temporary builder references now that nodes, materials, and scene.environment retain their handles.
	for (const h of builderHandles) h.release();
	target.add(importedRoot);
	return importedRoot;
}

export {
	importThreeAnimations,
	type ImportThreeAnimationsOptions,
	type ImportedThreeAnimations,
	type SkippedThreeTrack,
} from './animations.ts';
