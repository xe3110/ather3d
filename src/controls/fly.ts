import type { SceneNode } from '../core/index.ts';
import type { Vec3 } from '../math/index.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

export interface FlyControllerOptions {
	/** Units a second (default 3). Shift triples it. */
	readonly speed?: number;
	/** Radians a pixel (default 0.0025). */
	readonly lookSpeed?: number;
	/** Walk: stay at the same height, whichever way the camera looks (default `false`: fly where it looks). */
	readonly ground?: boolean;
	/** A click hides the pointer and looks round without dragging, as first-person games do; Esc frees it (default `false`). */
	readonly lock?: boolean;
	/** How quickly it reaches its speed and stops: the share gained each second is `1 − e^−damping` (default 10; 0 starts and stops at once). */
	readonly damping?: number;
	/** Where to listen for keys (default `window`). */
	readonly keys?: EventTarget | null;
}

/** Direction of each key along right, up and backward, by where it is on the keyboard, so any layout works. */
const KEYS: Readonly<Record<string, readonly [axis: number, way: number]>> = {
	KeyD: [0, 1], ArrowRight: [0, 1], KeyA: [0, -1], ArrowLeft: [0, -1],
	KeyE: [1, 1], KeyQ: [1, -1],
	KeyS: [2, 1], ArrowDown: [2, 1], KeyW: [2, -1], ArrowUp: [2, -1],
};

/**
 * Moves a camera freely: W A S D or the arrow keys to move, E and Q to rise and sink, drag (or `lock` the pointer) to
 * look. Covers Three.js's fly, first-person and pointer-lock controls. Call `update(seconds)` every frame. Motion is the
 * same at any frame rate. The camera's parent, if it has one, should not be rotated.
 */
export class FlyController implements Disposable {
	readonly camera: SceneNode;
	speed: number;
	lookSpeed: number;
	/** The way it looks, in radians: `yaw` round Y (0 looks along −Z), `pitch` up from level. */
	yaw: number;
	pitch: number;
	/** A push of your own (an on-screen stick, a gamepad), −1 to 1 along right, up and backward, added to the keys'. */
	readonly push: Vec3 = [0, 0, 0];
	private readonly _ground: boolean;
	private readonly _damping: number;
	private readonly _velocity: Vec3 = [0, 0, 0];
	private readonly _held = new Set<string>();
	private _off: (() => void) | null = null;

	constructor(camera: SceneNode, element: HTMLElement | null, options: FlyControllerOptions = {}) {
		this.camera = camera;
		this.speed = options.speed ?? 3;
		this.lookSpeed = options.lookSpeed ?? 0.0025;
		this._ground = options.ground ?? false;
		// 0: no easing, at its full speed at once.
		this._damping = (options.damping ?? 10) || 1e9;
		// Starts looking the way the camera does: its −Z axis.
		const [x, y, z, w] = camera.quaternion;
		this.yaw = Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y));
		this.pitch = Math.asin(Math.max(-1, Math.min(1, 2 * (w * x - y * z))));
		if (element) this._listen(element, options.lock ?? false, options.keys === undefined ? window : options.keys);
	}

	/** Turns by `dx` and `dy` pixels of pointer travel. */
	look(dx: number, dy: number): void {
		this.yaw -= dx * this.lookSpeed;
		this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch - dy * this.lookSpeed));
	}

	/** Moves the camera on by `dt` seconds. */
	update(dt: number): void {
		const want: Vec3 = [...this.push];
		let fast = 1;
		for (const code of this._held) {
			const key = KEYS[code];
			if (key) want[key[0]]! += key[1];
			else fast = 3;
		}
		const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
		const sp = this._ground ? 0 : Math.sin(this.pitch), cp = this._ground ? 1 : Math.cos(this.pitch);
		const [right, up, back] = want;
		// Two directions at once are no faster than one.
		const k = (this.speed * fast) / Math.max(1, Math.hypot(right, up, back));
		const goal = [right * cy + back * cp * sy, (this._ground ? 0 : up) - back * sp, -right * sy + back * cp * cy];
		const fade = Math.exp(-this._damping * dt), eased = (1 - fade) / this._damping;
		const at = this.camera.position, v = this._velocity, to: Vec3 = [...at];
		for (let i = 0; i < 3; i++) {
			// The speed closes on the goal exponentially; this is how far that carries it, exactly.
			const g = goal[i]! * k, gap = v[i]! - g;
			to[i]! += g * dt + gap * eased;
			v[i] = g + gap * fade;
		}
		this.camera.setPosition(to[0], to[1], to[2]);
		const a = Math.sin(this.yaw / 2), b = Math.cos(this.yaw / 2), c = Math.sin(this.pitch / 2), d = Math.cos(this.pitch / 2);
		this.camera.setQuaternion(b * c, a * d, -a * c, b * d);
	}

	private _listen(element: HTMLElement, lock: boolean, keys: EventTarget | null): void {
		const doc = element.ownerDocument;
		let id = -1, x = 0, y = 0;
		const on: Array<[EventTarget | null, string, (e: never) => void]> = [
			[element, 'pointerdown', (e: PointerEvent) => {
				// Touches can't lock the pointer: they drag.
				if (lock && e.pointerType === 'mouse') return void element.requestPointerLock();
				if (id !== -1) return;
				[id, x, y] = [e.pointerId, e.clientX, e.clientY];
				element.setPointerCapture?.(id);
			}],
			[element, 'pointermove', (e: PointerEvent) => {
				if (lock && doc.pointerLockElement === element) return this.look(e.movementX, e.movementY);
				if (e.pointerId !== id) return;
				this.look(e.clientX - x, e.clientY - y);
				[x, y] = [e.clientX, e.clientY];
			}],
			...['pointerup', 'pointercancel'].map((type): [EventTarget, string, (e: PointerEvent) => void] => [element, type, (e) => void (e.pointerId === id && (id = -1))]),
			[keys, 'keydown', (e: KeyboardEvent) => {
				const el = e.target as Partial<HTMLElement> | null;
				// Typing in a field, and shortcuts such as Ctrl+S, are not moves.
				if (e.ctrlKey || e.metaKey || e.altKey || el?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName ?? '')) return;
				if (KEYS[e.code]) e.preventDefault();
				else if (!e.code.startsWith('Shift')) return;
				this._held.add(e.code);
			}],
			[keys, 'keyup', (e: KeyboardEvent) => void this._held.delete(e.code)],
			// A key let go while another window has the focus is never reported.
			[doc.defaultView, 'blur', () => this._held.clear()],
		];
		for (const [target, type, fn] of on) target?.addEventListener(type, fn as EventListener);
		const touchAction = element.style.touchAction;
		element.style.touchAction = 'none';
		this._off = () => {
			for (const [target, type, fn] of on) target?.removeEventListener(type, fn as EventListener);
			element.style.touchAction = touchAction;
			if (doc.pointerLockElement === element) doc.exitPointerLock();
			this._held.clear();
		};
	}

	dispose(): void {
		this._off?.();
		this._off = null;
	}

	[DISPOSE_SYMBOL](): void {
		this.dispose();
	}
}
