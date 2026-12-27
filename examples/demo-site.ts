// The demo site: the showcase at the root, lines, points and sprites at /primitives/, fog, clipping, tone mapping,
// render targets, post-processing and WebXR at /rendering/, and one route per animation feature at /animation/<id>/.
// The built site (npm run build:site) has a page at each route's path. The page in examples/ has no paths of
// its own, so there the route comes from ?demo=<id> instead.
import { mountBrowserDemo } from './browser-demo.ts';
import { ANIMATION_DEMOS, mountAnimationDemo, type AnimationDemoId, type DemoUI } from './animation-demos.ts';
import { PRIMITIVES_DEMO, mountPrimitivesDemo } from './primitives-demo.ts';
import { RENDERING_DEMO, mountRenderingDemo } from './rendering-demo.ts';

export { ANIMATION_DEMOS } from './animation-demos.ts';
export { PRIMITIVES_DEMO } from './primitives-demo.ts';
export { RENDERING_DEMO } from './rendering-demo.ts';

type TopId = typeof PRIMITIVES_DEMO.id | typeof RENDERING_DEMO.id;
type RouteId = AnimationDemoId | TopId;
/** Routes with a page of their own at the site's top level (the others are under animation/). */
const TOP: readonly TopId[] = [PRIMITIVES_DEMO.id, RENDERING_DEMO.id];
const isTop = (id: string | undefined): id is TopId => TOP.includes(id as TopId);
/** Every route but the showcase: primitives, rendering, then the animation features. */
const ROUTES = [PRIMITIVES_DEMO, RENDERING_DEMO, ...ANIMATION_DEMOS] as const;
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
		// …/<base>/animation/<id>/, …/<base>/primitives/ and …/<base>/rendering/: the base is everything before them.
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
			status.textContent = text;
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

/** Starts the page's route. */
export async function startDemo(page: DemoPage): Promise<{ dispose(): void; backendKind: string }> {
	const route = currentRoute();
	const title = ROUTES.find((d) => d.id === route.id);
	// Navigation: the showcase, primitives, rendering and every animation route.
	const link = (id: RouteId | null, label: string) => {
		const a = document.createElement('a');
		a.href = route.href(id);
		a.textContent = label;
		if (id === route.id) a.setAttribute('aria-current', 'page');
		page.nav.appendChild(a);
	};
	link(null, 'Showcase');
	for (const d of ROUTES) link(d.id, d.title);

	if (route.id === undefined) {
		page.panel.hidden = false;
		page.panel.innerHTML = `<h2>No such demo</h2><p>There is no demo called <code></code>. Pick one above.</p>`;
		page.panel.querySelector('code')!.textContent = route.requested ?? '';
		page.status.textContent = 'ather3d — no such demo';
		return { backendKind: page.preferred, dispose() {} };
	}
	if (!route.id) {
		page.panel.hidden = true;
		const demo = await mountBrowserDemo(page.canvas, page.preferred);
		page.status.textContent = `ather3d (${demo.backendKind}) — drag to orbit, scroll to zoom`;
		return demo;
	}
	document.title = `ather3d — ${title!.title}`;
	page.canvas.setAttribute('aria-label', title!.blurb);
	page.panel.hidden = false;
	page.panel.innerHTML = `<h2></h2><div class="buttons"></div><p class="readout" aria-live="polite"></p><div class="info"></div>`;
	page.panel.querySelector('h2')!.textContent = title!.title;
	const ui = buildUI(page.panel.querySelector('.buttons')!, page.panel.querySelector('.info')!, page.panel.querySelector('.readout')!);
	const demo =
		route.id === PRIMITIVES_DEMO.id
			? await mountPrimitivesDemo(page.canvas, page.preferred, ui)
			: route.id === RENDERING_DEMO.id
				? await mountRenderingDemo(page.canvas, page.preferred, ui)
				: await mountAnimationDemo(page.canvas, route.id, page.preferred, ui);
	page.status.textContent = `ather3d (${demo.backendKind}) — drag to orbit, scroll to zoom`;
	return demo;
}
