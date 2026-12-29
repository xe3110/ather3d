import { SceneNode, unlitMaterial, type GeometryData, type MaterialData, type ResourceHandle, type SceneGraph } from '../core/index.ts';
import { createMat4, decomposeTRS, invertMat4, normalizeVec3, quatFromAxisAngle, transformDirection, transformPoint, type Quat, type Ray, type Vec3 } from '../math/index.ts';
import { createBoxGeometry, registerMaterial, uploadGeometry, type Renderer } from '../renderer/index.ts';
import { createConeGeometry, createCylinderGeometry, createPlaneGeometry, createTorusGeometry } from '../shapes/index.ts';
import { pointerRay, viewExtent } from './pointer-ray.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

export type GizmoMode = 'move' | 'turn' | 'scale';
/** A node's own position, rotation and scale. */
export interface Placement {
	readonly position: Readonly<Vec3>;
	readonly quaternion: Readonly<Quat>;
	readonly scale: Readonly<Vec3>;
}

export interface GizmoOptions {
	/** What the handles do at first (default `'move'`). */
	readonly mode?: GizmoMode;
	/** Line the handles up with the object's own axes instead of the world's (default `false`). Scaling always uses its own. */
	readonly local?: boolean;
	/** The handles' size, as a share of the view's height (default 0.16). */
	readonly size?: number;
	readonly onStart?: (node: SceneNode) => void;
	readonly onChange?: (node: SceneNode) => void;
	/** After a drag, with where the node was before it: what an undo needs. */
	readonly onEnd?: (node: SceneNode, before: Placement) => void;
}

/** One handle: along `axis` (0 to 2: X, Y, Z), across it (`plane`), or on all three (`axis` 3). */
interface Handle {
	readonly mode: GizmoMode;
	readonly axis: number;
	readonly plane: boolean;
	readonly node: SceneNode;
	readonly material: ResourceHandle<MaterialData>;
	readonly color: Vec3;
	/** Points along it, in the gizmo's space, that the pointer is measured against. */
	readonly points: readonly Vec3[];
}

const COLORS: readonly Vec3[] = [[0.9, 0.06, 0.08], [0.16, 0.6, 0.04], [0.04, 0.2, 0.95], [0.75, 0.75, 0.75]];
const LIT: Vec3 = [1, 0.72, 0.05];
const HALF = Math.SQRT1_2;
/** Turns that lay a shape made along +Y along X, Y or Z, and one made facing +Z along them. */
const FROM_Y: readonly Quat[] = [[0, 0, -HALF, HALF], [0, 0, 0, 1], [HALF, 0, 0, HALF]];
const FROM_Z: readonly Quat[] = [[0, HALF, 0, HALF], [-HALF, 0, 0, HALF], [0, 0, 0, 1]];
const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const along = (axis: number, by = 1): Vec3 => [0, 1, 2].map((k) => (k === axis ? by : 0)) as Vec3;
const multiply = (a: Readonly<Quat>, b: Readonly<Quat>): Quat => [
	a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
	a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
	a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
	a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const snapped = (v: number, step: number): number => (step > 0 ? Math.round(v / step) * step : v);

/**
 * Handles to move, turn and scale an object with: set `target`, and call `update()` before each render. They keep their
 * size on screen and draw over the scene. While one is dragged, or under the pointer when it goes down, other controls
 * on the element (made after it) get no events. Mouse, pen and touch.
 */
export class TransformGizmo implements Disposable {
	/** The object the handles are on; `null` hides them. */
	target: SceneNode | null = null;
	mode: GizmoMode;
	local: boolean;
	size: number;
	/** Steps to move by (world units), turn by (radians) and scale by; 0 for none. */
	moveStep = 0;
	turnStep = 0;
	scaleStep = 0;
	readonly camera: SceneNode;
	private readonly _element: HTMLElement;
	private readonly _options: GizmoOptions;
	private readonly _root = new SceneNode({ name: 'ather3d:gizmo', visible: false });
	private readonly _handles: Handle[] = [];
	private readonly _owned: { release(): void }[] = [];
	private _hover: Handle | null = null;
	private _drag: { handle: Handle; id: number; node: SceneNode; before: Placement; center: Vec3; axis: Vec3; parent: Quat; own: Quat; grab: Vec3; x: number; y: number; angle: number; reach: number } | null = null;
	private _off: (() => void) | null = null;

	constructor(scene: SceneGraph, renderer: Renderer, camera: SceneNode, element: HTMLElement, options: GizmoOptions = {}) {
		this.camera = camera;
		this._element = element;
		this._options = options;
		this.mode = options.mode ?? 'move';
		this.local = options.local ?? false;
		this.size = options.size ?? 0.16;

		const shape = (name: string, data: GeometryData): ResourceHandle<GeometryData> => {
			const h = uploadGeometry(scene, renderer, `ather3d:gizmo:${name}`, data);
			this._owned.push(h);
			return h;
		};
		const shaft = shape('shaft', createCylinderGeometry(0.012, 0.012, 1, 8)), tip = shape('tip', createConeGeometry(0.05, 0.2, 16));
		const sheet = shape('sheet', createPlaneGeometry(0.24, 0.24)), ring = shape('ring', createTorusGeometry(1, 0.012, 8, 96)), cube = shape('cube', createBoxGeometry(0.1));
		const handle = (mode: GizmoMode, axis: number, plane: boolean, points: readonly Vec3[], parts: readonly [ResourceHandle<GeometryData>, Vec3, Quat, Vec3?][]): void => {
			const color = COLORS[axis]!, node = new SceneNode({ name: `${mode} ${'XYZ'[axis] ?? 'all'}` });
			const material = registerMaterial(scene, 'ather3d:gizmo', unlitMaterial({ baseColor: [...color, plane ? 0.55 : 1], depthTest: false, fog: false, doubleSided: plane, ...(plane ? { alphaMode: 'blend' as const } : {}) }));
			this._owned.push(material);
			// On no layer: raycasters and batches pass them by.
			for (const [geometry, position, quaternion, scale] of parts) node.add(new SceneNode({ position, quaternion, scale: scale ?? [1, 1, 1], layerMask: 0n, attachment: { kind: 'mesh', geometry, material, castShadow: false, receiveShadow: false } }));
			this._handles.push({ mode, axis, plane, node, material, color, points });
			this._root.add(node);
		};
		for (let k = 0; k < 3; k++) {
			const line = [0.25, 0.4, 0.55, 0.7, 0.85, 1].map((t) => along(k, t)), y = FROM_Y[k]!, z = FROM_Z[k]!;
			const corner = [0, 1, 2].map((j) => (j === k ? 0 : 0.34)) as Vec3;
			handle('move', k, false, line, [[shaft, along(k, 0.42), y, [1, 0.84, 1]], [tip, along(k, 0.92), y]]);
			handle('move', k, true, [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]].map((p) => corner.map((c, j) => (j === k ? 0 : c + 0.07 * p[+(j === (k + 1) % 3)]!)) as Vec3), [[sheet, corner, z]]);
			const circle = Array.from({ length: 72 }, (_, i): Vec3 => {
				const p = along((k + 1) % 3, Math.cos((i / 36) * Math.PI));
				p[(k + 2) % 3] = Math.sin((i / 36) * Math.PI);
				return p;
			});
			handle('turn', k, false, circle, [[ring, [0, 0, 0], z]]);
			handle('scale', k, false, line, [[shaft, along(k, 0.45), y, [1, 0.9, 1]], [cube, along(k, 0.95), [0, 0, 0, 1]]]);
		}
		handle('scale', 3, false, [[0, 0, 0]], [[cube, [0, 0, 0], [0, 0, 0, 1], [1.3, 1.3, 1.3]]]);
		scene.root.add(this._root);
		this._listen();
	}

	/** Whether a handle is being dragged. */
	get dragging(): boolean {
		return this._drag !== null;
	}

	/** Puts the handles where the target is. Call it before each render. */
	update(): void {
		const node = this._drag?.node ?? this.target;
		this._root.visible = node !== null;
		if (!node) return;
		for (let top of [node, this.camera]) {
			while (top.parent) top = top.parent;
			top.updateWorldMatrices();
		}
		const center = [...node.worldMatrix.subarray(12, 15)] as Vec3, m = this.camera.worldMatrix, view = viewExtent(this.camera, 1);
		const depth = view.ortho ? 1 : Math.max(1e-4, -dot(sub(center, [m[12]!, m[13]!, m[14]!]), normalizeVec3([0, 0, 0], [m[8]!, m[9]!, m[10]!])));
		const s = this.size * 2 * view.halfH * depth, q = this.local || this.mode === 'scale' ? rotationOf(node) : ([0, 0, 0, 1] as const);
		this._root.setPosition(center[0], center[1], center[2]).setScale(s, s, s).setQuaternion(q[0], q[1], q[2], q[3]);
		this._root.updateWorldMatrices();
		const look = normalizeVec3([0, 0, 0], view.ortho ? [m[8]!, m[9]!, m[10]!] : sub(center, [m[12]!, m[13]!, m[14]!]));
		for (const h of this._handles) {
			// An arrow that points at the viewer, or a sheet seen from its edge, can't be dragged, and is in the way.
			const facing = h.axis > 2 || h.mode === 'turn' ? 0.5 : Math.abs(dot(look, normalizeVec3([0, 0, 0], transformDirection([0, 0, 0], this._root.worldMatrix, along(h.axis)))));
			h.node.visible = h.mode === this.mode && (h.plane ? facing > 0.15 : facing < 0.985);
			const c = h === (this._drag?.handle ?? this._hover) ? LIT : h.color;
			for (let k = 0; k < 3; k++) h.material.value.baseColor[k] = c[k]!;
		}
	}

	/** Ends a drag and puts the object back where it was (for the Esc key, say). */
	cancel(): void {
		const d = this._drag;
		if (!d) return;
		this._drag = null;
		const { position: p, quaternion: q, scale: s } = d.before;
		d.node.setPosition(p[0], p[1], p[2]).setQuaternion(q[0], q[1], q[2], q[3]).setScale(s[0], s[1], s[2]);
		this._options.onChange?.(d.node);
		this._options.onEnd?.(d.node, d.before);
	}

	/** Where a point of the world is on the page. */
	private _project(p: Vec3): [x: number, y: number] {
		const box = this._element.getBoundingClientRect(), view = viewExtent(this.camera, box.width / box.height), inverse = createMat4();
		invertMat4(inverse, this.camera.worldMatrix);
		const [x, y, z] = transformPoint([0, 0, 0], inverse, p), d = view.ortho ? 1 : Math.max(1e-6, -z);
		return [box.left + (((x / d - view.x) / view.halfW + 1) / 2) * box.width, box.top + ((1 - (y / d - view.y) / view.halfH) / 2) * box.height];
	}

	/** The handle within reach of a point of the page. */
	private _at(e: PointerEvent): Handle | null {
		this.update();
		if (!this.target) return null;
		const m = this._root.worldMatrix, eye = this.camera.worldMatrix;
		// A finger needs more room than a mouse.
		let best = e.pointerType === 'touch' ? 24 : 11, found: Handle | null = null;
		for (const h of this._handles) {
			if (!h.node.visible) continue;
			for (const p of h.points) {
				// The near half of a ring is the one to take hold of.
				if (h.mode === 'turn' && dot(transformDirection([0, 0, 0], m, p), [eye[8]!, eye[9]!, eye[10]!]) < -1e-3 * Math.hypot(m[0]!, m[1]!, m[2]!)) continue;
				const [x, y] = this._project(transformPoint([0, 0, 0], m, p)), away = Math.hypot(x - e.clientX, y - e.clientY);
				if (away < best) (best = away), (found = h);
			}
		}
		return found;
	}

	/** The point a ray picks for a drag: on the axis, beside the pointer; or where it meets the plane across it. `null`: none it could mean. */
	private _grab({ origin: o, direction: d }: Ray, center: Vec3, axis: Vec3, plane: boolean): Vec3 | null {
		const w = sub(center, o);
		let n = axis;
		if (!plane) {
			// The plane the axis lies in that faces the viewer, so that the handle keeps up with a pointer that strays from it.
			const look = viewExtent(this.camera, 1).ortho ? d : normalizeVec3([0, 0, 0], w), f = dot(look, axis);
			if (Math.abs(f) > 0.995) return null;
			n = normalizeVec3([0, 0, 0], [look[0] - axis[0] * f, look[1] - axis[1] * f, look[2] - axis[2] * f]);
		}
		const facing = dot(d, n), t = dot(w, n) / facing;
		if (Math.abs(facing) < 0.02 || t <= 0) return null;
		const p: Vec3 = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
		if (plane) return p;
		const s = dot(sub(p, center), axis);
		return [center[0] + axis[0] * s, center[1] + axis[1] * s, center[2] + axis[2] * s];
	}

	private _start(e: PointerEvent, handle: Handle): void {
		const node = this.target!, m = this._root.worldMatrix, center = [...m.subarray(12, 15)] as Vec3;
		const axis = handle.axis < 3 ? normalizeVec3([0, 0, 0], transformDirection([0, 0, 0], m, along(handle.axis))) : ([0, 1, 0] as Vec3);
		const across = handle.plane || handle.mode === 'turn', grab = this._grab(pointerRay(this.camera, this._element, e.clientX, e.clientY), center, axis, across) ?? center;
		const before = { position: [...node.position] as Vec3, quaternion: [...node.quaternion] as Quat, scale: [...node.scale] as Vec3 };
		this._drag = { handle, id: e.pointerId, node, before, center, axis, parent: node.parent ? rotationOf(node.parent) : [0, 0, 0, 1], own: rotationOf(node), grab, x: e.clientX, y: e.clientY, angle: 0, reach: Math.hypot(m[0]!, m[1]!, m[2]!) };
		this._options.onStart?.(node);
	}

	private _pull(e: PointerEvent): void {
		const d = this._drag!, { handle, node, before, center, axis, grab } = d, { mode, axis: k } = handle;
		const ray = pointerRay(this.camera, this._element, e.clientX, e.clientY);
		if (mode === 'turn') {
			const spokes = [grab, this._grab(ray, center, axis, true)].map((p) => p && sub(p, center));
			let angle: number;
			if (Math.abs(dot(ray.direction, axis)) > 0.2 && spokes[0] && spokes[1]) {
				// Seen from the front: the angle the pointer went round by, counted on past half a turn.
				angle = Math.atan2(dot(cross(spokes[0], spokes[1]), axis), dot(spokes[0], spokes[1]));
				angle += Math.round((d.angle - angle) / (2 * Math.PI)) * 2 * Math.PI;
			} else {
				// Seen from the side: how far the pointer went along the ring's edge.
				const way = normalizeVec3([0, 0, 0], cross(axis, sub([this.camera.worldMatrix[12]!, this.camera.worldMatrix[13]!, this.camera.worldMatrix[14]!], center)));
				const a = this._project(center), b = this._project([center[0] + way[0] * d.reach, center[1] + way[1] * d.reach, center[2] + way[2] * d.reach]);
				const u = [b[0] - a[0], b[1] - a[1]] as const;
				angle = ((e.clientX - d.x) * u[0] + (e.clientY - d.y) * u[1]) / Math.max(1, u[0] ** 2 + u[1] ** 2);
			}
			d.angle = angle;
			// In the parent's space, where the node's rotation is: the axis turned back by the parent's own.
			const p = d.parent, back: Quat = [-p[0], -p[1], -p[2], p[3]];
			const q = multiply(multiply(back, multiply(quatFromAxisAngle([0, 0, 0, 1], axis, snapped(angle, this.turnStep)), p)), before.quaternion), len = Math.hypot(...q);
			node.setQuaternion(q[0] / len, q[1] / len, q[2] / len, q[3] / len);
		} else if (mode === 'move') {
			const to = this._grab(ray, center, axis, handle.plane);
			if (!to) return;
			let by = sub(to, grab);
			if (this.moveStep > 0) {
				// Along the handles' own axes.
				const m = this._root.worldMatrix, axes = [0, 1, 2].map((j) => normalizeVec3([0, 0, 0], [m[j * 4]!, m[j * 4 + 1]!, m[j * 4 + 2]!]));
				const steps = axes.map((a) => snapped(dot(by, a), this.moveStep));
				by = [0, 1, 2].map((j) => axes.reduce((n, a, i) => n + a[j]! * steps[i]!, 0)) as Vec3;
			}
			if (node.parent) {
				const inverse = createMat4();
				if (!invertMat4(inverse, node.parent.worldMatrix)) return;
				by = transformDirection([0, 0, 0], inverse, by);
			}
			const p = before.position;
			node.setPosition(p[0] + by[0], p[1] + by[1], p[2] + by[2]);
		} else {
			let factor: number;
			if (k === 3) factor = Math.exp((e.clientX - d.x - (e.clientY - d.y)) / 150);
			else {
				const to = this._grab(ray, center, axis, false), from = dot(sub(grab, center), axis);
				if (!to) return;
				factor = dot(sub(to, center), axis) / (Math.abs(from) > d.reach * 0.05 ? from : d.reach);
			}
			const s = before.scale.map((v, j) => {
				if (k !== 3 && j !== k) return v;
				// Never quite 0, which could not be scaled up again.
				const to = snapped(v * factor, this.scaleStep);
				return Math.abs(to) < 1e-4 ? 1e-4 * (Math.sign(v) || 1) : to;
			});
			node.setScale(s[0]!, s[1]!, s[2]!);
		}
		this._options.onChange?.(node);
	}

	private _listen(): void {
		const el = this._element;
		const down = (e: PointerEvent): void => {
			if (this._drag) return e.stopImmediatePropagation();
			const handle = e.button === 0 ? this._at(e) : null;
			if (!handle) return;
			e.stopImmediatePropagation();
			el.setPointerCapture?.(e.pointerId);
			this._start(e, handle);
		};
		const move = (e: PointerEvent): void => {
			if (!this._drag) return void (e.buttons || (this._hover = e.pointerType === 'touch' ? null : this._at(e)));
			e.stopImmediatePropagation();
			if (e.pointerId === this._drag.id) this._pull(e);
		};
		const up = (e: PointerEvent): void => {
			const d = this._drag;
			if (e.pointerId !== d?.id) return;
			this._drag = null;
			this._options.onEnd?.(d.node, d.before);
		};
		// The browser took the touch over: the drag was not meant.
		const lost = (e: PointerEvent): void => void (e.pointerId === this._drag?.id && this.cancel());
		const listeners = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: lost } as Record<string, (e: never) => void>;
		for (const [type, fn] of Object.entries(listeners)) el.addEventListener(type, fn as EventListener, true);
		const touchAction = el.style.touchAction;
		el.style.touchAction = 'none';
		this._off = () => {
			for (const [type, fn] of Object.entries(listeners)) el.removeEventListener(type, fn as EventListener, true);
			el.style.touchAction = touchAction;
		};
	}

	dispose(): void {
		this._off?.();
		this._off = null;
		this._drag = this._hover = this.target = null;
		this._root.dispose();
		for (const h of this._owned.splice(0)) h.release();
	}

	[DISPOSE_SYMBOL](): void {
		this.dispose();
	}
}

/** A node's rotation in the world. */
function rotationOf(node: SceneNode): Quat {
	const q: Quat = [0, 0, 0, 1];
	decomposeTRS(node.worldMatrix, [0, 0, 0], q, [1, 1, 1]);
	return q;
}
