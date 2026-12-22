import { computeAABBFromPositions } from '../math/index.ts';
import { SceneNode, type GeometryData, type MaterialData, type SceneGraph } from '../core/index.ts';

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
	readonly color?: { readonly r: number; readonly g: number; readonly b: number };
	readonly metalness?: number;
	readonly roughness?: number;
	readonly opacity?: number;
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
	return {
		baseColor: [src?.color?.r ?? 1, src?.color?.g ?? 1, src?.color?.b ?? 1, src?.opacity ?? 1],
		metallic: src?.metalness ?? 0,
		roughness: src?.roughness ?? 0.5,
		castsShadow: true,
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

		if (obj.geometry) {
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
