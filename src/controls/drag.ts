import type { SceneNode } from '../core/index.ts';
import { createMat4, invertMat4, transformPoint, type Ray, type Vec3 } from '../math/index.ts';
import { Raycaster, type RaycastHit } from '../spatial/index.ts';
import { pointerRay } from './pointer-ray.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

export interface DragNodesOptions {
	/** The node to move for a hit (its group, say), or `null` for one that stays (default: the node that was hit). */
	readonly pick?: (hit: RaycastHit) => SceneNode | null;
	/** Slide along the level plane through the grabbed point, instead of the one that faces the camera (default `false`). */
	readonly ground?: boolean;
	readonly onStart?: (node: SceneNode) => void;
	/** Before each move. Change `position` (in the node's parent's space) to snap or limit it. */
	readonly onMove?: (node: SceneNode, position: Vec3) => void;
	readonly onEnd?: (node: SceneNode) => void;
	/** Your own raycaster, to share its layers, thresholds and built BVHs. */
	readonly raycaster?: Raycaster;
}

/**
 * Lets the pointer move the meshes under `root`: the point grabbed stays under the pointer, whatever the node's parents.
 * Other controls on `element` get no events from a drag, so an orbit keeps still. Dispose it to stop.
 */
export function dragNodes(root: SceneNode, camera: SceneNode, element: HTMLElement, options: DragNodesOptions = {}): Disposable & { dispose(): void } {
	const raycaster = options.raycaster ?? new Raycaster();
	raycaster.camera ??= camera;
	const inverse = createMat4();
	let held: { node: SceneNode; id: number; grab: Vec3; start: Vec3; normal: Vec3 } | null = null;

	const rayAt = (e: PointerEvent): Ray => {
		for (const node of [root, camera]) {
			let top = node;
			while (top.parent) top = top.parent;
			top.updateWorldMatrices();
		}
		return pointerRay(camera, element, e.clientX, e.clientY);
	};
	/** `p`, a point in the world, in the space `node`'s position is in. */
	const toParent = (node: SceneNode, p: Vec3): Vec3 => (node.parent && invertMat4(inverse, node.parent.worldMatrix) ? transformPoint([0, 0, 0], inverse, p) : [...p]);

	const down = (e: PointerEvent): void => {
		if (held) return e.stopImmediatePropagation();
		if (e.button !== 0) return;
		const hit: RaycastHit = { node: null, triangleIndex: -1, distance: Infinity, point: [0, 0, 0], u: 0, v: 0 };
		if (!raycaster.raycastNodeFirst(root, rayAt(e), hit)) return;
		const node = options.pick ? options.pick(hit) : hit.node;
		if (!node) return;
		const m = camera.worldMatrix;
		held = { node, id: e.pointerId, grab: [...hit.point], start: [...node.position], normal: options.ground ? [0, 1, 0] : [m[8]!, m[9]!, m[10]!] };
		element.setPointerCapture?.(e.pointerId);
		e.stopImmediatePropagation();
		options.onStart?.(node);
	};
	const move = (e: PointerEvent): void => {
		if (!held) return;
		e.stopImmediatePropagation();
		if (e.pointerId !== held.id) return;
		const { node, grab, start, normal: n } = held, { origin: o, direction: d } = rayAt(e);
		const facing = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
		const t = ((grab[0] - o[0]) * n[0] + (grab[1] - o[1]) * n[1] + (grab[2] - o[2]) * n[2]) / facing;
		// Past the horizon the ray never meets the plane, and just under it, only absurdly far away.
		if (!(t > 0) || Math.abs(facing) < 0.02) return;
		const from = toParent(node, grab), to = toParent(node, [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t]);
		const position: Vec3 = [start[0] + to[0] - from[0], start[1] + to[1] - from[1], start[2] + to[2] - from[2]];
		options.onMove?.(node, position);
		node.setPosition(position[0], position[1], position[2]);
	};
	const up = (e: PointerEvent): void => {
		if (e.pointerId !== held?.id) return;
		const { node } = held;
		held = null;
		options.onEnd?.(node);
	};
	const listeners = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: up } as Record<string, (e: never) => void>;
	for (const [type, fn] of Object.entries(listeners)) element.addEventListener(type, fn as EventListener, true);
	const touchAction = element.style.touchAction;
	element.style.touchAction = 'none';
	const dispose = (): void => {
		for (const [type, fn] of Object.entries(listeners)) element.removeEventListener(type, fn as EventListener, true);
		element.style.touchAction = touchAction;
		held = null;
	};
	return { dispose, [DISPOSE_SYMBOL]: dispose };
}
