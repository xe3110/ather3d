// The demo site's solid letters route (/letters/): words in any script made solid, drawings pulled out of the page,
// bevels, tubes along a curve, and the lines where faces meet.
import { SceneNode, pbrMaterial, type GeometryData } from '../src/core/index.ts';
import { lineMaterial, edgesGeometry, gridGeometry } from '../src/primitives/index.ts';
import { extrudeSVG, parseSVG } from '../src/formats/svg.ts';
import { bevelEdges, createExtrudeGeometry, createTubeGeometry, smoothPath } from '../src/shapes/index.ts';
import { traceTextGeometry } from '../src/text/trace.ts';
import { createStage, type DemoUI } from './stage.ts';

const WORDS = [['Latin', 'ather3d'], ['हिन्दी', 'नमस्ते'], ['العربية', 'مرحبا'], ['中文', '你好世界'], ['ไทย', 'สวัสดี']] as const;
const LOGO = '<svg viewBox="0 0 64 64"><path d="M32 6L55 19L32 32L9 19Z" fill="#5b8fee"/><path d="M9 19L32 32L32 58L9 45Z" fill="#22408a"/><path d="M55 19L32 32L32 58L55 45Z" fill="#dfb04a"/></svg>';

export async function mountLettersDemo(canvas: HTMLCanvasElement, preferred: 'webgpu' | 'webgl2', ui: DemoUI): Promise<{ dispose(): void; backendKind: string }> {
	const stage = await createStage(canvas, preferred, { radius: 9.5, target: [0.5, 1.1, 0], theta: 0.3, phi: 1.3 });
	const { scene } = stage;
	const gold = stage.material('Gold', pbrMaterial({ baseColor: [0.9, 0.62, 0.2, 1], metallic: 0.55, roughness: 0.3 })), red = stage.material('Red', pbrMaterial({ baseColor: [0.65, 0.08, 0.06, 1], roughness: 0.3 })), wall = stage.material('Wall', pbrMaterial({ baseColor: [0.6, 0.58, 0.54, 1], roughness: 0.8 })), line = stage.material('Edges', lineMaterial({ baseColor: [0.45, 0.8, 1, 1] })), faint = stage.material('Grid', lineMaterial({ baseColor: [0.25, 0.32, 0.42, 1] }));
	const word = new SceneNode({ name: 'Word', position: [0, 1.75, 0] });
	scene.add(word);
	const lines: SceneNode[] = [];
	let edges = false;
	/** A solid, with the lines of its edges, shown when asked. */
	const solid = (name: string, data: GeometryData, material: typeof gold, at: { position?: [number, number, number]; scale?: [number, number, number] } = {}, keep: (h: { release(): void }) => void = () => {}): SceneNode => {
		const geometry = stage.geometry(name, data), outline = stage.geometry(`${name} edges`, edgesGeometry(data));
		const node = new SceneNode({ name, ...at, attachment: { kind: 'mesh', geometry, material, castShadow: true, receiveShadow: true } }), over = new SceneNode({ name: `${name} edges`, attachment: { kind: 'mesh', geometry: outline, material: line, castShadow: false, receiveShadow: false } });
		over.visible = edges;
		lines.push(over);
		keep({ release: () => void lines.splice(lines.indexOf(over), 1) });
		return node.add(over);
	};
	let text = 0, bevel = 1;
	const write = (): void => {
		const from = performance.now(), size = 1.5;
		const data = traceTextGeometry(WORDS[text]![1], { size, depth: 0.35, align: 'center', font: '700 system-ui, "Noto Sans", sans-serif', ...(bevel ? { bevel: bevelEdges(0.035, bevel === 1 ? 4 : 1) } : {}) });
		const took = performance.now() - from;
		for (const old of [...word.children]) {
			for (const n of [...old.children]) lines.splice(lines.indexOf(n), 1);
			word.remove(old);
		}
		const { min, max } = data.bounds, s = Math.min(1, 5.6 / (max[0] - min[0]));
		word.add(solid('Letters', data, gold, { position: [(-(min[0] + max[0]) / 2) * s, -((min[1] + max[1]) / 2) * s, 0], scale: [s, s, s] }));
		// Kept apart from the rest, as some words run from right to left.
		ui.status(`\u2068${WORDS[text]![1]}\u2069: ${(data.indices.length / 3).toLocaleString('en')} triangles, made in ${took.toFixed(0)} ms`);
	};
	ui.choice(WORDS.map(([label]) => label), (i) => { text = i; write(); });
	ui.row();
	ui.choice(['Round edges', 'Cut edges', 'Sharp edges'], (i) => { bevel = [1, 2, 0][i]!; write(); });
	ui.button('Lines', (b) => {
		edges = !edges;
		b.setAttribute('aria-pressed', String(edges));
		for (const n of lines) n.visible = edges;
	}, false);

	// The logo, out of its drawing: each shape as thick as it likes.
	const logo = new SceneNode({ name: 'Logo', position: [-3.3, 1.55, 1.3], scale: [0.025, 0.025, 0.025] });
	parseSVG(LOGO, () => {}).forEach((shape, i) => {
		const paint = stage.material(`Logo ${i}`, pbrMaterial({ baseColor: [...(shape.fillColor ?? [1, 1, 1, 1])] as [number, number, number, number], roughness: 0.35 }));
		for (const part of extrudeSVG(shape, { depth: 10, bevel: bevelEdges(1.2) })) logo.add(solid(`Logo ${i}`, part, paint, { position: [-32, 0, -5] }));
	});
	scene.add(logo);
	// A wall with an arched door and a window.
	const arch: [number, number][] = [[0.35, 0.001], [0.95, 0.001], ...Array.from({ length: 13 }, (_, i): [number, number] => [0.65 + 0.3 * Math.cos((i / 12) * Math.PI), 0.9 + 0.3 * Math.sin((i / 12) * Math.PI)])];
	scene.add(solid('Wall', createExtrudeGeometry([[0, -0.02], [2.4, -0.02], [2.4, 1.5], [1.2, 1.9], [0, 1.5]], { depth: 0.22, holes: [arch, [[1.35, 0.6], [2, 0.6], [2, 1.15], [1.35, 1.15]]], bevel: bevelEdges(0.02, 1) }), wall, { position: [1.9, 0.02, 1.2] }));
	// A trefoil knot: a tube along a closed curve, thicker and thinner on its way.
	const knot = smoothPath(Array.from({ length: 24 }, (_, i): [number, number, number] => { const t = (i / 24) * Math.PI * 2; return [Math.sin(t) + 2 * Math.sin(2 * t), Math.cos(t) - 2 * Math.cos(2 * t), -Math.sin(3 * t)]; }), 10, true);
	const loop = solid('Knot', createTubeGeometry(knot, (t) => 0.42 + 0.12 * Math.sin(t * Math.PI * 6), 20, true), red, { position: [0, 0.62, 2.4], scale: [0.2, 0.2, 0.2] });
	scene.add(loop);
	scene.add(new SceneNode({ name: 'Grid', position: [0, 0.012, 0], attachment: { kind: 'mesh', geometry: stage.geometry('Grid', gridGeometry(14, 14)), material: faint, castShadow: false, receiveShadow: false } }));
	let t = 0;
	stage.onFrame((dt) => {
		t += dt;
		loop.setQuaternion(0, Math.sin(t * 0.3), 0, Math.cos(t * 0.3));
		logo.setQuaternion(0, Math.sin(Math.sin(t * 0.6) * 0.4), 0, Math.cos(Math.sin(t * 0.6) * 0.4));
	});
	ui.info(
		`<p><code>traceTextGeometry()</code> makes <b>solid letters</b> out of whatever the browser can write, in any of its fonts and scripts. With a font file of your own, <code>createTextGeometry()</code> takes its exact curves, also without a browser.</p>` +
			`<details><summary>More about it</summary>` +
			`<p><b>Edges</b> are rounded or cut by <code>bevelEdges()</code>, inward, so that shapes keep their size. The logo comes out of an SVG drawing (<code>extrudeSVG()</code>), the wall and its openings out of <code>createExtrudeGeometry()</code>, and the knot is a <code>createTubeGeometry()</code> along <code>smoothPath()</code>.</p>` +
			`<p><b>Lines</b> shows <code>edgesGeometry()</code>: the edges where faces meet at more than 30°.</p></details>`,
	);
	return { backendKind: stage.backendKind, dispose: () => stage.dispose() };
}
