import type { SceneNode } from 'ather3d/core';
import { createMat4, invertMat4, multiplyMat4, transformAABB, type AABB } from 'ather3d/math';
import { BridgeRequestError, type BodySpec, type Vec3T } from './protocol.ts';

/** A body's shape, fitted to its node's mesh in the world's units. */
export interface Fit {
	readonly shape: NonNullable<BodySpec['shape']>;
	readonly size: Vec3T;
	readonly center: Vec3T;
	readonly scale: Vec3T;
}

const LIKE: Readonly<Record<string, Fit['shape']>> = { box: 'box', sphere: 'ball', cylinder: 'cylinder', capsule: 'capsule' };

/** `made`: the primitive its geometry was made of, where known. */
export function fitBody(node: SceneNode, spec: BodySpec, made?: string): Fit {
	let top = node;
	while (top.parent) top = top.parent;
	top.updateWorldMatrices();
	const m = node.worldMatrix, a = node.attachment, mesh = a?.kind === 'mesh' ? a : null;
	if (mesh?.instances) throw new BridgeRequestError('invalid', `"${node.name}" is an instanced mesh, which can't be one body: give each its own node`);
	const scale = [0, 4, 8].map((k) => Math.hypot(m[k]!, m[k + 1]!, m[k + 2]!)) as Vec3T;
	let box: { min: ArrayLike<number>; max: ArrayLike<number> } | null = mesh?.geometry.value.bounds ?? null;
	if (!box) {
		// A group: around all the meshes in it.
		const inv = createMat4(), all: AABB = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
		if (invertMat4(inv, m)) {
			const visit = (n: SceneNode): void => {
				if (n.attachment?.kind === 'mesh' && !n.attachment.instances) {
					const b: AABB = { min: [0, 0, 0], max: [0, 0, 0] };
					transformAABB(b, n.attachment.geometry.value.bounds, multiplyMat4(createMat4(), inv, n.worldMatrix));
					for (let k = 0; k < 3; k++) (all.min[k] = Math.min(all.min[k]!, b.min[k]!)), (all.max[k] = Math.max(all.max[k]!, b.max[k]!));
				}
				n.children.forEach(visit);
			};
			visit(node);
		}
		box = all.min[0]! <= all.max[0]! ? all : { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] };
	}
	const shape = spec.shape ?? (mesh ? (LIKE[made ?? ''] ?? (spec.kind === 'fixed' ? 'mesh' : 'hull')) : 'box');
	if (!mesh && (shape === 'hull' || shape === 'mesh')) throw new BridgeRequestError('invalid', `"${node.name}" has no mesh of its own to make a ${shape} of`);
	return {
		shape,
		size: spec.size ? [...spec.size] : (scale.map((s, k) => s * (box.max[k]! - box.min[k]!)) as Vec3T),
		center: scale.map((s, k) => (s * (box.max[k]! + box.min[k]!)) / 2) as Vec3T,
		scale,
	};
}
