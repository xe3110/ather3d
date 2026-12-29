import type { SceneNode } from '../core/index.ts';
import { normalizeVec3, transformDirection, transformPoint, type Ray } from '../math/index.ts';

/** Half the height and width of what `camera` sees, one unit in front of it (anywhere, for an orthographic one), and its center. */
export function viewExtent(camera: SceneNode, aspect: number): { halfW: number; halfH: number; x: number; y: number; ortho: boolean } {
	const cam = camera.attachment;
	if (cam?.kind !== 'camera') throw new Error('ather3d: controls need a node with a camera attached');
	const o = cam.ortho;
	if (!o || 'halfHeight' in o) {
		const halfH = o ? o.halfHeight : Math.tan(cam.fovRad / 2);
		return { halfW: halfH * aspect, halfH, x: 0, y: 0, ortho: !!o };
	}
	const zoom = 2 * (o.zoom ?? 1);
	return { halfW: (o.right - o.left) / zoom, halfH: (o.top - o.bottom) / zoom, x: (o.left + o.right) / 2, y: (o.top + o.bottom) / 2, ortho: true };
}

/**
 * The world-space ray under a point of the page (a pointer event's `clientX` and `clientY`), for a `camera` that fills
 * `element`: what `Raycaster` takes to pick with. Perspective and orthographic. Uses the camera's `worldMatrix`, so
 * call it after `scene.update()` or a render.
 */
export function pointerRay(camera: SceneNode, element: Element, clientX: number, clientY: number): Ray {
	const box = element.getBoundingClientRect();
	const view = viewExtent(camera, box.width / box.height);
	const x = view.x + (((clientX - box.left) / box.width) * 2 - 1) * view.halfW;
	const y = view.y + (1 - ((clientY - box.top) / box.height) * 2) * view.halfH;
	const direction = transformDirection([0, 0, 0], camera.worldMatrix, view.ortho ? [0, 0, -1] : [x, y, -1]);
	return { origin: transformPoint([0, 0, 0], camera.worldMatrix, view.ortho ? [x, y, 0] : [0, 0, 0]), direction: normalizeVec3(direction, direction) };
}
