// A photographed place to stand in: a panorama whose ground is laid out flat, so that people and animals stand on it and
// cast shadows on it, and the light of the same photo falling on them. See scripts/bake-places.mjs.
import { SceneNode, lambertMaterial, unlitMaterial, type GeometryData, type SceneGraph, type TextureData } from '../src/core/index.ts';
import { decodeRGBE, prefilterEnvironment, uploadTexture, type Renderer } from '../src/renderer/index.ts';
import { useExtraMaps, useToneMapping } from '../src/shading/index.ts';
import type { Stage } from './stage.ts';

export type PlaceName = keyof typeof PLACES;
type Vec3 = [number, number, number];

/** `away`: how far a camera may back off from where the photo was taken before its ground looks smeared. */
const PLACES = {
	/** Canary Wharf, London, on an overcast morning. */
	plaza: { height: 1.55, reach: 6.2, turn: 0, softness: 1, away: 5.6 },
	/** A meadow with trees around it, in the sun. */
	meadow: { height: 1.7, reach: 26, turn: 0, softness: 0, away: 9.5 },
} as const;

const assets = new URL(document.documentElement.dataset['routes'] === 'path' ? './assets/' : '../assets/', import.meta.url).href;
export async function asset(path: string): Promise<ArrayBuffer> {
	const r = await fetch(assets + path);
	if (!r.ok) throw new Error(`could not load ${path} (${r.status})`);
	return r.arrayBuffer();
}

/** The browser's own decoder, shrinking what the GPU can't hold. */
async function photo(bytes: ArrayBuffer, most: number): Promise<TextureData> {
	let bitmap = await createImageBitmap(new Blob([bytes]));
	if (bitmap.width > most) bitmap = await createImageBitmap(bitmap, { resizeWidth: most, resizeHeight: most / 2, resizeQuality: 'high' });
	const { width, height } = bitmap, canvas = new OffscreenCanvas(width, height), ctx = canvas.getContext('2d', { willReadFrequently: true })!;
	ctx.drawImage(bitmap, 0, 0);
	bitmap.close();
	return { width, height, format: 'rgba8unorm-srgb', data: new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer), generateMipmaps: true, anisotropy: 8, wrapS: 'repeat', wrapT: 'clamp-to-edge' };
}

/**
 * The panorama taken at `height` over the ground, as a surface around the origin: directions that meet the ground
 * nearer than `reach` land on it (`ground`), and the rest on a sphere (`far`). `turn` spins it about the vertical.
 */
function surfaces(height: number, reach: number, turn: number): { ground: GeometryData; far: GeometryData } {
	const edge = Math.PI / 2 + Math.atan2(height, reach), radius = Math.hypot(height, reach), around = 128;
	const part = (from: number, to: number, rings: number, flat: boolean): GeometryData => {
		const n = (rings + 1) * (around + 1), positions = new Float32Array(n * 3), normals = new Float32Array(n * 3), uvs = new Float32Array(n * 2), indices: number[] = [];
		for (let r = 0, i = 0; r <= rings; r++)
			for (let a = 0; a <= around; a++, i++) {
				const theta = from + ((to - from) * r) / rings, phi = (a / around - 0.5) * 2 * Math.PI - turn, s = Math.sin(theta), c = Math.cos(theta), t = flat ? height / -c : radius;
				positions.set([Math.cos(phi) * s * t, flat ? 0 : height + c * t, Math.sin(phi) * s * t], i * 3);
				normals.set([0, 1, 0], i * 3);
				uvs.set([a / around, theta / Math.PI], i * 2);
				if (r < rings && a < around) indices.push(i, i + around + 1, i + 1, i + 1, i + around + 1, i + around + 2);
			}
		return { positions, normals, uvs, indices: new Uint16Array(indices), bounds: { min: [-radius, flat ? 0 : height - radius, -radius], max: [radius, flat ? 0 : height + radius, radius] } };
	};
	return { ground: part(edge, Math.PI, 72, true), far: part(0, edge, 48, false) };
}

/** Puts the place around the origin of a stage's scene, and lights the scene with it. */
export async function addPlace(stage: Pick<Stage, 'material' | 'geometry' | 'keep'> & { scene: SceneGraph; renderer: Renderer }, name: PlaceName): Promise<{ maxRadius: number }> {
	const { scene, renderer } = stage, { height, reach, turn, softness, away } = PLACES[name];
	useToneMapping();
	const [image, light, info] = await Promise.all([
		asset(`places/${name}.webp`).then((b) => photo(b, Math.min(renderer.backend.maxTextureSize ?? 4096, 8192))),
		asset(`places/${name}.hdr`).then((b) => decodeRGBE(new Uint8Array(b))),
		asset(`places/${name}.json`).then((b) => JSON.parse(new TextDecoder().decode(b)) as { sun: Vec3; light: Vec3; ground: Vec3 }),
		useExtraMaps(),
	]);
	const picture = uploadTexture(scene, renderer, `${name} photo`, image), environment = prefilterEnvironment(scene, renderer, `${name} light`, light, { size: 128 });
	stage.keep(() => (picture.release(), environment.release()));
	scene.environment = environment;
	scene.environmentRotation = turn;
	const { ground, far } = surfaces(height, reach, turn);
	// The photo is shown as it is: its ground is lit and shadowed, but scaled so that the light cancels out.
	scene.add(new SceneNode({ name: 'Ground', attachment: { kind: 'mesh', geometry: stage.geometry('Ground', ground), material: stage.material('Ground', lambertMaterial({ baseColor: [...info.ground, 1], baseColorTexture: picture, toneMapped: false })), castShadow: false, receiveShadow: true } }));
	scene.add(new SceneNode({ name: 'Surroundings', attachment: { kind: 'mesh', geometry: stage.geometry('Surroundings', far), material: stage.material('Surroundings', unlitMaterial({ baseColorTexture: picture, toneMapped: false, doubleSided: true })), castShadow: false, receiveShadow: false } }));
	const [x, y, z] = info.sun, c = Math.cos(turn), s = Math.sin(turn), most = Math.max(...info.light);
	scene.add(
		new SceneNode({
			name: 'Sun',
			position: [(x * c + z * s) * 20, y * 20, (z * c - x * s) * 20],
			attachment: { kind: 'directional-light', color: info.light.map((v) => v / most) as Vec3, intensity: most, castShadow: true, shadow: { extent: softness ? 3.6 : 7, bias: 0.0004, normalBias: 1.5, intensity: 1, far: 50 } },
		}),
	);
	return { maxRadius: away };
}
