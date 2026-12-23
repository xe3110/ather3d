import { computeAABBFromPositions, type Vec3 } from '../math/index.ts';
import { SceneNode, type GeometryData, type LightAttachment, type MaterialData, type SceneGraph } from '../core/index.ts';
import {
	lambertShading,
	phongShading,
	physicalShading,
	toonShading,
	unlitShading,
	useShadingModel,
	type ShadingModel,
	type ShadingModelDef,
} from '../shading/index.ts';

/** Three.js material `type` → matching ather3d shading model. Anything else imports as PBR. */
const THREE_SHADING: Readonly<Record<string, ShadingModelDef>> = {
	MeshBasicMaterial: unlitShading,
	MeshLambertMaterial: lambertShading,
	MeshPhongMaterial: phongShading,
	MeshToonMaterial: toonShading,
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
	};
	readonly index?: ThreeAttributeLike | null;
}

export interface ThreeMaterialLike {
	readonly type?: string;
	readonly color?: { readonly r: number; readonly g: number; readonly b: number };
	readonly emissive?: { readonly r: number; readonly g: number; readonly b: number };
	readonly specular?: { readonly r: number; readonly g: number; readonly b: number };
	readonly shininess?: number;
	readonly metalness?: number;
	readonly roughness?: number;
	readonly opacity?: number;
	readonly transparent?: boolean;
	readonly clearcoat?: number;
	readonly clearcoatRoughness?: number;
	readonly sheen?: number;
	readonly sheenColor?: { readonly r: number; readonly g: number; readonly b: number };
	readonly sheenRoughness?: number;
	readonly ior?: number;
	readonly transmission?: number;
	readonly iridescence?: number;
	readonly iridescenceIOR?: number;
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

	return {
		positions,
		normals,
		indices,
		bounds: computeAABBFromPositions(positions),
	};
}

export function importThreeMaterial(src: ThreeMaterialLike | undefined): MaterialData {
	const def = THREE_SHADING[src?.type ?? ''];
	if (def) useShadingModel(def);
	const shading: ShadingModel = def?.name ?? 'pbr';
	return {
		shading,
		baseColor: [src?.color?.r ?? 1, src?.color?.g ?? 1, src?.color?.b ?? 1, src?.opacity ?? 1],
		metallic: src?.metalness ?? 0,
		roughness: src?.roughness ?? 0.5,
		// Three.js decides shadow casting per object (Object3D.castShadow), which importThreeScene maps
		// onto the mesh attachment, so every imported material allows it.
		castsShadow: true,
		...(src?.emissive ? { emissiveFactor: [src.emissive.r, src.emissive.g, src.emissive.b] as [number, number, number] } : {}),
		...(src?.specular ? { specularColor: [src.specular.r, src.specular.g, src.specular.b] as [number, number, number] } : {}),
		...(src?.shininess !== undefined ? { shininess: src.shininess } : {}),
		...(src?.transparent ? { alphaMode: 'blend' as const } : {}),
		...(src?.clearcoat !== undefined ? { clearcoat: src.clearcoat } : {}),
		...(src?.clearcoatRoughness !== undefined ? { clearcoatRoughness: src.clearcoatRoughness } : {}),
		...(src?.sheen !== undefined ? { sheen: src.sheen } : {}),
		...(src?.sheenColor ? { sheenColor: [src.sheenColor.r, src.sheenColor.g, src.sheenColor.b] as [number, number, number] } : {}),
		...(src?.sheenRoughness !== undefined ? { sheenRoughness: src.sheenRoughness } : {}),
		...(src?.ior !== undefined ? { ior: src.ior } : {}),
		...(src?.transmission !== undefined ? { transmission: src.transmission } : {}),
		...(src?.iridescence !== undefined ? { iridescence: src.iridescence } : {}),
		...(src?.iridescenceIOR !== undefined ? { iridescenceIOR: src.iridescenceIOR } : {}),
	};
}

/** Recursively imports a duck-typed Three.js scene graph into an `ather3d` `SceneGraph`. */
export function importThreeScene(root: ThreeObject3DLike, target: SceneGraph): SceneNode {
	const geomCache = new WeakMap<ThreeGeometryLike, ReturnType<typeof target.registry.create<GeometryData>>>();
	const matCache = new WeakMap<ThreeMaterialLike, ReturnType<typeof target.registry.create<MaterialData>>>();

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
				const bytes = data.positions.byteLength + data.normals.byteLength + data.indices.byteLength;
				gHandle = target.registry.create(`three:geom:${obj.name ?? ''}`, data, bytes, () => {});
				geomCache.set(obj.geometry, gHandle);
			}
			const rawMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
			let mHandle = rawMat ? matCache.get(rawMat) : undefined;
			if (!mHandle) {
				const mData = importThreeMaterial(rawMat);
				mHandle = target.registry.create(`three:mat:${obj.name ?? ''}`, mData, 64, () => {});
				if (rawMat) matCache.set(rawMat, mHandle);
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
	target.add(importedRoot);
	return importedRoot;
}
