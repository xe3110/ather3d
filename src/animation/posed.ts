import { SceneNode, type GeometryData, type MeshAttachment } from '../core/index.ts';
import { deformGeometry } from './index.ts';

export interface PosedCopy {
	/** Holds the meshes. Not for a scene: for `raycastNodeFirst()` and `meshCollider()`. */
	readonly node: SceneNode;
	/** Takes the pose and place the meshes have now. Call it when they have moved, as often as it matters. */
	update(): void;
}

/**
 * The meshes under `target` in the shape skinning and morphing give them now, for rays and particles to hit: those see
 * the rest shape otherwise. Each `update()` deforms them on the CPU, and the next ray sorts their triangles anew.
 */
export function posedCopy(target: SceneNode): PosedCopy {
	const node = new SceneNode({ name: `${target.name}:posed` });
	const update = (): void => {
		let top = target;
		while (top.parent) top = top.parent;
		top.updateWorldMatrices();
		node.children.length = 0;
		const visit = (n: SceneNode): void => {
			if (!n.visible) return;
			const a = n.attachment;
			if (a?.kind === 'mesh') {
				const copy = new SceneNode({ name: n.name, layerMask: n.layerMask }), was = a.geometry.value;
				let geometry = a.geometry;
				if (a.skin || a.morphWeights?.length) {
					const value: GeometryData = { ...was, positions: new Float32Array(was.positions.length), normals: new Float32Array(was.normals.length) };
					deformGeometry(was, a.morphWeights, a.skin, n.worldMatrix, value.positions, value.normals);
					geometry = { value } as MeshAttachment['geometry'];
				}
				// Set, not attached: the copy holds on to nothing.
				const { skin: _, morphWeights: __, ...rest } = a;
				copy.attachment = { ...rest, geometry };
				copy.worldMatrix.set(n.worldMatrix);
				node.children.push(copy);
			}
			n.children.forEach(visit);
		};
		visit(target);
	};
	update();
	return { node, update };
}
