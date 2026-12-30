// One loader for all formats: a format's reader says what is in a file, and this puts it in a scene.
import type { AnimationClip } from '../animation/index.ts';
import { SceneNode, pbrMaterial, unlitMaterial, type GeometryData, type MaterialData, type ResourceHandle, type SceneGraph, type SkeletonData, type TextureData, type TextureTransform } from '../core/index.ts';
import { decodeImageFile } from '../renderer/decode.ts';
import type { Font } from '../text/font.ts';
import { registerMaterial, registerPrimitives, uploadGeometry, uploadTexture, type Renderer } from '../renderer/index.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

/** A picture that a model's material uses. */
export interface ModelMap {
	/** Its name, as the model's file has it. */
	readonly file: string;
	/** What is in it, if the model's file holds it. */
	readonly bytes?: Uint8Array | undefined;
	/** Its pixels, RGBA from the top left, if they are in hand; or what makes them of other pictures. */
	readonly pixels?: TextureData | ((open: (map: ModelMap) => Promise<TextureData>) => Promise<TextureData>) | undefined;
	readonly clamp?: boolean | undefined;
	readonly transform?: TextureTransform | undefined;
	/** Its colors are plain numbers, not sRGB. */
	readonly linear?: boolean;
}
/** @internal The maps a reader may fill. */
export type MapKey = 'baseColorTexture' | 'emissiveTexture' | 'alphaTexture' | 'bumpTexture' | 'normalTexture' | 'roughnessTexture' | 'metalnessTexture' | 'occlusionTexture' | 'transmissionTexture' | 'clearcoatTexture' | 'clearcoatRoughnessTexture' | 'clearcoatNormalTexture' | 'sheenColorTexture';
export interface ModelMaterial {
	readonly name: string;
	/** The material without its pictures, as `pbrMaterial()` takes it. */
	readonly data: Partial<MaterialData>;
	readonly maps?: Readonly<Partial<Record<MapKey, ModelMap | undefined>>>;
	/** Light does nothing to it. */
	readonly unlit?: boolean;
	/** It has coats, glass, velvet or others that `pbrMaterial()` doesn't draw: made with `LoadModelOptions.physical`, if the app gives that. */
	readonly physical?: boolean;
}
export interface ModelMesh {
	/** The node that shows it, which has nothing else to show. */
	readonly node: SceneNode;
	readonly geometry: GeometryData;
	readonly material?: ModelMaterial | undefined;
	readonly skin?: SkeletonData | undefined;
	readonly morphWeights?: Float32Array | undefined;
	readonly instances?: Float32Array | undefined;
}
/** What a file holds, before a renderer has it. Its lights and cameras are on its nodes already, in the file's own units. */
export interface Model {
	readonly root: SceneNode;
	readonly meshes: readonly ModelMesh[];
	readonly animations?: readonly AnimationClip[];
	/** Materials to load though no mesh may have them. */
	readonly materials?: readonly ModelMaterial[];
	/** Which way is up in it (default `'y'`). */
	readonly up?: 'x' | 'y' | 'z';
	/** How long its unit is, in meters (default 1). */
	readonly meters?: number;
	/** Reads the pictures its materials name (default: `ModelSource.read`). */
	readonly read?: ModelSource['read'];
}
/** What a reader may ask for. */
export interface ModelSource {
	/** Reads a file that the model names. */
	read(file: string): Promise<Uint8Array>;
	warn(message: string): void;
	/** How many times to divide the faces of subdivision surfaces. */
	readonly subdivide: number;
	/** For pictures thrown onto things from the camera. */
	readonly camera?: { readonly node: SceneNode; readonly aspect: number } | undefined;
	/** Pixels of a picture's file. */
	readonly decode?: (file: Uint8Array) => Promise<TextureData>;
	/** For words, instead of the browser's. */
	readonly font?: Font | undefined;
}
/** A format, for `loadModel()`: `fbx`, `collada`, `usd`, … */
export type ModelReader = (file: Uint8Array, source: ModelSource) => Model | Promise<Model>;

export interface LoadModelOptions {
	readonly signal?: AbortSignal;
	readonly castShadow?: boolean;
	readonly receiveShadow?: boolean;
	/** Loads the files a model names, given their names resolved against its address (default `fetch`). */
	readonly loadUri?: (uri: string, signal?: AbortSignal) => Promise<Uint8Array>;
	/** For meshes without a material of their own (default: light gray, with vertex colors if there are any). */
	readonly material?: ResourceHandle<MaterialData>;
	/** Give it `physicalMaterial` for coats, glass, velvet and thin films in the formats that have them (USD and MaterialX). It isn't loaded by itself, as its shaders are large. */
	readonly physical?: (data: Partial<MaterialData>) => MaterialData;
	/** `false` leaves the file's lights out. */
	readonly lights?: boolean;
	/** How many times to divide the faces of subdivision surfaces, 4 times as many faces each time (default 2; 0 shows their cages). */
	readonly subdivide?: number;
	/** For the words in drawings (SVG, STEP, IGES), of `parseFont()` in `ather3d/text`. By default the browser draws them in its own fonts; where there is none, as in Node, they are in the computer's fonts, or in plain lines if it has none. */
	readonly font?: Font;
	/** Whose view fills the pictures that LightWave objects have thrown onto them from the camera. They stay as they are when it moves later. */
	readonly camera?: SceneNode;
	/** How wide that view is for its height (default: as the renderer's canvas). */
	readonly aspect?: number;
	/** Leaves the model as its file has it. By default, one that says so is turned to have Y up, and scaled to meters. */
	readonly asIs?: boolean;
	/** Called for each thing that can't be read; the model loads without it. Default `console.warn`. */
	readonly onWarning?: (message: string) => void;
}
export interface LoadedModel extends Disposable {
	/** The model, added to the scene. */
	readonly root: SceneNode;
	/** Its clips, for an `AnimationMixer`. */
	readonly animations: readonly AnimationClip[];
	/** Nodes that carry the file's lights. They cast no shadows. */
	readonly lights: readonly SceneNode[];
	/** Nodes that carry the file's cameras, ready for `renderer.render()`. */
	readonly cameras: readonly SceneNode[];
	/** Its materials by name, for meshes of the app's own; disposed of with the model. */
	readonly materials: ReadonlyMap<string, ResourceHandle<MaterialData>>;
	readonly warnings: readonly string[];
	dispose(): void;
}

const fetchFile = async (uri: string, { loadUri, signal }: LoadModelOptions): Promise<Uint8Array> => {
	if (loadUri) return loadUri(uri, signal);
	const response = await fetch(uri, signal ? { signal } : {});
	if (!response.ok) throw new Error(`ather3d: ${uri} answered ${response.status}`);
	return new Uint8Array(await response.arrayBuffer());
};

/** Leaves and fences are cut out of their picture: it has pixels that don't show. */
const clearIn = (rgba: Uint8Array): boolean => {
	for (let i = 3; i < rgba.length; i += 4) if (rgba[i]! < 128) return true;
	return false;
};

/** Fetches a model with its pictures, and adds it to `scene`: `loadModel('robot.fbx', fbx, scene, renderer)`. For a file already in hand, see `buildModel()`. */
export async function loadModel(url: string | URL, format: ModelReader, scene: SceneGraph, renderer: Renderer, options: LoadModelOptions = {}): Promise<LoadedModel> {
	const address = new URL(url, typeof document === 'undefined' ? undefined : document.baseURI).href;
	return buildModel(await fetchFile(address, options), address, format, scene, renderer, options);
}

/** Adds the model in `file` to `scene`. The files it names are looked up next to `base`, its address. */
export async function buildModel(file: ArrayBuffer | Uint8Array, base: string, format: ModelReader, scene: SceneGraph, renderer: Renderer, options: LoadModelOptions = {}): Promise<LoadedModel> {
	const { signal, castShadow = true, receiveShadow = true, asIs } = options, warnings: string[] = [], held: { release(): void }[] = [];
	const warn = (message: string): void => {
		if (!warnings.includes(message)) warnings.push(message), (options.onWarning ?? console.warn)(`ather3d: ${message}`);
	};
	const near = (name: string): Promise<Uint8Array> => {
		// Next to the model, or by the name as it is, when that has no full address.
		try {
			name = new URL(name.replace(/[#?]/g, encodeURIComponent), base).href;
		} catch {
			// Its name will do.
		}
		return fetchFile(name, options);
	};
	const read = async (name: string): Promise<Uint8Array> => {
		const path = name.replace(/\\/g, '/'), last = path.split('/').pop()!;
		// A path on the computer the model was made on says nothing here: only the file's own name does.
		if (last === path || /^(file:|\/|[a-z]:)/i.test(path)) return near(last).catch((error) => {
			signal?.throwIfAborted();
			// A folder that many programs save pictures in.
			return near(`textures/${last}`).catch(() => { throw error; });
		});
		return near(path).catch((error) => {
			// Many files are moved next to their model without telling it.
			if (/^\w\w+:/.test(path)) throw error;
			signal?.throwIfAborted();
			return near(last).catch(() => near(`textures/${last}`)).catch(() => { throw error; });
		});
	};
	const canvas = (renderer.backend as { readonly canvas?: { readonly width: number; readonly height: number } }).canvas;
	const { root, meshes, materials = [], animations = [], up = 'y', meters = 1, read: open = read } = await format(file instanceof Uint8Array ? file : new Uint8Array(file), { read, warn, decode: decodeImageFile, subdivide: options.subdivide ?? 2, font: options.font, camera: options.camera && { node: options.camera, aspect: options.aspect ?? (canvas ? canvas.width / canvas.height : 1) } });
	const lights: SceneNode[] = [], cameras: SceneNode[] = [], byName = new Map<string, ResourceHandle<MaterialData>>();
	const dispose = (): void => {
		root.dispose();
		for (const h of held.splice(0)) h.release();
	};
	try {
		signal?.throwIfAborted();
		root.name ||= decodeURIComponent(base.split(/[?#]/)[0]!.split('/').pop() || 'model');
		if (!asIs) {
			const s = Math.SQRT1_2;
			if (up !== 'y') root.setQuaternion(up === 'z' ? -s : 0, 0, up === 'z' ? 0 : s, s);
			if (meters !== 1) root.setScale(meters, meters, meters);
		}
		const todo = [root], far = asIs ? 1 : meters;
		for (let node = todo.pop(); node; node = todo.pop()) {
			todo.push(...node.children);
			const a = node.attachment;
			if (a?.kind === 'camera') {
				cameras.push(node);
				node.attach({ ...a, near: a.near * far, far: a.far * far, ...(a.ortho && 'halfHeight' in a.ortho ? { ortho: { halfHeight: a.ortho.halfHeight * far } } : {}) });
			} else if (a && options.lights === false) node.attach(null);
			else if (a) {
				lights.push(node);
				// As bright from as far away, however long the file's unit is.
				if (a.kind === 'point-light' || a.kind === 'spot-light') node.attach({ ...a, intensity: a.intensity * far ** (a.decay ?? 2), range: (a.range ?? 0) * far });
				else if (a.kind === 'rect-area-light') node.attach({ ...a, width: a.width * far, height: a.height * far, range: (a.range ?? 0) * far });
			}
		}
		if (meshes.some((m) => m.geometry.topology === 'points')) {
			const { pointCorners, primitiveVertex, spriteBounds } = await import('../primitives/support.ts');
			registerPrimitives(primitiveVertex, spriteBounds, pointCorners);
		}
		const pictures = new Map<unknown, Promise<TextureData>>(), textures = new Map<string, ResourceHandle<TextureData>>(), looks = new Map<string, Promise<ResourceHandle<MaterialData>>>();
		const numbers = new Map<unknown, number>(), numberOf = (x: unknown): number => numbers.get(x) ?? (numbers.set(x, numbers.size), numbers.size - 1);
		const idOf = ({ file, bytes, pixels }: ModelMap): unknown => pixels ?? bytes ?? file, pixelsOf = (map: ModelMap): Promise<TextureData> => {
			const id = idOf(map), { file, bytes, pixels } = map;
			let picture = pictures.get(id);
			if (!picture) pictures.set(id, (picture = (async () => (typeof pixels === 'function' ? pixels(pixelsOf) : pixels ?? decodeImageFile(await (bytes ?? open(file)))))()));
			return picture;
		};
		const lookOf = async ({ name, data: plain, maps = {}, unlit, physical }: ModelMaterial, topology: GeometryData['topology'], vertexColors: boolean): Promise<ResourceHandle<MaterialData>> => {
			const data: Record<string, unknown> = { ...plain, ...(vertexColors ? { vertexColors } : {}) }, transforms: Record<string, TextureTransform> = {};
			await Promise.all(Object.entries(maps).map(async ([slot, map]) => {
				if (!map) return;
				const { file: from, clamp, transform, linear } = map, id = idOf(map), pixels = await pixelsOf(map).catch((error) => {
					signal?.throwIfAborted();
					return void warn(`the model draws without ${from}: ${error instanceof Error ? error.message : error}`);
				});
				if (!pixels) return;
				// Colors are sRGB, and the rest plain numbers.
				const format = !linear && /^(baseC|emissive|sheenC)/.test(slot) ? 'rgba8unorm-srgb' : 'rgba8unorm', wrap = clamp ? 'clamp-to-edge' : 'repeat', key = `${numberOf(id)} ${format} ${wrap}`;
				let texture = textures.get(key);
				if (!texture) textures.set(key, (texture = uploadTexture(scene, renderer, from, { ...pixels, format, wrapS: wrap, wrapT: wrap }))), held.push(texture);
				data[slot] = texture;
				if (slot === 'baseColorTexture' && !data['alphaMode'] && clearIn(pixels.data as Uint8Array)) data['alphaMode'] = 'mask';
				if (transform) transforms[slot.replace('Texture', '')] = transform;
			}));
			if (Object.keys(transforms).length) data['textureTransforms'] = transforms;
			if (data['alphaTexture']) data['alphaMode'] ??= 'mask';
			// A map says it all, unless the file has a number to go with it.
			for (const [map, key] of [['roughnessTexture', 'roughness'], ['metalnessTexture', 'metallic']] as const) if (data[map]) data[key] ??= 1;
			if (data['emissiveTexture']) data['emissiveFactor'] ??= [1, 1, 1];
			if (physical && !options.physical) warn(`the material ${name} is drawn simpler than it is: give loadModel() the option physical: physicalMaterial`);
			// Lines and points have no surface for light to fall on.
			const handle = registerMaterial(scene, name, unlit || topology ? unlitMaterial({ ...data, ...(topology === 'points' ? { pointSize: 1, sizeAttenuation: false } : {}) }) : ((physical && options.physical) || pbrMaterial)(data));
			held.push(handle), byName.set(name, handle);
			return handle;
		};
		for (const m of materials) await lookOf(m, undefined, false);
		const gray: ModelMaterial = { name: 'plain', data: { baseColor: [0.8, 0.8, 0.8, 1], roughness: 0.7 } };
		const geometries = new Map<GeometryData, ResourceHandle<GeometryData>>();
		const taken = new Set<SceneNode>();
		await Promise.all(meshes.map(async ({ node, geometry, material, skin, morphWeights, instances }) => {
			// A node holds one mesh: more of them go on nodes within it.
			if (taken.has(node)) { const inner = new SceneNode({ name: node.name }); node.add(inner), (node = inner); }
			taken.add(node);
			const key = `${numberOf(material)} ${geometry.topology} ${!!geometry.colors}`;
			let look = looks.get(key);
			if (!look && (material || !options.material)) looks.set(key, (look = lookOf(material ?? { ...gray, ...(geometry.colors ? { data: { roughness: 0.7 } } : {}) }, geometry.topology, !!geometry.colors)));
			const drawn = look ? await look : options.material!;
			let handle = geometries.get(geometry);
			if (!handle) geometries.set(geometry, (handle = uploadGeometry(scene, renderer, node.name || 'model', geometry))), held.push(handle);
			node.attach({ kind: 'mesh', geometry: handle, material: drawn, castShadow, receiveShadow, ...(skin ? { skin } : {}), ...(morphWeights ? { morphWeights } : {}), ...(instances ? { instances } : {}) });
		}));
		signal?.throwIfAborted();
		scene.root.add(root);
	} catch (error) {
		dispose();
		throw error;
	}
	return { root, animations, lights, cameras, materials: byName, warnings, dispose, [DISPOSE_SYMBOL]: dispose };
}
