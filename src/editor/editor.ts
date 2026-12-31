// A visual editor over a running scene: its tree, the selected thing's values, handles to move it by, and undo. It is
// plain DOM in a shadow root, so the page's styles and its own leave each other alone.
import type { AnimationClip } from '../animation/index.ts';
import { SceneNode, pbrMaterial, type GeometryData, type MaterialData, type MeshAttachment, type NodeAttachment, type SceneGraph } from '../core/index.ts';
import { OrbitController, TransformGizmo, panZoom, pointerRay, type GizmoMode } from '../controls/index.ts';
import { createMat4, decomposeTRS, invertMat4, multiplyMat4, transformAABB, type AABB, type Mat4, type Quat, type Vec3 } from '../math/index.ts';
import { createBoxGeometry, createSphereGeometry, registerMaterial, uploadGeometry, type Renderer } from '../renderer/index.ts';
import { createCapsuleGeometry, createConeGeometry, createCylinderGeometry, createPlaneGeometry, createTorusGeometry } from '../shapes/index.ts';
import { Raycaster, type RaycastHit } from '../spatial/index.ts';
import { createHistory, type History } from './history.ts';
import { LOGO, STYLE } from './style.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

export interface EditorOptions {
	/** Where its panels go: an element with a position, over the canvas (default: the canvas's parent). */
	readonly container?: HTMLElement;
	/** `false`: the app moves the camera itself. By default the editor does: drag to orbit, right-drag to pan, wheel to zoom. */
	readonly orbit?: boolean;
	/** Opens a dropped or picked file, and returns what it added to the scene. By default `.glb` files open; use it for other formats (`loadModel()`). */
	readonly open?: (file: File) => Promise<SceneNode | null>;
	/** What "Save" does with the scene as a `.glb` (default: downloads it). */
	readonly save?: (glb: Uint8Array) => void;
	/** After each change, undo and redo. */
	readonly onChange?: () => void;
	readonly onSelect?: (node: SceneNode | null) => void;
	/** More of an editor: `playTool()`, `textureTool()`, `solidTool()`, `keyTool()`, or your own. Those left out aren't in the bundle. */
	readonly tools?: readonly EditorTool[];
}

/** What a tool works with. */
export interface EditorKit {
	readonly scene: SceneGraph;
	readonly renderer: Renderer;
	readonly camera: SceneNode;
	/** `playing`: things move by themselves just now, which is no change to the scene. */
	readonly state: { playing: boolean };
	readonly editor: Editor;
	/** `run()` does a thing that can be undone; `group()` makes one step of many. */
	readonly history: History;
	/** All that is selected: the one with the handles first. */
	readonly picked: () => SceneNode[];
	/** Shows a line at the bottom for a moment. */
	readonly tell: (text: string) => void;
	/** Shows the selected node's values anew. */
	readonly inspect: () => void;
	/** Brings the tree and the values that are shown up to date. */
	readonly refresh: () => void;
	/** Marks a node in the tree with a color, such as who has it (`null`: no longer). */
	readonly mark: (node: SceneNode, color: string | null, title?: string) => void;
	/** Lets go of a handle when the editor closes. */
	readonly own: (handle: { release(): void }) => void;
	/** Makes an element: `on…` props are listeners. */
	readonly h: typeof h;
	/** Makes rows for `rows()`: each change is a step to undo. */
	readonly numbers: (label: string, get: () => readonly number[], set: (v: number[]) => void, step?: number, min?: number, max?: number) => HTMLElement;
	readonly check: (label: string, get: () => boolean, set: (v: boolean) => void) => HTMLElement;
	readonly color: (label: string, get: () => readonly number[], set: (v: Vec3) => void) => HTMLElement;
}
/** Adds to the editor: called once, when it opens. */
export type EditorTool = (kit: EditorKit) => {
	/** For the bar. */
	readonly buttons?: readonly HTMLElement[];
	/** For the selected node, under its own values. */
	rows?(node: SceneNode): readonly HTMLElement[];
	/** A strip along the bottom of the view. */
	readonly strip?: HTMLElement;
	/** Before each render. */
	update?(): void;
	/** When what is selected changes. */
	select?(): void;
	/** Clips to save with the scene. */
	animations?(): readonly AnimationClip[];
	dispose?(): void;
};
export interface Editor extends Disposable {
	/** Call it before each render. */
	update(): void;
	selected: SceneNode | null;
	/** Adds a node (under `parent`, by default the root), as one step to undo. */
	add(node: SceneNode, parent?: SceneNode): void;
	remove(node: SceneNode): void;
	undo(): void;
	redo(): void;
	/** Turns the camera to the selected node, or all of the scene. */
	frame(): void;
	/** The scene as a `.glb` file. The code for it loads when it is first called. */
	toGLB(): Promise<Uint8Array>;
	dispose(): void;
}

const DEG = 180 / Math.PI;
/** X, Y and Z turns in degrees, as Three.js's `Euler` in its `XYZ` order. */
const toEuler = ([x, y, z, w]: Readonly<Quat>): Vec3 => {
	const m13 = 2 * (x * z + w * y), flat = Math.abs(m13) > 0.9999999;
	return [
		flat ? Math.atan2(2 * (y * z + w * x), 1 - 2 * (x * x + z * z)) : Math.atan2(-2 * (y * z - w * x), 1 - 2 * (x * x + y * y)),
		Math.asin(Math.min(1, Math.max(-1, m13))),
		flat ? 0 : Math.atan2(-2 * (x * y - w * z), 1 - 2 * (y * y + z * z)),
	].map((v) => v * DEG) as Vec3;
};
const fromEuler = (e: readonly number[]): Quat => {
	const [a, b, c] = e.map((v) => Math.cos(v / DEG / 2)) as Vec3, [s, t, u] = e.map((v) => Math.sin(v / DEG / 2)) as Vec3;
	return [s * b * c + a * t * u, a * t * c - s * b * u, a * b * u + s * t * c, a * b * c - s * t * u];
};
// Colors are linear in the scene, and sRGB in the picker.
const hex = (c: readonly number[]): string => '#' + [0, 1, 2].map((k) => Math.round(255 * Math.min(1, c[k]! <= 0.0031308 ? 12.92 * Math.max(0, c[k]!) : 1.055 * c[k]! ** (1 / 2.4) - 0.055)).toString(16).padStart(2, '0')).join('');
const unhex = (h: string): Vec3 => [1, 3, 5].map((i) => ((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))(parseInt(h.slice(i, i + 2), 16) / 255)) as Vec3;
const short = (v: number): string => String(+v.toFixed(4));

/** An element: `on…` props are listeners, `aria-…` and the like attributes, the others fields. */
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
	const e = document.createElement(tag);
	for (const [k, v] of Object.entries(props)) if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
	else if (k.includes('-') || k === 'role' || k === 'for') e.setAttribute(k, String(v));
	else (e as unknown as Record<string, unknown>)[k] = v;
	e.append(...children);
	return e;
}

const SHAPES: Readonly<Record<string, () => GeometryData>> = {
	Box: () => createBoxGeometry(1), Sphere: () => createSphereGeometry(0.5, 32, 20), Cylinder: () => createCylinderGeometry(0.5, 0.5, 1), Cone: () => createConeGeometry(0.5, 1),
	Capsule: () => createCapsuleGeometry(0.35, 0.6), Torus: () => createTorusGeometry(0.5, 0.18), Plane: () => createPlaneGeometry(4, 4),
};
const WHITE: Vec3 = [1, 1, 1];
const LIGHTS: Readonly<Record<string, () => NodeAttachment>> = {
	'Sun light': () => ({ kind: 'directional-light', color: WHITE, intensity: 2, castShadow: true }),
	'Point light': () => ({ kind: 'point-light', color: WHITE, intensity: 10 }),
	'Spot light': () => ({ kind: 'spot-light', color: WHITE, intensity: 30, castShadow: true, angle: 0.5, penumbra: 0.3 }),
	'Ambient light': () => ({ kind: 'ambient-light', color: WHITE, intensity: 0.3 }),
};
const MARKS: Readonly<Record<string, string>> = { mesh: '◆', camera: '◉' };
const own = (n: SceneNode): boolean => n.name.startsWith('ather3d:');

/** Opens the editor over `canvas`, for a scene the app goes on rendering through `camera`. */
export function createEditor(scene: SceneGraph, renderer: Renderer, camera: SceneNode, canvas: HTMLCanvasElement, options: EditorOptions = {}): Editor {
	const host = h('div'), root = host.attachShadow({ mode: 'open' }), tree = h('div', { className: 'side tree', role: 'tree', 'aria-label': 'Scene' }), props = h('div', { className: 'side props' }), drop = h('div', { className: 'drop' }), say = h('div', { className: 'say', role: 'status' });
	const tools: ReturnType<EditorTool>[] = [];
	let selected: SceneNode | null = null, fields: (() => void)[] = [], stale = true, timer = 0;
	const state = { playing: false }, marks = new Map<SceneNode, readonly [color: string, title: string]>(), others = new Set<SceneNode>(), shut = new Set<SceneNode>(), removed = new Set<SceneNode>(), owned: { release(): void }[] = [];
	const tell = (text: string): void => {
		say.textContent = text;
		clearTimeout(timer);
		timer = window.setTimeout(() => (say.textContent = ''), 5000);
	};
	const history = createHistory(() => {
		stale = true;
		for (const f of fields) f();
		undo.disabled = !history.done.length;
		redo.disabled = !history.undone.length;
		undo.title = `Undo ${history.done.at(-1)?.label ?? ''} (Ctrl+Z)`;
		redo.title = `Redo ${history.undone.at(-1)?.label ?? ''} (Ctrl+Shift+Z)`;
		options.onChange?.();
	});

	const place = (n: SceneNode, p: readonly number[], q: readonly number[], s: readonly number[]): void => void n.setPosition(p[0]!, p[1]!, p[2]!).setQuaternion(q[0]!, q[1]!, q[2]!, q[3]!).setScale(s[0]!, s[1]!, s[2]!);
	const placed = (n: SceneNode): [number[], number[], number[]] => [[...n.position], [...n.quaternion], [...n.scale]];
	/** Where the others stood when a drag began, seen from the one that is dragged. */
	let along: [SceneNode, was: [number[], number[], number[]], Mat4][] | null = null;
	const gizmo = new TransformGizmo(scene, renderer, camera, canvas, {
		onStart: (n) => {
			scene.update();
			const inv = createMat4();
			invertMat4(inv, n.worldMatrix);
			along = picks().slice(1).filter((o) => o !== scene.root && !within(camera, o)).map((o) => [o, placed(o), multiplyMat4(createMat4(), inv, o.worldMatrix)]);
		},
		onChange: (n) => {
			if (along?.length) {
				scene.update();
				for (const [o, , rel] of along) {
					const inv = createMat4(), p: Vec3 = [0, 0, 0], q: Quat = [0, 0, 0, 1], s: Vec3 = [1, 1, 1];
					invertMat4(inv, o.parent!.worldMatrix);
					decomposeTRS(multiplyMat4(createMat4(), inv, multiplyMat4(createMat4(), n.worldMatrix, rel)), p, q, s);
					place(o, p, q, s);
				}
			}
			fields.forEach((f) => f());
		},
		onEnd: (n, was) => {
			const all: [SceneNode, readonly (readonly number[])[], [number[], number[], number[]]][] = [[n, [[...was.position], [...was.quaternion], [...was.scale]], placed(n)], ...(along ?? []).map(([o, w]): [SceneNode, readonly number[][], [number[], number[], number[]]] => [o, w, placed(o)])];
			along = null;
			if (all.some(([, a, b]) => String(a) !== String(b))) history.run({ label: gizmo.mode, redo: () => all.forEach(([o, , b]) => place(o, ...b)), undo: () => all.forEach(([o, a]) => place(o, a[0]!, a[1]!, a[2]!)) }, true);
		},
	});
	const orbit = options.orbit === false ? null : (() => {
		const m = (camera.updateWorldMatrices(), camera.worldMatrix), d = 8, at: Vec3 = [m[12]! - m[8]! * d, m[13]! - m[9]! * d, m[14]! - m[10]! * d];
		return new OrbitController(camera, canvas, { target: at, radius: d, theta: Math.atan2(m[8]!, m[10]!), phi: Math.acos(Math.min(1, Math.max(-1, m[9]!))), minRadius: 0.05, maxRadius: 1e5, damping: 0.3 });
	})();
	const pan = orbit && panZoom(orbit, canvas);

	/** Puts `n` under `parent` at `index` (at the end by default), or takes it out. */
	const put = (n: SceneNode, parent: SceneNode | null, index = Infinity): void => {
		n.parent?.remove(n);
		if (parent) {
			parent.add(n);
			parent.children.splice(index, 0, ...parent.children.splice(-1));
			removed.delete(n);
		} else removed.add(n);
		if (!parent && within(selected, n)) select(null);
	};
	/** What is selected, without what is under another of them. */
	const picks = (): SceneNode[] => {
		const all = [...(selected ? [selected] : []), ...others];
		return all.filter((n) => !all.some((o) => o !== n && within(n, o)));
	};
	const within = (n: SceneNode | null, top: SceneNode): boolean => {
		for (; n; n = n.parent) if (n === top) return true;
		return false;
	};
	const move = (label: string, n: SceneNode, parent: SceneNode | null, index?: number): void => {
		const from = n.parent, at = from ? from.children.indexOf(n) : 0;
		history.run({ label, redo: () => put(n, parent, index), undo: () => put(n, from, at) });
	};
	const add = (n: SceneNode, parent: SceneNode = scene.root): void => {
		// One the app or a loader has added already is only remembered.
		if (n.parent) history.run({ label: `add ${n.name}`, redo: () => put(n, parent), undo: () => put(n, null) }, true);
		else move(`add ${n.name}`, n, parent);
		select(n);
	};
	const remove = (n: SceneNode): void => {
		if (n.parent && !within(camera, n)) move(`delete ${n.name}`, n, null);
	};
	const copy = (n: SceneNode): SceneNode => {
		const c = new SceneNode({ name: n.name, position: [...n.position], quaternion: [...n.quaternion], scale: [...n.scale], visible: n.visible, layerMask: n.layerMask, ...(n.attachment ? { attachment: { ...n.attachment } as NodeAttachment } : {}) });
		if (n.extras) c.extras = structuredClone(n.extras);
		for (const k of n.children) if (!own(k)) c.add(copy(k));
		return c;
	};
	const duplicate = (): void => {
		const all = picks().filter((n) => n.parent && !within(camera, n)), made = all.map(copy);
		history.group('duplicate', () => made.forEach((n, i) => add(n, all[i]!.parent!)));
		for (const n of made) if (n !== selected) others.add(n);
	};
	const removeAll = (): void => {
		const all = picks();
		history.group('delete', () => all.forEach(remove));
	};
	/** Several things under a node of their own, where they are. */
	const gather = (all: SceneNode[]): void => {
		scene.update();
		const at = all[0]!.worldMatrix, group = new SceneNode({ name: 'Group', position: [at[12]!, at[13]!, at[14]!] }), was = all.map(placed);
		const now = all.map((n) => {
			const m = createMat4(), p: Vec3 = [0, 0, 0], q: Quat = [0, 0, 0, 1], s: Vec3 = [1, 1, 1];
			m.set(n.worldMatrix);
			for (let k = 0; k < 3; k++) m[12 + k]! -= at[12 + k]!;
			decomposeTRS(m, p, q, s);
			return [p, q, s] as const;
		});
		history.group('group', () => {
			add(group);
			all.forEach((n, i) => (move('', n, group), history.run({ label: '', redo: () => place(n, ...now[i]!), undo: () => place(n, ...was[i]!) })));
		});
		select(group);
	};
	const create = (name: string): void => {
		if (!name) return;
		const all = picks().filter((n) => n.parent && !within(camera, n));
		if (name === 'Group' && all.length > 1) return gather(all);
		let attachment: NodeAttachment | undefined = LIGHTS[name]?.();
		if (SHAPES[name]) {
			const geometry = uploadGeometry(scene, renderer, name, SHAPES[name]()), material = registerMaterial(scene, name, pbrMaterial({ baseColor: [0.7, 0.7, 0.7, 1], metallic: 0, roughness: 0.6 }));
			owned.push(geometry, material);
			attachment = { kind: 'mesh', geometry, material, castShadow: true, receiveShadow: true };
		}
		// Where the camera looks; a sun above, as it shines at the origin.
		const at: Vec3 = name === 'Sun light' ? [4, 8, 5] : orbit ? [...orbit.target] : [0, 0, 0];
		if (LIGHTS[name] && name !== 'Sun light') at[1] += 3;
		add(new SceneNode({ name, position: at, ...(attachment ? { attachment } : {}) }));
	};

	/** `more`: next to what is selected already, or no longer. */
	const select = (n: SceneNode | null, more = false): void => {
		if (more && n && selected && n !== selected) {
			if (!others.delete(n)) others.add(n);
			return void ((stale = true), tools.forEach((t) => t.select?.()));
		}
		if (others.size) others.clear(), (stale = true);
		if (n === selected) return;
		selected = n;
		gizmo.target = n && n !== scene.root && !within(camera, n) ? n : null;
		for (let p = n?.parent; p; p = p.parent) shut.delete(p);
		history.rest();
		stale = true;
		inspect();
		tools.forEach((t) => t.select?.());
		options.onSelect?.(n);
	};
	const setMode = (m: GizmoMode): void => {
		gizmo.mode = m;
		for (const [k, b] of modes) b.setAttribute('aria-pressed', String(k === m));
	};
	const frame = (): void => {
		if (!orbit) return;
		const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], box: AABB = { min: [0, 0, 0], max: [0, 0, 0] };
		const grow = (n: SceneNode): void => {
			if (!n.visible || own(n)) return;
			if (n.attachment?.kind === 'mesh') {
				transformAABB(box, n.attachment.instanceBounds ?? n.attachment.geometry.value.bounds, n.worldMatrix);
				for (let k = 0; k < 3; k++) (lo[k] = Math.min(lo[k]!, box.min[k]!)), (hi[k] = Math.max(hi[k]!, box.max[k]!));
			}
			n.children.forEach(grow);
		};
		scene.update();
		grow(selected ?? scene.root);
		if (lo[0]! > hi[0]!) {
			if (!selected) return;
			for (let k = 0; k < 3; k++) (lo[k] = selected.worldMatrix[12 + k]! - 0.5), (hi[k] = lo[k]! + 1);
		}
		for (let k = 0; k < 3; k++) orbit.target[k] = (lo[k]! + hi[k]!) / 2;
		orbit.radius = Math.max(0.1, Math.hypot(...lo.map((v, k) => hi[k]! - v)) * (camera.attachment?.kind === 'camera' ? 0.65 / Math.tan(camera.attachment.fovRad / 2) : 1.2));
	};

	// ---- The tree ----
	const rename = (n: SceneNode, name: string): void => {
		const was = n.name;
		if (name !== was) history.run({ label: 'rename', key: 'name', redo: () => (n.name = name), undo: () => (n.name = was) });
	};
	const show = (n: SceneNode, on: boolean): void => history.run({ label: on ? 'show' : 'hide', redo: () => (n.visible = on), undo: () => (n.visible = !on) });
	let dragged: SceneNode | null = null, rows: SceneNode[] = [];
	const grow = (): void => {
		stale = false;
		rows = [];
		const out: HTMLElement[] = [], focused = tree.contains(root.activeElement);
		const visit = (n: SceneNode, depth: number): void => {
			if (own(n)) return;
			const kids = n.children.some((c) => !own(c)), kind = n.attachment?.kind ?? '', open = !shut.has(n);
			rows.push(n);
			const row = h('div', {
				className: 'row', role: 'treeitem', 'aria-selected': n === selected || others.has(n), 'aria-level': depth + 1, tabIndex: n === (selected ?? scene.root) ? 0 : -1, draggable: n !== scene.root, ...(kids ? { 'aria-expanded': open } : {}),
				onclick: (e: MouseEvent) => (select(n, e.shiftKey || e.ctrlKey || e.metaKey), tree.querySelector<HTMLElement>('[tabindex="0"]')?.focus()), ondblclick: frame,
				ondragstart: () => (dragged = n),
				ondragover: (e: DragEvent) => dragged && !within(n, dragged) && (e.preventDefault(), row.classList.add('into')),
				ondragleave: () => row.classList.remove('into'),
				ondrop: (e: DragEvent) => {
					e.preventDefault();
					if (dragged && !within(n, dragged)) move('move in the tree', dragged, n);
					dragged = null;
				},
			},
				h('button', { textContent: kids ? (open ? '▾' : '▸') : '', tabIndex: -1, 'aria-hidden': true, onclick: (e: Event) => (e.stopPropagation(), open ? shut.add(n) : shut.delete(n), (stale = true)) }),
				h('small', {}, MARKS[kind] ?? (kind.endsWith('light') ? '✦' : '○')),
				h('span', {}, n === scene.root ? 'Scene' : n.name || '(no name)'),
				...(n === scene.root ? [] : [h('button', { textContent: '👁', className: n.visible ? '' : 'off', tabIndex: -1, title: n.visible ? 'Hide' : 'Show', 'aria-label': `${n.visible ? 'Hide' : 'Show'} ${n.name}`, onclick: (e: Event) => (e.stopPropagation(), show(n, !n.visible)) })]));
			row.style.setProperty('--d', String(depth));
			const mark = marks.get(n);
			if (mark) (row.style.boxShadow = `inset 3px 0 ${mark[0]}`), (row.title = mark[1]);
			out.push(row);
			if (open) for (const c of n.children) visit(c, depth + 1);
		};
		visit(scene.root, 0);
		tree.replaceChildren(...out);
		if (focused) tree.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
	};
	tree.addEventListener('keydown', (e) => {
		const i = rows.indexOf(selected ?? scene.root), n = rows[i]!, to = e.key === 'ArrowDown' ? rows[i + 1] : e.key === 'ArrowUp' ? rows[i - 1] : undefined;
		if (to) select(to);
		else if (e.key === 'ArrowLeft') shut.has(n) || !n.children.length ? n.parent && select(n.parent) : shut.add(n);
		else if (e.key === 'ArrowRight') shut.delete(n);
		else return;
		e.preventDefault();
		grow();
	});

	// ---- The selected node's values ----
	/** A row of inputs for a value that `get` reads and `set` writes; each change is a step to undo. */
	const field = <T>(label: string, get: () => T, set: (v: T) => void, inputs: HTMLInputElement[], read: () => T, write: (v: T) => void): HTMLElement => {
		const commit = (): void => {
			const v = read(), was = get();
			history.run({ label: label.toLowerCase(), key: label, redo: () => set(v), undo: () => set(was) });
		};
		for (const i of inputs) {
			i.setAttribute('aria-label', inputs.length > 1 ? `${label} ${'XYZ'[inputs.indexOf(i)]}` : label);
			i.addEventListener('input', () => (i.type !== 'number' || i.value !== '') && commit());
			i.addEventListener('change', () => (history.rest(), show()));
			i.addEventListener('pointerdown', () => history.rest());
		}
		const show = (): void => {
			// What is being typed stays as it is.
			if (!inputs.some((i) => i === root.activeElement && i.type === 'number' && i.matches(':focus'))) write(get());
		};
		write(get());
		fields.push(show);
		return h('label', {}, label, h('div', {}, ...inputs));
	};
	const numbers = (label: string, get: () => readonly number[], set: (v: number[]) => void, step = 0.1, min = -Infinity, max = Infinity): HTMLElement => {
		const inputs = get().map(() => h('input', { type: 'number', step, ...(min > -Infinity ? { min } : {}), ...(max < Infinity ? { max } : {}) }));
		return field(label, () => [...get()], set, inputs, () => inputs.map((i) => Math.min(max, Math.max(min, i.valueAsNumber || 0))), (v) => v.forEach((x, k) => (inputs[k]!.value = short(x))));
	};
	const slider = (label: string, get: () => number, set: (v: number) => void, max = 1): HTMLElement => {
		const i = h('input', { type: 'range', min: 0, max, step: 0.01 });
		return field(label, get, set, [i], () => i.valueAsNumber, (v) => (i.value = String(v)));
	};
	const color = (label: string, get: () => readonly number[], set: (v: Vec3) => void): HTMLElement => {
		const i = h('input', { type: 'color' });
		return field<readonly number[]>(label, () => [...get()], (v) => set(v.slice(0, 3) as Vec3), [i], () => unhex(i.value), (v) => (i.value = hex(v)));
	};
	const check = (label: string, get: () => boolean, set: (v: boolean) => void): HTMLElement => {
		const i = h('input', { type: 'checkbox' });
		return field(label, get, set, [i], () => i.checked, (v) => (i.checked = v));
	};
	const inspect = (): void => {
		fields = [];
		const n = selected;
		if (!n) return props.replaceChildren(h('p', {}, 'Pick something in the view or the tree. Drop a .glb file to add it.'));
		if (n === scene.root) return props.replaceChildren(h('p', {}, 'The scene. Drag things onto it in the tree to take them out of their parent.'));
		const name = h('input', { type: 'text', value: n.name }), rows: HTMLElement[] = [h('h3', {}, 'Node'), h('label', {}, 'Name', h('div', {}, name))];
		name.addEventListener('input', () => rename(n, name.value));
		name.addEventListener('change', () => history.rest());
		fields.push(() => root.activeElement !== name && (name.value = n.name));
		rows.push(
			numbers('Position', () => n.position, (v) => n.setPosition(v[0]!, v[1]!, v[2]!)),
			numbers('Rotation °', () => toEuler(n.quaternion), (v) => n.setQuaternion(...fromEuler(v)), 5),
			numbers('Scale', () => n.scale, (v) => n.setScale(v[0]!, v[1]!, v[2]!)),
		);
		// Attachments are replaced whole; the handles they hold stay alive while the new one is attached.
		const a = n.attachment;
		const with1 = <K extends string>(key: K, v: unknown): void => void n.attach({ ...n.attachment!, [key]: v } as NodeAttachment);
		const of = (key: string, otherwise: number): (() => number) => () => ((n.attachment as unknown as Record<string, number | undefined>)[key] ?? otherwise);
		const flag = (label: string, key: string): HTMLElement => check(label, () => !!(n.attachment as unknown as Record<string, unknown>)[key], (v) => with1(key, v));
		if (a?.kind === 'mesh') {
			// Meshes that share the material change with it.
			const m = (): MaterialData => (n.attachment as MeshAttachment).material.value, set = (patch: Partial<MaterialData>): void => void Object.assign(m(), patch), shading = m().shading ?? 'pbr';
			rows.push(h('h3', {}, 'Material'), color('Color', () => m().baseColor, (v) => set({ baseColor: [...v, m().baseColor[3]] })));
			rows.push(slider('Opacity', () => m().baseColor[3], (v) => {
				const c = m().baseColor;
				set({ baseColor: [c[0], c[1], c[2], v], alphaMode: v < 1 ? 'blend' : m().alphaMode === 'blend' ? 'opaque' : m().alphaMode ?? 'opaque' });
			}));
			if (shading === 'pbr' || shading === 'physical') rows.push(slider('Metalness', () => m().metallic, (v) => set({ metallic: v })), slider('Roughness', () => m().roughness, (v) => set({ roughness: v })));
			if (shading !== 'unlit') rows.push(color('Glow', () => m().emissiveFactor ?? [0, 0, 0], (v) => set({ emissiveFactor: v })));
			// How many meshes would change with it.
			let shared = 0;
			const count = (k: SceneNode): void => (void (shared += +(k.attachment?.kind === 'mesh' && k.attachment.material === a.material)), k.children.forEach(count));
			count(scene.root);
			if (shared > 1) rows.push(h('button', { textContent: `Unlink from ${shared - 1} other${shared > 2 ? 's' : ''}`, title: 'Gives this mesh a material of its own', type: 'button', onclick: () => {
				const was = n.attachment!, material = registerMaterial(scene, n.name, { ...m() });
				owned.push(material);
				history.run({ label: 'unlink the material', redo: () => void n.attach({ ...(was as MeshAttachment), material }), undo: () => void n.attach(was) });
				inspect();
			} }));
			rows.push(check('Both sides', () => !!m().doubleSided, (v) => set({ doubleSided: v })), h('h3', {}, 'Mesh'), flag('Casts shadow', 'castShadow'), flag('Shows shadows', 'receiveShadow'));
			const g = a.geometry.value;
			rows.push(h('p', {}, `${(g.positions.length / 3).toLocaleString()} vertices, ${Math.floor(g.indices.length / 3).toLocaleString()} triangles${a.instances ? ` × ${a.instances.length / 16}` : ''}`));
		} else if (a?.kind === 'camera') rows.push(h('h3', {}, 'Camera'), numbers('Field of view °', () => [(n.attachment as typeof a).fovRad * DEG], (v) => with1('fovRad', v[0]! / DEG), 1, 1, 179));
		else if (a && a.kind.endsWith('light')) {
			rows.push(h('h3', {}, 'Light'));
			if ('color' in a) rows.push(color('Color', () => (n.attachment as typeof a).color, (v) => with1('color', v)));
			if ('skyColor' in a) rows.push(color('Sky', () => (n.attachment as typeof a).skyColor, (v) => with1('skyColor', v)), color('Ground', () => (n.attachment as typeof a).groundColor, (v) => with1('groundColor', v)));
			const one = (label: string, key: string, otherwise: number, by: number, unit = 1, max = Infinity): HTMLElement => numbers(label, () => [of(key, otherwise)() * unit], (v) => with1(key, v[0]! / unit), by, 0, max);
			rows.push(one('Strength', 'intensity', 1, 0.5));
			if (a.kind === 'spot-light') rows.push(one('Angle °', 'angle', Math.PI / 6, 1, DEG, 89), one('Soft edge', 'penumbra', 0, 0.1, 1, 1));
			if (a.kind === 'rect-area-light') rows.push(one('Width', 'width', 1, 0.1), one('Height', 'height', 1, 0.1));
			if (a.kind === 'point-light' || a.kind === 'spot-light' || a.kind === 'rect-area-light') rows.push(one('Range', 'range', 0, 1));
			if (a.kind !== 'ambient-light' && a.kind !== 'hemisphere-light') rows.push(flag('Casts shadow', 'castShadow'));
		}
		props.replaceChildren(...rows, ...tools.flatMap((t) => t.rows?.(n) ?? []));
	};

	// ---- Files ----
	const open = async (files: Iterable<File>): Promise<void> => {
		for (const f of files) try {
			tell(`Opening ${f.name}…`);
			let node: SceneNode | null = null;
			if (options.open) node = await options.open(f);
			else if (!/\.glb$/i.test(f.name)) throw new Error('only .glb files open here');
			else {
				const { loadGLB } = await import('../gltf/index.ts'), before = new Set(scene.root.children);
				await loadGLB(await f.arrayBuffer(), scene, renderer);
				const fresh = scene.root.children.filter((c) => !before.has(c));
				node = fresh[0] ?? null;
				if (fresh.length > 1) {
					node = new SceneNode();
					for (const c of fresh) node.add(c);
					scene.root.add(node);
				}
				if (node) node.name = f.name.replace(/\.glb$/i, '');
			}
			if (node) add(node, node.parent ?? scene.root), frame();
			tell(node ? `Added ${f.name}` : `${f.name} holds nothing to show`);
		} catch (e) {
			tell(`${f.name}: ${(e as Error).message}`);
		}
	};
	const toGLB = async (): Promise<Uint8Array> => {
		const { exportGLB } = await import('../gltf/export.ts'), target = gizmo.target;
		// Without the handles.
		gizmo.target = null;
		gizmo.update();
		try {
			return await exportGLB(scene.root, { animations: tools.flatMap((t) => t.animations?.() ?? []) });
		} finally {
			gizmo.target = target;
		}
	};
	const save = async (): Promise<void> => {
		try {
			const bytes = await toGLB();
			if (options.save) return options.save(bytes);
			const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'model/gltf-binary' }));
			h('a', { href: url, download: 'scene.glb' }).click();
			setTimeout(() => URL.revokeObjectURL(url), 10000);
		} catch (e) {
			tell(`Not saved: ${(e as Error).message}`);
		}
	};

	// ---- The bar ----
	const button = (text: string, title: string, onclick: () => void): HTMLButtonElement => h('button', { textContent: text, title, type: 'button', onclick });
	const modes = ([['move', 'Move', 'W'], ['turn', 'Turn', 'E'], ['scale', 'Scale', 'R']] as const).map(([m, t, k]) => [m, button(t, `${t} (${k})`, () => setMode(m))] as const);
	const toggle = (text: string, title: string, set: (on: boolean) => void): HTMLButtonElement => {
		const b = button(text, title, () => {
			const on = b.getAttribute('aria-pressed') !== 'true';
			b.setAttribute('aria-pressed', String(on));
			set(on);
		});
		b.setAttribute('aria-pressed', 'false');
		return b;
	};
	const undo = button('↶', 'Undo (Ctrl+Z)', () => history.undo()), redo = button('↷', 'Redo (Ctrl+Shift+Z)', () => history.redo());
	undo.disabled = redo.disabled = true;
	undo.setAttribute('aria-label', 'Undo');
	redo.setAttribute('aria-label', 'Redo');
	const menu = h('select', { 'aria-label': 'Add', onchange: () => (create(menu.value), (menu.value = '')) }, h('option', { value: '', textContent: '＋ Add' }), ...['Group', ...Object.keys(SHAPES), ...Object.keys(LIGHTS)].map((n) => h('option', { value: n, textContent: n })));
	const picker = h('input', { type: 'file', multiple: true, hidden: true, ...(options.open ? {} : { accept: '.glb' }), onchange: () => (void open([...(picker.files ?? [])]), (picker.value = '')) });
	const brand = h('b', {});
	brand.innerHTML = `${LOGO}ather3d`;
	const bar = h('div', { className: 'bar', role: 'toolbar', 'aria-label': 'Editor' }, brand, ...modes.map((m) => m[1]),
		toggle('Local', 'Along the thing’s own axes', (on) => (gizmo.local = on)),
		toggle('Snap', 'In steps: ½ unit, 15°, ¼', (on) => ((gizmo.moveStep = on ? 0.5 : 0), (gizmo.turnStep = on ? Math.PI / 12 : 0), (gizmo.scaleStep = on ? 0.25 : 0))),
		h('i'), menu, button('Copy', 'Duplicate (Ctrl+D)', duplicate), button('Delete', 'Delete (Del)', removeAll), h('i'), undo, redo, h('i'),
		...(orbit ? [button('Frame', 'Look at the selected thing (F)', frame)] : []), button('Open', 'Add files to the scene', () => picker.click()), button('Save', 'Save the scene as .glb', () => void save()), picker);
	root.append(h('style', { textContent: STYLE }), bar, tree, props, drop, say);
	(options.container ?? canvas.parentElement ?? document.body).append(host);
	const sized = new ResizeObserver(() => host.style.setProperty('--top', `${bar.offsetHeight}px`));
	sized.observe(bar);
	const extra = h('i');
	bar.insertBefore(extra, picker);
	setMode('move');
	inspect();

	// ---- The view ----
	const off = new AbortController(), listen = (to: EventTarget, type: string, fn: (e: never) => void, more: AddEventListenerOptions = {}): void => to.addEventListener(type, fn as unknown as EventListener, { signal: off.signal, ...more });
	const rays = new Raycaster(), hit: RaycastHit = { node: null, triangleIndex: -1, distance: 0, point: [0, 0, 0], u: 0, v: 0 };
	rays.camera = camera;
	let down: PointerEvent | null = null;
	listen(canvas, 'pointerdown', (e: PointerEvent) => (down = e.button === 0 && !gizmo.dragging ? e : null));
	listen(canvas, 'pointerup', (e: PointerEvent) => {
		const d = down;
		down = null;
		// A click, not a drag.
		if (!d || gizmo.dragging || Math.hypot(e.clientX - d.clientX, e.clientY - d.clientY) > 5) return;
		scene.update();
		rays.viewportHeight = canvas.height;
		select(rays.raycastNodeFirst(scene.root, pointerRay(camera, canvas, e.clientX, e.clientY), hit) ? hit.node : null, e.shiftKey);
	});
	const over = (on: boolean) => (e: DragEvent): void => {
		if (!e.dataTransfer?.types.includes('Files')) return;
		e.preventDefault();
		drop.classList.toggle('on', on);
	};
	for (const to of [canvas, host]) {
		listen(to, 'dragover', over(true));
		listen(to, 'dragleave', over(false));
		listen(to, 'drop', (e: DragEvent) => (over(false)(e), e.dataTransfer?.files.length && void open([...e.dataTransfer.files])));
	}
	listen(window, 'keydown', (e: KeyboardEvent) => {
		const to = e.composedPath()[0] as HTMLElement, typing = to instanceof HTMLElement && (to.isContentEditable || /^(textarea|select)$/i.test(to.tagName) || (to instanceof HTMLInputElement && !/^(checkbox|range|color|button)$/.test(to.type))), k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
		if (typing || e.altKey) return;
		const act = ctrl ? (k === 'z' ? () => (e.shiftKey ? history.redo() : history.undo()) : k === 'y' ? () => history.redo() : k === 'd' ? duplicate : null)
			: k === 'w' ? () => setMode('move') : k === 'e' ? () => setMode('turn') : k === 'r' ? () => setMode('scale') : k === 'f' ? frame
			: k === 'delete' || k === 'backspace' ? removeAll : k === 'escape' ? () => (gizmo.dragging ? gizmo.cancel() : select(null)) : null;
		if (!act) return;
		e.preventDefault();
		act();
	});

	let count = -1;
	const editor: Editor = {
		get selected() {
			return selected;
		},
		set selected(n) {
			select(n);
		},
		update() {
			orbit?.update();
			gizmo.update();
			// Nodes the app adds or takes away show up, too.
			let now = 0;
			const tally = (n: SceneNode): void => {
				now = (Math.imul(now, 31) + n.children.length + (n.visible ? 7 : 0)) | 0;
				n.children.forEach(tally);
			};
			tally(scene.root);
			if (now !== count) (count = now), (stale = true);
			if (selected && selected !== scene.root && !within(selected, scene.root)) select(null);
			for (const t of tools) t.update?.();
			if (stale) grow();
		},
		add,
		remove,
		undo: () => history.undo(),
		redo: () => history.redo(),
		frame,
		toGLB,
		dispose() {
			for (const t of tools) t.dispose?.();
			off.abort();
			sized.disconnect();
			clearTimeout(timer);
			host.remove();
			gizmo.dispose();
			pan?.dispose();
			orbit?.dispose();
			for (const n of removed) n.dispose();
			for (const o of owned) o.release();
		},
		[DISPOSE_SYMBOL]() {
			editor.dispose();
		},
	};
	for (const make of options.tools ?? []) {
		const t = make({ scene, renderer, camera, state, editor, history, picked: () => [...(selected ? [selected] : []), ...others], tell, inspect, refresh: () => ((stale = true), fields.forEach((f) => f())), mark: (n, color, title = '') => ((stale ||= !!color || marks.has(n)), color ? marks.set(n, [color, title]) : marks.delete(n)), own: (o) => void owned.push(o), h, numbers, check, color });
		tools.push(t);
		for (const b of t.buttons ?? []) bar.insertBefore(b, picker);
		if (t.strip) root.append(t.strip), (host.style.setProperty('--low', '58px'));
	}
	if (!tools.length) extra.remove();
	grow();
	return editor;
}
