import type { OrbitController } from './index.ts';
import { viewExtent } from './pointer-ray.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

export interface PanZoomOptions {
	/** Slide along the ground instead of across the screen, as maps do (default `false`). */
	readonly ground?: boolean;
	/** The left button or one finger pans, and the right button orbits, as in maps (default `false`: the other way round). */
	readonly swap?: boolean;
	/** How fast the wheel and trackpad zoom (default 1). */
	readonly zoomSpeed?: number;
}

/**
 * Adds panning and touch gestures to an `OrbitController` on `element`: drag with the right or middle button, or with
 * Shift, to pan; pinch to zoom and slide two fingers to pan. The wheel and pinches zoom toward the pointer, by a share
 * of the distance, so they suit scenes of any size. Dispose it to take them off again.
 */
export function panZoom(orbit: OrbitController, element: HTMLElement, options: PanZoomOptions = {}): Disposable & { dispose(): void } {
	const { ground = false, swap = false, zoomSpeed = 1 } = options;
	const pointers = new Map<number, [x: number, y: number]>();
	let panning = false;

	/** Moves the target by (dx, dy) pixels, as if what is under the pointer were dragged along. */
	const pan = (dx: number, dy: number): void => {
		const box = element.getBoundingClientRect();
		const view = viewExtent(orbit.camera, box.width / box.height);
		const depth = view.ortho ? 1 : orbit.radius;
		const right = (-dx * 2 * view.halfW * depth) / box.width, up = (dy * 2 * view.halfH * depth) / box.height;
		const sin = Math.sin(orbit.theta), cos = Math.cos(orbit.theta), low = Math.cos(orbit.phi);
		// Along the ground, a pixel covers more the lower the camera looks; below about 10° that stops growing.
		const forward = ground ? up / Math.max(0.17, Math.abs(low)) * (low < 0 ? -1 : 1) : up * low;
		orbit.target[0] += right * cos - forward * sin;
		orbit.target[2] += -right * sin - forward * cos;
		if (!ground) orbit.target[1] += up * Math.sin(orbit.phi);
	};
	/** Multiplies the distance by `factor`, keeping what is at (x, y) on the page where it is. */
	const zoom = (factor: number, x: number, y: number): void => {
		const radius = Math.min(orbit.maxRadius, Math.max(orbit.minRadius, orbit.radius * factor));
		const box = element.getBoundingClientRect(), k = 1 - radius / orbit.radius;
		// An orthographic view doesn't change with distance, so there is nothing to keep in place.
		if (!viewExtent(orbit.camera, 1).ortho) pan((box.left + box.width / 2 - x) * k, (box.top + box.height / 2 - y) * k);
		orbit.radius = radius;
	};
	const middle = (): [x: number, y: number, apart: number] => {
		const [a, b] = [...pointers.values()] as [[number, number], [number, number]];
		return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.hypot(a[0] - b[0], a[1] - b[1]) || 1];
	};

	// These listen in the capture phase, ahead of the orbit's own, and keep from it the events they use.
	const down = (e: PointerEvent): void => {
		pointers.set(e.pointerId, [e.clientX, e.clientY]);
		// Goes on getting moves, and the release, from outside the element.
		element.setPointerCapture?.(e.pointerId);
		panning = pointers.size > 1 || (e.button === 0 && !e.shiftKey) === swap;
		if (panning) e.stopImmediatePropagation();
	};
	const move = (e: PointerEvent): void => {
		const at = pointers.get(e.pointerId);
		if (!at || !panning) return;
		e.stopImmediatePropagation();
		const before = pointers.size > 1 ? middle() : null;
		const dx = e.clientX - at[0], dy = e.clientY - at[1];
		at[0] = e.clientX;
		at[1] = e.clientY;
		if (!before) return pan(dx, dy);
		const after = middle();
		pan(after[0] - before[0], after[1] - before[1]);
		zoom(before[2] / after[2], after[0], after[1]);
	};
	const up = (e: PointerEvent): void => void pointers.delete(e.pointerId);
	const wheel = (e: WheelEvent): void => {
		// The page must not scroll, nor (a trackpad pinch, which comes with Ctrl) zoom.
		e.preventDefault();
		e.stopImmediatePropagation();
		// Firefox may count lines. A trackpad pinch counts in small steps.
		const step = e.deltaY * (e.deltaMode === 1 ? 16 : 1) * (e.ctrlKey ? 10 : 1);
		zoom(Math.exp(Math.max(-240, Math.min(240, step)) * 0.0012 * zoomSpeed), e.clientX, e.clientY);
	};
	const menu = (e: Event): void => e.preventDefault();

	const listeners = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: up, wheel, contextmenu: menu } as Record<string, (e: never) => void>;
	for (const [type, fn] of Object.entries(listeners)) element.addEventListener(type, fn as EventListener, { capture: true, passive: false });
	// Otherwise the browser scrolls or zooms the page with the fingers, and stops sending moves.
	const touchAction = element.style.touchAction;
	element.style.touchAction = 'none';
	const dispose = (): void => {
		for (const [type, fn] of Object.entries(listeners)) element.removeEventListener(type, fn as EventListener, { capture: true });
		element.style.touchAction = touchAction;
		pointers.clear();
	};
	return { dispose, [DISPOSE_SYMBOL]: dispose };
}
