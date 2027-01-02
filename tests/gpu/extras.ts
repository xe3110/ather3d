// Part of the real-GPU check (./check.ts): 3D textures, stencils, light in the air, lens flares, panels.
import { SceneNode, customMaterial, lambertMaterial, unlitMaterial, type MaterialData, type NodeAttachment } from '../../src/core/index.ts';
import { PostProcessor, lensFlarePass, volumetricPass } from '../../src/postprocessing/index.ts';
import { createVolumeTexture, useCascadedShadows, useDeferredLighting, useStencil, useVSMShadows, type Renderer } from '../../src/renderer/index.ts';
import { add, f32, sampleTexture, scale, swizzle1, swizzle3, vec3f, vec3FromScalars, vec4FromVec3, worldPos } from '../../src/shading/index.ts';
import { quatFromAxisAngle } from '../../src/math/index.ts';
import { button, createPanel, textBox, type ButtonControl } from '../../src/ui/index.ts';
import { at, still, type Tools, type Vec3 } from './world.ts';

export async function extraChecks(t: Tools): Promise<void> {
	await volumes(t);
	await air(t);
	await flares(t);
	await panels(t);
	await stencils(t);
}

async function volumes({ check, render }: Tools): Promise<void> {
	// A box 4 wide, its color looked up where it is: 2 cells a side, in the 3 colors of x, y and z.
	const read = (slice: number, from: 'rgb' | 'r'): MaterialData['customShader'] => {
		const p = worldPos(), q = sampleTexture('baseColor', vec3FromScalars(swizzle1(add(scale(p, f32(0.25)), vec3f(0.5, 0, 0)), 'x'), f32(slice), swizzle1(add(scale(p, f32(0.25)), vec3f(0, 0, 0.5)), 'z')));
		return { kind: 'graph', key: `vol${slice}${from}`, color: vec4FromVec3(from === 'r' ? vec3FromScalars(swizzle1(q, 'r'), f32(0), f32(0)) : swizzle3(q, 'rgb'), f32(1)) } as MaterialData['customShader'];
	};
	const cells = new Uint8Array(32);
	for (let i = 0; i < 8; i++) cells.set([i & 1 ? 255 : 0, i & 2 ? 255 : 0, i & 4 ? 255 : 0, 255], i * 4);
	const shot = async (slice: number, kind: 'rgba' | 'half' | 'red' | 'changed'): Promise<Vec3[]> => {
		const p = await render((s, mat, box) => {
			s.add(new SceneNode({ scale: [4, 0.2, 4], attachment: { kind: 'mesh', geometry: box, material: mat({ ...customMaterial(read(slice, kind === 'red' ? 'r' : 'rgb')!), baseColor: [1, 1, 1, 1] }), ...still } }));
		}, (s, cam, r) => {
			const volume = createVolumeTexture(s, r, kind === 'red' ? { width: 3, height: 1, depth: 2, data: Uint8Array.of(0, 0, 0, 255, 255, 255), filter: 'nearest' } : kind === 'half' ? { width: 2, height: 2, depth: 2, format: 'rgba16float', data: Uint16Array.from(cells, (v) => (v ? 0x3c00 : 0)), filter: 'nearest' } : { width: 2, height: 2, depth: 2, format: 'rgba8unorm', data: kind === 'changed' ? new Uint8Array(32) : cells, filter: 'nearest' });
			for (const n of s.root.children) if (n.attachment?.kind === 'mesh') (n.attachment.material.value as { baseColorTexture?: unknown }).baseColorTexture = volume.texture;
			r.render(s, cam, 1);
			if (kind === 'changed') volume.update(cells), r.render(s, cam, 1);
		});
		return [at(p, -1, 0, -1), at(p, 1, 0, -1), at(p, -1, 0, 1), at(p, 1, 0, 1)];
	};
	const hi = (v: number): boolean => v > 200, lo = (v: number): boolean => v < 30;
	for (const kind of ['rgba', 'half', 'changed'] as const) for (const y of [0.25, 0.75]) {
		const got = await shot(y, kind);
		check(`3D textures: every cell where it belongs (${kind}, ${y})`, got.every((c, i) => (i & 1 ? hi : lo)(c[0]) && (y > 0.5 ? hi : lo)(c[1]) && (i & 2 ? hi : lo)(c[2])), got);
	}
	const red = await shot(0.5, 'red');
	check('3D textures: one byte a cell, rows of an odd length', red.every((c, i) => (i & 2 ? hi : lo)(c[0])), red);
}

async function stencils({ size, check, render }: Tools): Promise<void> {
	// From here on every depth buffer has a stencil, so the checks after this one draw with it too.
	useStencil();
	for (const how of ['on the canvas', 'in post-processing', 'with deferred lighting'] as const) {
		const p = await render((s, mat, box) => {
			s.background = [0, 0, 0];
			if (how === 'with deferred lighting') for (let i = 0; i < 4; i++) s.add(new SceneNode({ position: [i * 3 - 4, 3, 4], attachment: { kind: 'point-light', color: [1, 1, 1], intensity: 40 } }));
			const add = (position: Vec3, scale: Vec3, m: MaterialData, order?: number): void => void s.add(new SceneNode({ position, scale, attachment: { kind: 'mesh', geometry: box, material: mat(m), ...still, ...(order ? { order } : {}) } }));
			const flat = (r: number, g: number, b: number, o: Partial<MaterialData> = {}): MaterialData => ({ ...unlitMaterial({ baseColor: [r, g, b, 1] }), ...o });
			// Added last to first: only `order` has the mask drawn before what it lets through.
			add([0, 0, 0], [6, 0.2, 1], flat(1, 0, 0, { stencil: { compare: 'equal' } }), 2);
			add([0, 0, 2], [6, 0.2, 1], flat(0, 1, 0, { stencil: { compare: 'not-equal' } }), 2);
			add([0, 0, -2], [6, 0.2, 1], { ...flat(0, 0, 1, { stencil: { ref: 2, compare: 'less-equal' } }), alphaMode: 'blend' }, 2);
			// A hidden mask over x < 0, counting to 1, and to 2 over x < -1.5.
			add([-2, 2, 0], [4, 0.2, 8], flat(1, 1, 1, { stencil: { pass: 'increment-clamp', hidden: true }, depthWrite: false }), -2);
			add([-3, 2.5, 0], [3, 0.2, 8], flat(1, 1, 1, { stencil: { pass: 'increment-clamp', hidden: true }, depthWrite: false }), -1);
			// Something with no stencil goes on as ever, and a lit one.
			add([0, 0, 4], [6, 0.2, 1], flat(1, 1, 0));
			if (how === 'with deferred lighting') add([0, 0, 5.5], [6, 0.2, 1], lambertMaterial({ baseColor: [1, 1, 1, 1] }));
		}, (s, cam, r) => {
			if (how === 'with deferred lighting') useDeferredLighting();
			const post = how === 'in post-processing' ? new PostProcessor(r, { width: size, height: size }) : null;
			for (let i = 0; i < 2; i++) post ? post.render(s, cam, 1) : r.render(s, cam, 1);
			useDeferredLighting(false);
		});
		const see = [-2.5, -0.7, 1.5].map((x) => [0, 2, -2, 4].map((z) => at(p, x, 0, z).map((v) => +(v > 120)).join('')).join(' '));
		check(`Stencil: masks, counts and orders ${how}`, see.join(' | ') === ['000 010 001 110', '100 000 000 110', '000 010 000 110'].join(' | '), see);
	}
}

/** What a byte of the picture is as light. */
const light = (c: Vec3): Vec3 => c.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Vec3;
const near = (a: number, b: number, by: number): boolean => Math.abs(a - b) <= by;

async function air({ size, check, render }: Tools): Promise<void> {
	const shoot = async (how: { lamp?: NodeAttachment; at?: Vec3; wall?: boolean; floor?: boolean; ortho?: number; set?: (r: Renderer) => void }, pass: Parameters<typeof volumetricPass>[0]) => render((s, mat, box) => {
		s.background = [0, 0, 0];
		const add = (position: Vec3, scale: Vec3, v: number): void => void s.add(new SceneNode({ position, scale, attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [v, v, v, 1] })), castShadow: true, receiveShadow: false } }));
		if (how.floor) add([0, -0.1, 0], [30, 0.2, 30], 0.8);
		if (how.wall) add([3, 2, 0], [0.2, 20, 2], 0);
		if (how.lamp) s.add(new SceneNode({ position: how.at ?? [0, 0, 0], attachment: how.lamp }));
	}, (s, cam, r) => {
		how.set?.(r);
		const post = new PostProcessor(r, { width: size, height: size, toneMapping: 'none' }).addPass(volumetricPass(pass));
		for (let i = 0; i < 3; i++) post.render(s, cam, 1);
		post.dispose();
	}, how.ortho);
	// Haze alone takes light away by distance: here 14 units (1 / e at 1 / 14), from either camera.
	for (const ortho of [0, 12]) {
		const p = await shoot({ floor: true, ...(ortho ? { ortho } : {}) }, { density: 1 / 14 }), got = light(p.rgb(0.5, 0.5))[0];
		check(`Haze: dims by distance${ortho ? ', from an orthographic camera' : ''}`, near(got, 0.8 / Math.E, 0.012), { got, want: 0.8 / Math.E });
	}
	// Sunlight from the side, scattered alike everywhere: E / 4 pi * (1 - what gets through). Behind the wall, only the 2 units above its top.
	const sun = (more = {}): NodeAttachment => ({ kind: 'directional-light', color: [1, 0.5, 1], intensity: 6, target: [0, 0, 0], castShadow: true, shadow: { intensity: 1, extent: 16, normalBias: 0, ...more } }) as NodeAttachment;
	const want = (6 / (4 * Math.PI)) * (1 - Math.exp(-0.1 * 20)), shade = (6 / (4 * Math.PI)) * (1 - Math.exp(-0.1 * 2));
	for (const [name, set, more] of [['', undefined, {}], [', basic shadows', (r: Renderer) => void (r.shadowType = 'basic'), {}], [', VSM shadows', (r: Renderer) => (useVSMShadows(), void (r.shadowType = 'vsm')), { radius: 1 }], [', cascades', (_r: Renderer) => useCascadedShadows(), { cascades: 3 }]] as const) {
		const p = await shoot({ lamp: sun(more), at: [20, 0, 0], wall: true, ...(set ? { set } : {}) }, { density: 0.1, anisotropy: 0, distance: 20 });
		const open = light(p.rgb(0.2, 0.15)), dark = light(p.rgb(0.35, 0.5));
		check(`Haze: sunlight as bright as it should be, and shafts behind a wall${name}`, near(open[0], want, 0.03) && near(open[1], want / 2, 0.02) && near(dark[0], shade, 0.02), { open, dark, want, shade });
	}
	// A lamp glows where it is, and g sends its light onward: away from a camera on its side.
	const lamp: NodeAttachment = { kind: 'point-light', color: [1, 1, 1], intensity: 8, range: 12 } as NodeAttachment;
	const glow = async (anisotropy: number) => {
		const p = await shoot({ lamp, at: [-2, 0, 1] }, { density: 0.05, anisotropy, distance: 30, scale: 1, steps: 64 });
		return [at(p, -2, 0, 1), at(p, 0, 0, 1), at(p, 4, 0, -3)].map((c) => light(c)[0]);
	};
	const even = await glow(0), onward = await glow(0.7);
	check('Haze: a lamp glows around itself', even[0]! > even[1]! * 1.5 && even[1]! > even[2]! * 1.5, even);
	check('Haze: looked at, a lamp glows more where light goes onward', onward[0]! > even[0]! * 1.1 || onward[0]! > 0.95, { even, onward });
	// The height it ends at: none of it below a camera far above.
	const low = await shoot({ floor: true }, { density: 0.5, falloff: 8, base: 0 });
	check('Haze: thins out with height', light(low.rgb(0.5, 0.5))[0] > 0.7, light(low.rgb(0.5, 0.5)));
}

async function flares({ size, check, render }: Tools): Promise<void> {
	const shoot = (cover: number, options: object, far = false) => {
		let lamp: SceneNode;
		return render((s, mat, box) => {
			s.background = [0, 0, 0];
			s.add((lamp = new SceneNode({ position: far ? [-20, 100, -20] : [-3, 0, -3], attachment: { kind: far ? 'directional-light' : 'point-light', color: [1, 0.5, 0], intensity: 1, ...(far ? { target: [-20, 0, -20] } : {}) } as NodeAttachment })));
			// Between the camera and the lamp, from its left up to a share of it.
			if (cover) s.add(new SceneNode({ position: [-2.775 - 1 + (cover - 0.5) * 0.3, 1, -3], scale: [2, 0.1, 2], attachment: { kind: 'mesh', geometry: box, material: mat(unlitMaterial({ baseColor: [0, 0, 0, 1] })), ...still } }));
		}, (s, cam, r) => {
			const post = new PostProcessor(r, { width: size, height: size, toneMapping: 'none' }).addPass(lensFlarePass({ light: lamp, ...options }));
			for (let i = 0; i < 2; i++) post.render(s, cam, 1);
			post.dispose();
		});
	};
	const sum = (p: { rgb(x: number, y: number): Vec3 }, x0: number, y0: number, x1: number, y1: number): Vec3 => {
		const all: Vec3 = [0, 0, 0];
		for (let i = 0; i < 20; i++) for (let j = 0; j < 20; j++) light(p.rgb(x0 + ((x1 - x0) * (i + 0.5)) / 20, y0 + ((y1 - y0) * (j + 0.5)) / 20)).forEach((v, k) => (all[k]! += v / 400));
		return all;
	};
	const open = await shoot(0, { intensity: 0.4 }), half = await shoot(0.5, { intensity: 0.4 }), shut = await shoot(3, { intensity: 0.4 }), plain = await shoot(0, { intensity: 0.4, ghosts: 0, rays: 0 }), gone = await shoot(0, { intensity: 0.4 }, true);
	const mine = [open, half, shut, plain, gone].map((p) => sum(p, 0.1, 0.1, 0.5, 0.5)), ghosts = [open, half, shut, plain, gone].map((p) => sum(p, 0.5, 0.5, 1, 1));
	check('Lens flare: in the light\'s place and color', mine[0]![0] > 0.01 && near(mine[0]![1] / mine[0]![0], 0.5, 0.1) && mine[0]![2] < 0.001, mine);
	check('Lens flare: half hidden, about half as bright; hidden, none', near(ghosts[1]![0] / ghosts[0]![0], 0.5, 0.25) && mine[2]![0] < 0.0005 && ghosts[2]![0] < 0.0005, ghosts);
	check('Lens flare: ghosts across the middle, which can be left out', ghosts[0]![0] > 0.001 && ghosts[3]![0] < ghosts[0]![0] / 10, ghosts);
	check('Lens flare: none of a sun behind the camera', gone.rgb(0.25, 0.25)[0] === 0 && mine[4]![0] === 0, mine[4]);
}

async function panels({ size, check, render }: Tools): Promise<void> {
	let clicks = 0, orbits = 0, typed = '', sent = '', seen: unknown[] = [];
	const p = await render((s) => { s.background = [0, 0, 0]; }, (s, cam, r) => {
		// Flat, seen from above.
		const q = quatFromAxisAngle([0, 0, 0, 1], [1, 0, 0], -Math.PI / 2), page = document.createElement('div');
		page.style.cssText = `position:fixed;left:0;top:0;width:${size}px;height:${size}px`;
		document.body.append(page);
		page.addEventListener('pointerdown', () => orbits++);
		const go = button('GO', () => { clicks++, ui.set<ButtonControl>('btn', { background: '#16a34a', hoverBackground: '#16a34a' }); }, { id: 'btn', background: '#dc2626' });
		const ui = createPanel(s, r, { width: 8, height: 6, pixelWidth: 256, pixelHeight: 192, padding: 12, gap: 12, background: '#111827', controls: [go, textBox({ id: 'tb', background: '#1e3a8a', placeholder: 'Type', onChange: (v) => { typed = v; }, onSubmit: (v) => { sent = v; } })] });
		ui.node.setQuaternion(q[0], q[1], q[2], q[3]);
		s.update();
		const end = ui.attach(page, cam), h = 14 * Math.tan(Math.PI / 6) * 2;
		const send = (type: string, x: number, z: number, more = {}): boolean => page.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: (0.5 + x / h) * size, clientY: (0.5 + z / h) * size, ...more }));
		const tap = (x: number, z: number): void => void (send('pointerdown', x, z, { buttons: 1 }), send('pointerup', x, z));
		tap(0, -1.5), tap(7, 0);
		seen.push(clicks, orbits, !!document.querySelector('input'));
		// Typing goes through a field of the page's own.
		tap(0, 1.5);
		const field = document.querySelector('input')!;
		seen.push(document.activeElement === field || !document.hasFocus(), send('mousedown', 0, 1.5));
		(field.value = 'OK'), field.dispatchEvent(new Event('input'));
		field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
		r.render(s, cam, 1);
		tap(7, 0);
		seen.push(!!document.querySelector('input'), ui.focused, orbits);
		end(), tap(0, -1.5);
		seen.push(clicks, orbits);
		ui.dispose(), page.remove();
	});
	const green = at(p, -2, 0, -1.5), blue = at(p, 2, 0, 1.5);
	check('Panels: clicks, typing, and nothing of either for the page behind', JSON.stringify(seen) === JSON.stringify([1, 1, false, true, false, false, null, 2, 1, 3]) && typed === 'OK' && sent === 'OK', { seen, typed, sent });
	check('Panels: what changed is drawn', green[1] > 120 && green[0] < 60 && blue[2] > 100 && blue[0] < 60, { green, blue });
}
