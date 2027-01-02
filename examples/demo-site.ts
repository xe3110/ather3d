// The demo site: the showcase at the root, lines, points and sprites at /primitives/, basic shapes and controls at /shapes/, batching and levels of detail at /large-scenes/, fog, clipping, tone mapping,
// render targets, post-processing and WebXR at /rendering/, other programs' files at /file-formats/, /particles/, solid /letters/, Gaussian /splats/, haze, flares, stencils and panels at /effects/, a meadow with animals at /nature/, and one route per animation feature at /animation/<id>/.
// The built site (npm run build:site) has a page at each route's path. The page in examples/ has no paths of
// its own, so there the route comes from ?demo=<id> instead. Each route's code and files load when it is opened.
import { ANIMATION_DEMOS, NATURE_DEMO, PRIMITIVES_DEMO, LARGE_DEMO, RENDERING_DEMO, SHAPES_DEMO, FORMATS_DEMO, PARTICLES_DEMO, LETTERS_DEMO, SPLATS_DEMO, WORLD_DEMO, EFFECTS_DEMO, EDITOR_DEMO, type AnimationDemoId } from './routes.ts';
import type { DemoUI } from './stage.ts';

export { ANIMATION_DEMOS, NATURE_DEMO, PRIMITIVES_DEMO, LARGE_DEMO, RENDERING_DEMO, SHAPES_DEMO, FORMATS_DEMO, PARTICLES_DEMO, LETTERS_DEMO, SPLATS_DEMO, WORLD_DEMO, EFFECTS_DEMO, EDITOR_DEMO } from './routes.ts';

/** Routes with a page of their own at the site's top level (the others are under animation/). */
const TOP_DEMOS = [NATURE_DEMO, PRIMITIVES_DEMO, SHAPES_DEMO, LARGE_DEMO, RENDERING_DEMO, FORMATS_DEMO, PARTICLES_DEMO, LETTERS_DEMO, SPLATS_DEMO, WORLD_DEMO, EFFECTS_DEMO, EDITOR_DEMO] as const;
type TopId = (typeof TOP_DEMOS)[number]['id'];
type RouteId = AnimationDemoId | TopId;
const TOP: readonly TopId[] = TOP_DEMOS.map((d) => d.id);
const isTop = (id: string | undefined): id is TopId => TOP.includes(id as TopId);
/** Every route but the showcase: those with a page at the top, then the animation features. */
const ROUTES = [...TOP_DEMOS, ...ANIMATION_DEMOS] as const;
/** Where a route's page is, below the site's base. */
const routePath = (id: RouteId): string => (isTop(id) ? `${id}/` : `animation/${id}/`);

interface Route {
	/** The route's id; `null` for the showcase, `undefined` for an id no route has. */
	readonly id: RouteId | null | undefined;
	readonly requested: string | null;
	/** Builds the link to a route (`null`: the showcase), keeping `?backend=`. */
	href(id: RouteId | null): string;
}

const known = (id: string | undefined): RouteId | undefined => ROUTES.find((d) => d.id === id)?.id;

export function currentRoute(loc: Pick<Location, 'pathname' | 'search'> = location, pathRoutes = document.documentElement.dataset['routes'] === 'path'): Route {
	const params = new URLSearchParams(loc.search);
	const backend = params.get('backend') === 'webgl2' ? 'backend=webgl2' : '';
	if (pathRoutes) {
		// …/<base>/animation/<id>/, and …/<base>/<id>/ for those of TOP: the base is everything before them.
		const parts = loc.pathname.split('/');
		const at = parts.lastIndexOf('animation');
		const prim = Math.max(...TOP.map((id) => parts.lastIndexOf(id)));
		const cut = at >= 0 ? at : prim >= 0 ? prim : -1;
		const base = (cut >= 0 ? parts.slice(0, cut) : parts.slice(0, -1)).join('/') + '/';
		const requested = at >= 0 ? (parts[at + 1] ?? '') : prim >= 0 ? parts[prim]! : null;
		return {
			id: requested === null ? null : at >= 0 && isTop(requested) ? undefined : known(requested),
			requested,
			href: (id) => `${base}${id ? routePath(id) : ''}${backend ? `?${backend}` : ''}`,
		};
	}
	const requested = params.get('demo');
	return {
		id: requested === null ? null : known(requested),
		requested,
		href: (id) => {
			const q = [id ? `demo=${id}` : '', backend].filter(Boolean).join('&');
			return `${loc.pathname}${q ? `?${q}` : ''}`;
		},
	};
}

/** The device test: a page with its own script (examples/device-test.ts), not a route of this one. */
const DEVICE_TEST = { title: 'Device test', blurb: 'Checks on this phone, tablet or computer that every shader compiles and every feature draws the right pixels, on WebGPU and WebGL 2.' };
export function deviceTestHref(route: Pick<Route, 'href'>, pathRoutes = document.documentElement.dataset['routes'] === 'path'): string {
	return pathRoutes ? `${route.href(null).split('?')[0]}device-test/` : 'device-test.html';
}

/** Fingers, not a mouse: words and gestures differ. */
const TOUCH = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
/** As in the page's styles: the panel is a sheet that folds, beside or below the scene. */
const SMALL = '(max-width: 820px), (max-height: 480px)';

/** The bar's words. The hint is left out where there is no room. */
function greet(status: HTMLElement, backend: string): void {
	status.textContent = `ather3d (${backend})`;
	const hint = document.createElement('span');
	hint.className = 'hint';
	hint.textContent = ` — drag to orbit, ${TOUCH ? 'pinch' : 'scroll'} to zoom`;
	status.appendChild(hint);
}

/** On a small screen, its title folds the panel, and the explanation waits to be opened. */
function foldPanel(panel: HTMLElement): void {
	const title = panel.querySelector<HTMLButtonElement>('.fold')!, about = panel.querySelector('details')!, small = matchMedia(SMALL);
	title.addEventListener('click', () => {
		if (small.matches) title.setAttribute('aria-expanded', String(!panel.classList.toggle('folded')));
	});
	const fit = (): void => void (about.open = !small.matches);
	small.addEventListener('change', fit);
	fit();
}

function buildUI(buttons: HTMLElement, info: HTMLElement, status: HTMLElement): DemoUI {
	const press = (b: HTMLButtonElement, on: boolean) => b.setAttribute('aria-pressed', String(on));
	return {
		button(label, onClick, pressed) {
			const b = document.createElement('button');
			b.type = 'button';
			b.textContent = label;
			if (pressed !== undefined) press(b, pressed);
			b.addEventListener('click', () => onClick(b));
			buttons.appendChild(b);
			return b;
		},
		choice(labels, onPick) {
			const group = document.createElement('span');
			group.className = 'choice';
			group.setAttribute('role', 'radiogroup');
			const all = labels.map((label, i) => {
				const b = document.createElement('button');
				b.type = 'button';
				b.textContent = label;
				b.setAttribute('role', 'radio');
				b.addEventListener('click', () => {
					all.forEach((o, j) => o.setAttribute('aria-checked', String(i === j)));
					onPick(i);
				});
				group.appendChild(b);
				return b;
			});
			buttons.appendChild(group);
			all[0]?.click();
		},
		row() {
			buttons.appendChild(document.createElement('br'));
		},
		info(html) {
			info.innerHTML = html;
		},
		status(text) {
			status.textContent = TOUCH ? text.replace(/\b(C|c)lick\b/g, (_, c) => (c === 'C' ? 'Tap' : 'tap')) : text;
		},
		pad(onMove) {
			const pad = document.createElement('div'), held = new Map<number, readonly [number, number]>();
			pad.className = 'pad';
			const tell = (): void => onMove(...([0, 1].map((k) => Math.max(-1, Math.min(1, [...held.values()].reduce((s, v) => s + v[k]!, 0)))) as [number, number]));
			for (const [name, sign, x, y] of [['Forward', '▲', 0, 1], ['Left', '◀', -1, 0], ['Back', '▼', 0, -1], ['Right', '▶', 1, 0]] as const) {
				const b = document.createElement('button');
				b.type = 'button';
				b.textContent = sign;
				b.setAttribute('aria-label', name);
				b.addEventListener('pointerdown', (e) => (e.preventDefault(), b.setPointerCapture(e.pointerId), held.set(e.pointerId, [x, y]), tell()));
				for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) b.addEventListener(t, (e) => void (held.delete(e.pointerId) && tell()));
				b.addEventListener('contextmenu', (e) => e.preventDefault());
				pad.appendChild(b);
			}
			document.body.appendChild(pad);
			return () => pad.remove();
		},
	};
}

export interface DemoPage {
	readonly canvas: HTMLCanvasElement;
	readonly preferred: 'webgpu' | 'webgl2';
	/** The HUD's status line. */
	readonly status: HTMLElement;
	readonly nav: HTMLElement;
	readonly panel: HTMLElement;
}

/**
 * The sidebar: every demo (the showcase and every route), A to Z, under a search box
 * that filters them by title and description. `/` focuses the search, the arrow keys move through what it found, and
 * Enter opens it. On a narrow screen the sidebar slides in from a "Demos" button.
 */
function buildNav(nav: HTMLElement, demos: ReadonlyArray<{ readonly id?: RouteId | null; readonly title: string; readonly blurb: string; readonly href?: string }>, route: ReturnType<typeof currentRoute>): void {
	nav.innerHTML = `<div class="head"><h2>Demos</h2><input type="search" placeholder="Search demos  /" aria-label="Search demos" autocomplete="off" spellcheck="false"></div><ul></ul><p class="none" hidden>No demo matches.</p><p class="links"><a href="https://github.com/xe3110/ather3d">GitHub</a> <a href="https://www.npmjs.com/package/ather3d">npm</a></p>`;
	const input = nav.querySelector('input')!;
	const list = nav.querySelector('ul')!;
	const none = nav.querySelector<HTMLElement>('.none')!;
	const items = [...demos]
		.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }))
		.map((d) => {
			const li = document.createElement('li');
			const a = document.createElement('a');
			a.href = d.href ?? route.href(d.id ?? null);
			a.textContent = d.title;
			if (d.blurb) a.title = d.blurb;
			if (!d.href && d.id === route.id) a.setAttribute('aria-current', 'page');
			li.appendChild(a);
			list.appendChild(li);
			return { li, a, text: `${d.title} ${d.blurb}`.toLowerCase() };
		});
	let active = -1;
	const shown = () => items.filter((i) => !i.li.hidden);
	const mark = (n: number) => {
		const s = shown();
		items.forEach((i) => i.a.classList.remove('active'));
		active = s.length ? (n + s.length) % s.length : -1;
		if (active >= 0) s[active]!.a.classList.add('active'), s[active]!.li.scrollIntoView({ block: 'nearest' });
	};
	input.addEventListener('input', () => {
		const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
		for (const i of items) i.li.hidden = !words.every((w) => i.text.includes(w));
		none.hidden = shown().length > 0;
		mark(words.length ? 0 : -1);
	});
	input.addEventListener('keydown', (e) => {
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') e.preventDefault(), mark(active + (e.key === 'ArrowDown' ? 1 : -1));
		else if (e.key === 'Enter') {
			const s = shown();
			const target = s[Math.max(active, 0)];
			if (target) location.href = target.a.href;
		} else if (e.key === 'Escape') (input.value = ''), input.dispatchEvent(new Event('input')), input.blur();
	});
	addEventListener('keydown', (e) => {
		const t = e.target as HTMLElement | null;
		if (e.key === '/' && !(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) e.preventDefault(), nav.classList.contains('open') || document.getElementById('nav-toggle')?.click(), input.focus();
	});
	// Keep the current demo in view, and the narrow-screen toggle.
	items.find((i) => i.a.hasAttribute('aria-current'))?.li.scrollIntoView({ block: 'center' });
	const toggle = document.getElementById('nav-toggle');
	toggle?.addEventListener('click', () => {
		const open = nav.classList.toggle('open');
		toggle.setAttribute('aria-expanded', String(open));
		toggle.textContent = open ? 'Close' : 'Demos';
		// On a touch screen that would bring up the keyboard, over the list.
		if (open && !TOUCH) input.focus();
	});
	addEventListener('pointerdown', (e) => {
		if (nav.classList.contains('open') && !nav.contains(e.target as Node) && e.target !== toggle) toggle?.click();
	});
}

/** Starts the page's route. */
export async function startDemo(page: DemoPage): Promise<{ dispose(): void; backendKind: string }> {
	const route = currentRoute();
	const title = ROUTES.find((d) => d.id === route.id);
	buildNav(page.nav, [{ id: null, title: 'Showcase', blurb: '' }, ...ROUTES, { ...DEVICE_TEST, href: deviceTestHref(route) }], route);

	if (route.id === undefined) {
		page.panel.hidden = false;
		page.panel.innerHTML = `<h2>No such demo</h2><p>There is no demo called <code></code>. Pick one from the list.</p>`;
		page.panel.querySelector('code')!.textContent = route.requested ?? '';
		page.status.textContent = 'ather3d — no such demo';
		return { backendKind: page.preferred, dispose() {} };
	}
	if (!route.id) {
		page.panel.hidden = true;
		const demo = await (await import('./browser-demo.ts')).mountBrowserDemo(page.canvas, page.preferred);
		greet(page.status, demo.backendKind);
		return demo;
	}
	document.title = `ather3d — ${title!.title}`;
	page.canvas.setAttribute('aria-label', title!.blurb);
	page.panel.hidden = false;
	page.panel.innerHTML = `<h2><button type="button" class="fold" aria-expanded="true"></button></h2><div class="buttons"></div><p class="readout" aria-live="polite"></p><details><summary>About this demo</summary><div class="info"></div></details>`;
	page.panel.querySelector('.fold')!.textContent = title!.title;
	foldPanel(page.panel);
	const ui = buildUI(page.panel.querySelector('.buttons')!, page.panel.querySelector('.info')!, page.panel.querySelector('.readout')!);
	page.status.textContent = 'ather3d — loading…';
	const { canvas, preferred } = page;
	const id = route.id;
	const mounts: Record<TopId, () => Promise<{ dispose(): void; backendKind: string }>> = {
		nature: async () => (await import('./nature-demo.ts')).mountNatureDemo(canvas, preferred, ui),
		primitives: async () => (await import('./primitives-demo.ts')).mountPrimitivesDemo(canvas, preferred, ui),
		shapes: async () => (await import('./shapes-demo.ts')).mountShapesDemo(canvas, preferred, ui),
		'large-scenes': async () => (await import('./large-demo.ts')).mountLargeDemo(canvas, preferred, ui),
		rendering: async () => (await import('./rendering-demo.ts')).mountRenderingDemo(canvas, preferred, ui),
		'file-formats': async () => (await import('./formats-demo.ts')).mountFormatsDemo(canvas, preferred, ui),
		particles: async () => (await import('./particles-demo.ts')).mountParticlesDemo(canvas, preferred, ui),
		letters: async () => (await import('./letters-demo.ts')).mountLettersDemo(canvas, preferred, ui),
		splats: async () => (await import('./splats-demo.ts')).mountSplatsDemo(canvas, preferred, ui),
		world: async () => (await import('./world-demo.ts')).mountWorldDemo(canvas, preferred, ui),
		effects: async () => (await import('./effects-demo.ts')).mountEffectsDemo(canvas, preferred, ui),
		editor: async () => {
			// Its own panels take the place of the page's.
			page.panel.hidden = page.status.parentElement!.hidden = true;
			page.status.parentElement!.style.display = 'none';
			return (await import('./editor-demo.ts')).mountEditorDemo(canvas, preferred);
		},
	};
	const demo = isTop(id) ? await mounts[id]() : await (await import('./animation-demos.ts')).mountAnimationDemo(canvas, id, preferred, ui);
	greet(page.status, demo.backendKind);
	return demo;
}
