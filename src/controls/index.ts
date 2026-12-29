import type { SceneNode } from '../core/index.ts';
import {
	createMat4,
	invertMat4,
	lookAtMat4,
	quatFromRotationMatrix,
	type Quat,
	type Vec3,
} from '../math/index.ts';

export { dragNodes, type DragNodesOptions } from './drag.ts';
export { FlyController, type FlyControllerOptions } from './fly.ts';
export { TransformGizmo, type GizmoMode, type GizmoOptions, type Placement } from './gizmo.ts';
export { panZoom, type PanZoomOptions } from './pan-zoom.ts';
export { pointerRay } from './pointer-ray.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

export interface OrbitControllerOptions {
	readonly radius?: number;
	readonly theta?: number;
	readonly phi?: number;
	readonly damping?: number;
	readonly minRadius?: number;
	readonly maxRadius?: number;
	readonly target?: Vec3;
}

/**
 * Tree-shakeable orbit camera controller with inertial damping,
 * `prefers-reduced-motion` awareness, and deterministic `[Symbol.dispose]()` cleanup.
 */
export class OrbitController implements Disposable {
	readonly camera: SceneNode;
	readonly target: Vec3;
	radius: number;
	theta: number;
	phi: number;
	private _velTheta = 0;
	private _velPhi = 0;
	private readonly _damping: number;
	readonly minRadius: number;
	readonly maxRadius: number;
	private _element: EventTarget | null = null;
	private _dragging = false;
	private _lastX = 0;
	private _lastY = 0;
	private readonly _tmpView = createMat4();
	private readonly _tmpWorld = createMat4();
	private readonly _tmpQuat: Quat = [0, 0, 0, 1];

	private readonly _onPointerDown = (e: Event): void => {
		const pe = e as PointerEvent;
		this._dragging = true;
		this._lastX = pe.clientX;
		this._lastY = pe.clientY;
	};

	private readonly _onPointerMove = (e: Event): void => {
		const pe = e as PointerEvent;
		// No button down: it was let go outside the element, or the browser took the touch over.
		if (pe.buttons === 0) this._dragging = false;
		if (!this._dragging) return;
		const dx = pe.clientX - this._lastX;
		const dy = pe.clientY - this._lastY;
		this._lastX = pe.clientX;
		this._lastY = pe.clientY;
		this._velTheta -= dx * 0.005;
		this._velPhi -= dy * 0.005;
	};

	private readonly _onPointerUp = (): void => {
		this._dragging = false;
	};

	private readonly _onWheel = (e: Event): void => {
		const we = e as WheelEvent;
		this.radius = Math.min(this.maxRadius, Math.max(this.minRadius, this.radius + we.deltaY * 0.005));
	};

	constructor(camera: SceneNode, element: EventTarget | null, options: OrbitControllerOptions = {}) {
		this.camera = camera;
		this.target = options.target ? [...options.target] : [0, 0, 0];
		this.radius = options.radius ?? 4.5;
		this.theta = options.theta ?? 0.65;
		this.phi = options.phi ?? 1.1;
		this._damping = options.damping ?? 0.88;
		this.minRadius = options.minRadius ?? 1.0;
		this.maxRadius = options.maxRadius ?? 50.0;
		this._element = element;
		if (element) {
			element.addEventListener('pointerdown', this._onPointerDown);
			element.addEventListener('pointermove', this._onPointerMove);
			element.addEventListener('pointerup', this._onPointerUp);
			element.addEventListener('wheel', this._onWheel, { passive: true });
		}
		this.update();
	}

	update(): void {
		const reducedMotion =
			typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
		this.theta += this._velTheta;
		this.phi = Math.min(Math.PI - 0.05, Math.max(0.05, this.phi + this._velPhi));
		const damp = reducedMotion ? 0 : this._damping;
		this._velTheta *= damp;
		this._velPhi *= damp;

		const sinP = Math.sin(this.phi);
		const x = this.target[0] + this.radius * sinP * Math.sin(this.theta);
		const y = this.target[1] + this.radius * Math.cos(this.phi);
		const z = this.target[2] + this.radius * sinP * Math.cos(this.theta);
		this.camera.setPosition(x, y, z);

		lookAtMat4(this._tmpView, [x, y, z], this.target, [0, 1, 0]);
		if (invertMat4(this._tmpWorld, this._tmpView)) {
			quatFromRotationMatrix(this._tmpQuat, this._tmpWorld);
			this.camera.setQuaternion(this._tmpQuat[0], this._tmpQuat[1], this._tmpQuat[2], this._tmpQuat[3]);
		}
	}

	dispose(): void {
		if (!this._element) return;
		this._element.removeEventListener('pointerdown', this._onPointerDown);
		this._element.removeEventListener('pointermove', this._onPointerMove);
		this._element.removeEventListener('pointerup', this._onPointerUp);
		this._element.removeEventListener('wheel', this._onWheel);
		this._element = null;
	}

	[DISPOSE_SYMBOL](): void {
		this.dispose();
	}
}
