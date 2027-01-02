// Panels in the scene: a canvas on a rectangle, and what is on it. What a control looks like and does comes with it
// (./controls.ts, ./text-box.ts), so an app carries only those it makes.
import { pointerRay } from '../controls/pointer-ray.ts';
import { SceneNode, unlitMaterial, type BaseMaterialInput, type SceneGraph } from '../core/index.ts';
import { createMat4, invertMat4, transformDirection, transformPoint, type Ray, type Vec3 } from '../math/index.ts';
import { registerMaterial, uploadedTexture, uploadGeometry, uploadTexture, type Renderer } from '../renderer/index.ts';
import { createPlaneGeometry } from '../shapes/index.ts';

export type PanelContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface PanelRect {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

/** What every control takes. Lengths are in the panel's pixels. */
export interface ControlStyle {
	id?: string;
	/** Where it is, for one that isn't stacked with the others. */
	x?: number;
	y?: number;
	/** Default: what it has room for. */
	width?: number;
	height?: number;
	visible?: boolean;
	disabled?: boolean;
	/** Colors and fonts as in CSS. */
	background?: string;
	border?: string;
	color?: string;
	font?: string;
	radius?: number;
	align?: 'left' | 'center' | 'right';
}

/** A control: one of `box()`, `label()`, `button()` and `textBox()`, or your own. */
export interface PanelControl extends ControlStyle {
	readonly kind: string;
	/** Draws it at `r`. */
	draw(c: PanelContext, r: PanelRect, hovered: boolean, pressed: boolean, focused: boolean): void;
	/** What the pointer looks like over it (CSS `cursor`). Only controls that have one can be pressed. */
	readonly cursor?: string;
	/** Pressed and let go. */
	click?(): void;
	/** For those that take typing: pressed `x` pixels from its left, and a key or words for it. `key` says whether it did anything. */
	place?(c: PanelContext | null, x: number): void;
	key?(key: string): boolean;
	type?(text: string): boolean;
	/** In a page: starts typing with the device's own keyboard (near `x`, `y` of the page), until the returned function is called. */
	open?(x: number, y: number, changed: () => void, done: () => void): () => void;
}

export interface PanelHit {
	/** The place on the panel in its pixels, from its top left. */
	readonly px: number;
	readonly py: number;
	/** From where the ray starts, in the world. */
	readonly distance: number;
	readonly point: Vec3;
	/** What is there, or `null`: the panel itself. */
	readonly control: PanelControl | null;
}

export interface PanelOptions {
	/** Its size in the world (default 2 wide, and as high as its pixels ask). */
	readonly width?: number;
	readonly height?: number;
	/** Its pixels (default 512 across, and 320 or as `height` asks down). */
	readonly pixelWidth?: number;
	readonly pixelHeight?: number;
	/** Which way controls are stacked (default `'column'`), the margin around them (16) and the space between (10). */
	readonly direction?: 'column' | 'row';
	readonly padding?: number;
	readonly gap?: number;
	readonly background?: string;
	readonly border?: string;
	readonly borderWidth?: number;
	readonly radius?: number;
	readonly font?: string;
	readonly controls?: readonly PanelControl[];
	/** More for its material: `depthTest: false` to show it through walls, say. */
	readonly material?: BaseMaterialInput;
	/** A canvas to draw on where there is no `OffscreenCanvas` (Node, old browsers). Without any, panels work but show nothing. */
	readonly canvas?: OffscreenCanvas | HTMLCanvasElement;
	readonly name?: string;
}

export interface ScenePanel extends Disposable {
	readonly node: SceneNode;
	readonly width: number;
	readonly height: number;
	readonly pixelWidth: number;
	readonly pixelHeight: number;
	/** Add, remove and change them freely, then call `redraw()`. */
	readonly controls: PanelControl[];
	readonly hovered: PanelControl | null;
	readonly pressed: PanelControl | null;
	readonly focused: PanelControl | null;
	layout(): ReadonlyMap<PanelControl, PanelRect>;
	/** Where a ray meets it: a mouse's (`pointerRay()`), or a headset controller's. */
	hit(ray: Ray): PanelHit | null;
	pointerMove(ray: Ray): PanelHit | null;
	pointerDown(ray: Ray): PanelHit | null;
	pointerUp(ray: Ray): PanelHit | null;
	/** The pointer is gone: nothing is hovered or pressed. */
	pointerLeave(): void;
	/** A key (`'a'`, `'Backspace'`, `'Enter'`…) or words for the focused text box, from a keyboard of your own. */
	key(key: string): boolean;
	type(text: string): boolean;
	focus(target: PanelControl | string | null): void;
	/** Changes a control (or the one with that `id`) and redraws. */
	set<T extends PanelControl>(target: T | string, patch: Partial<T>): T | null;
	/**
	 * Takes the mouse, touches and typing of the page's `element`, seen by `camera`. What it takes, controls on that
	 * element (orbit) don't get. Returns a function that ends it.
	 */
	attach(element: HTMLElement, camera: SceneNode): () => void;
	redraw(): void;
	dispose(): void;
}

/** @internal A rounded rectangle, filled, and edged if there is a `border`. */
export function plate(c: PanelContext, r: PanelRect, radius: number, fill: string, border?: string, line = 1.5): void {
	const { x, y, width: w, height: h } = r, k = Math.max(0, Math.min(radius, w / 2, h / 2));
	c.beginPath();
	c.moveTo(x + k, y);
	c.arcTo(x + w, y, x + w, y + h, k), c.arcTo(x + w, y + h, x, y + h, k), c.arcTo(x, y + h, x, y, k), c.arcTo(x, y, x + w, y, k);
	c.closePath();
	(c.fillStyle = fill), c.fill();
	if (border) (c.lineWidth = line), (c.strokeStyle = border), c.stroke();
}

/** @internal One line of text in `r`, narrowed if it doesn't fit. */
export function words(c: PanelContext, r: PanelRect, text: string, align: 'left' | 'center' | 'right', color: string, y = r.y + r.height / 2): void {
	(c.fillStyle = color), (c.textAlign = align);
	c.fillText(text, align === 'left' ? r.x + 12 : align === 'right' ? r.x + r.width - 12 : r.x + r.width / 2, y, Math.max(1, r.width - 24));
}

/** A panel in the scene, facing its node's +Z. Turn it, move it, or give it to another node to carry. */
export function createPanel(scene: SceneGraph, renderer: Renderer, options: PanelOptions = {}): ScenePanel {
	const { width = 2, direction, padding = 16, gap = 10, borderWidth = 2, name = 'Panel' } = options, row = direction === 'row';
	const pw = Math.max(16, Math.round(options.pixelWidth ?? 512)), ph = Math.max(16, Math.round(options.pixelHeight ?? (options.height ? (pw * options.height) / width : 320))), height = options.height ?? (width * ph) / pw;
	const controls = [...(options.controls ?? [])];
	const canvas = options.canvas ?? (typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(pw, ph) : null);
	if (canvas) (canvas.width = pw), (canvas.height = ph);
	const c = (canvas?.getContext('2d', { willReadFrequently: true }) ?? null) as PanelContext | null;
	let hovered: PanelControl | null = null, pressed: PanelControl | null = null, focused: PanelControl | null = null, close: (() => void) | undefined, gone = false;

	const layout = (): Map<PanelControl, PanelRect> => {
		const map = new Map<PanelControl, PanelRect>(), shown = controls.filter((o) => o.visible !== false), free = (o: PanelControl): boolean => o.x !== undefined || o.y !== undefined;
		const w = Math.max(1, pw - padding * 2), h = Math.max(1, ph - padding * 2), stacked = shown.filter((o) => !free(o)), side = row ? 'width' : 'height';
		// Those without a size of their own share what the others leave.
		const open = stacked.filter((o) => o[side] === undefined).length, left = (row ? w : h) - gap * (stacked.length - 1) - stacked.reduce((s, o) => s + (o[side] ?? 0), 0), each = Math.max(24, left / (open || 1));
		let at = padding;
		for (const o of shown) {
			const size = { width: o.width ?? (row && !free(o) ? each : w), height: o.height ?? (row || free(o) ? h : each) };
			if (free(o)) map.set(o, { x: o.x ?? padding, y: o.y ?? padding, ...size });
			else map.set(o, { x: row ? at : padding, y: row ? padding : at, ...size }), (at += size[side] + gap);
		}
		return map;
	};
	const paint = (): Uint8Array => {
		if (!c) return new Uint8Array(pw * ph * 4);
		c.clearRect(0, 0, pw, ph);
		const b = borderWidth;
		if (options.background !== 'transparent') plate(c, { x: b / 2, y: b / 2, width: pw - b, height: ph - b }, options.radius ?? 16, options.background ?? 'rgba(18, 22, 32, 0.92)', b ? options.border ?? 'rgba(148, 163, 184, 0.35)' : undefined, b);
		for (const [o, r] of layout()) {
			c.save();
			if (o.disabled) c.globalAlpha = 0.45;
			c.font = o.font ?? options.font ?? '600 22px system-ui, sans-serif';
			c.textBaseline = 'middle';
			o.draw(c, r, o === hovered && !o.disabled, o === pressed, o === focused);
			c.restore();
		}
		return new Uint8Array(c.getImageData(0, 0, pw, ph).data.buffer);
	};
	const geometry = uploadGeometry(scene, renderer, name, createPlaneGeometry(width, height));
	const texture = uploadTexture(scene, renderer, name, { width: pw, height: ph, format: 'rgba8unorm-srgb', data: paint(), generateMipmaps: true, wrapS: 'clamp-to-edge', wrapT: 'clamp-to-edge' });
	const material = registerMaterial(scene, name, unlitMaterial({ alphaMode: 'blend', doubleSided: true, fog: false, ...options.material, baseColorTexture: texture }));
	const node = new SceneNode({ name, attachment: { kind: 'mesh', geometry, material, castShadow: false, receiveShadow: false } });
	// The node holds on to them from here.
	for (const handle of [geometry, texture, material]) handle.release();
	scene.add(node);

	const redraw = (): void => {
		const ref = gone ? undefined : uploadedTexture(texture.value);
		if (ref) renderer.backend.writeTexture(ref, paint(), pw, ph);
	};
	const inverse = createMat4();
	const hit = (ray: Ray): PanelHit | null => {
		if (gone || !node.visible || !invertMat4(inverse, node.worldMatrix)) return null;
		const from = transformPoint([0, 0, 0], inverse, ray.origin), way = transformDirection([0, 0, 0], inverse, ray.direction), t = -from[2] / way[2], x = from[0] + way[0] * t, y = from[1] + way[1] * t;
		if (!(t >= 0 && t < Infinity) || Math.abs(x) > width / 2 || Math.abs(y) > height / 2) return null;
		const px = (x / width + 0.5) * pw, py = (0.5 - y / height) * ph, point = transformPoint([0, 0, 0], node.worldMatrix, [x, y, 0]);
		let control: PanelControl | null = null;
		for (const [o, r] of layout()) if (px >= r.x && px <= r.x + r.width && py >= r.y && py <= r.y + r.height) control = o;
		return { px, py, point, distance: Math.hypot(...point.map((v, k) => v - ray.origin[k]!)), control };
	};
	const find = (target: PanelControl | string | null): PanelControl | null => controls.find((o) => o === target || (o.id !== undefined && o.id === target)) ?? null;
	/** What is hovered, pressed and focused from now on. */
	const turn = (over: PanelControl | null, down: PanelControl | null, typing = focused): void => {
		if (over === hovered && down === pressed && typing === focused) return;
		if (typing !== focused) close?.(), (close = undefined);
		(hovered = over), (pressed = down), (focused = typing);
		redraw();
	};
	const focus = (target: PanelControl | string | null): void => {
		const o = find(target);
		turn(hovered, pressed, o?.key && !o.disabled ? o : null);
	};
	/** After typing: whether it did anything. */
	const typed = (did: boolean | undefined): boolean => (did && redraw(), !!did);
	const ends = new Set<() => void>();
	const panel: ScenePanel = {
		node,
		width,
		height,
		pixelWidth: pw,
		pixelHeight: ph,
		controls,
		get hovered() {
			return hovered;
		},
		get pressed() {
			return pressed;
		},
		get focused() {
			return focused;
		},
		layout,
		hit,
		pointerMove(ray) {
			const h = hit(ray);
			turn(h?.control ?? null, pressed);
			return h;
		},
		pointerDown(ray) {
			const h = hit(ray), o = h?.control ?? null, on = o?.cursor && !o.disabled ? o : null;
			turn(o, on, on?.key ? on : null);
			if (on?.place) on.place(c, h!.px - layout().get(on)!.x), redraw();
			return h;
		},
		pointerUp(ray) {
			const h = hit(ray), o = h?.control ?? null, was = pressed;
			turn(o, null);
			if (was && was === o && !was.disabled) was.click?.();
			return h;
		},
		pointerLeave: () => turn(null, null),
		key: (key) => (key === 'Escape' && focused ? (focus(null), true) : typed(focused?.key?.(key))),
		type: (text) => typed(focused?.type?.(text)),
		focus,
		set(target, patch) {
			const o = find(target);
			if (o) Object.assign(o, patch), redraw();
			return o as never;
		},
		attach(element, camera) {
			const rayOf = (e: PointerEvent): Ray => pointerRay(camera, element, e.clientX, e.clientY);
			/** A press that began here is this panel's until it ends. */
			let mine = false;
			const take = (e: Event): void => e.stopImmediatePropagation();
			const on: Record<string, (e: PointerEvent) => void> = {
				pointermove(e) {
					// Something else is being dragged.
					if (e.buttons && !mine) return;
					const o = panel.pointerMove(rayOf(e))?.control, had = element.style.cursor;
					if (o?.cursor && !o.disabled) element.style.cursor = o.cursor;
					else if (had === 'pointer' || had === 'text') element.style.cursor = '';
					if (mine) take(e);
				},
				pointerdown(e) {
					if (e.button) return;
					mine = !!panel.pointerDown(rayOf(e));
					if (mine) take(e);
				},
				pointerup(e) {
					if (!mine) return;
					mine = false;
					take(e), panel.pointerUp(rayOf(e));
					// Phones show their keyboard only for a finished tap.
					if (!close) close = focused?.open?.(e.clientX, e.clientY, redraw, () => focus(null));
				},
				pointerleave: () => ((mine = false), panel.pointerLeave()),
				pointercancel: () => ((mine = false), panel.pointerLeave()),
				// The page would take the keyboard from a text box that is clicked again, or was just tapped.
				mousedown: (e) => void ((mine || close) && e.preventDefault()),
			};
			for (const k in on) element.addEventListener(k, on[k] as EventListener, true);
			const end = (): void => {
				for (const k in on) element.removeEventListener(k, on[k] as EventListener, true);
				ends.delete(end);
				focus(null);
			};
			ends.add(end);
			return end;
		},
		redraw,
		dispose() {
			if (gone) return;
			gone = true;
			for (const end of ends) end();
			close?.();
			node.dispose();
		},
		[typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose)]: () => panel.dispose(),
	};
	return panel;
}

/** @internal A panel that is one control, with what both take given to the panel. */
export const alone = (scene: SceneGraph, renderer: Renderer, control: PanelControl, options: PanelOptions): ScenePanel => createPanel(scene, renderer, { height: 0.45, padding: 0, ...options, background: 'transparent', controls: [control] });
