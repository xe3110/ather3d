// Words in the scene. createText() draws them with the browser's own fonts into a texture, so any language, emoji and
// web font works and no font file or layout code is shipped. createLabels() keeps HTML elements over their nodes.
import { SceneNode, unlitMaterial, type BaseMaterialInput, type GeometryData, type SceneGraph } from '../core/index.ts';
import { viewExtent } from '../controls/pointer-ray.ts';
import { computeAABBFromPositions, createMat4, invertMat4, transformPoint, type Vec3 } from '../math/index.ts';
import { registerMaterial, uploadGeometry, uploadTexture, type Renderer } from '../renderer/index.ts';
import { drawWords, type WordOptions } from './raster.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

export { createTextGeometry, parseFont, type Font, type OutlineReader, type TextGeometryOptions } from './font.ts';
export { createColumnGeometry, type ColumnGeometryOptions, type Upright } from './columns.ts';
export { upright } from './upright.ts';
export { kerningOf } from './kerning.ts';
export { readCFF } from './cff.ts';
export { unpackFont, type UnpackOptions } from './unpack.ts';
export { atStyle, type Style } from './vary.ts';
export { visualOrder } from './order.ts';
export { shaperOf, type PlacedGlyph, type Script } from './shape.ts';
export { arabic } from './arabic.ts';
export { syriac } from './syriac.ts';
export { indic } from './indic.ts';
export { khmer } from './khmer.ts';
export { myanmar } from './myanmar.ts';
export { sinhala } from './sinhala.ts';
export { tibetan } from './tibetan.ts';
export { otherScripts } from './others.ts';
export { joinedScripts } from './joined.ts';
export { thai } from './thai.ts';
export { hangul } from './hangul.ts';
export { appleRules } from './apple.ts';
export { placeMarks } from './marks.ts';
export { traceTextGeometry, type TraceOptions } from './trace.ts';
export type { WordOptions } from './raster.ts';

export interface TextOptions extends WordOptions {
	/** Linear RGBA (default white). Emoji are tinted by it. */
	readonly color?: [number, number, number, number];
	/** What it is drawn on, 1 × 1 (default: a flat card facing +Z, seen from both sides). `spriteGeometry()` turns it to the camera. */
	readonly quad?: GeometryData;
	/** More of its unlit material: `depthTest: false`, `fog: false`, … */
	readonly material?: BaseMaterialInput;
}

export interface SceneText extends Disposable {
	/** Shows it, its middle at the node's origin. Already in the scene: move it, or put it under another node. */
	readonly node: SceneNode;
	/** Its size, in world units. */
	readonly width: number;
	readonly height: number;
	/** Shows other words. */
	set(text: string): void;
	dispose(): void;
}

const card = (): GeometryData => ({
	positions: new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]),
	normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
	uvs: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]),
	indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
	bounds: { min: [-0.5, -0.5, 0], max: [0.5, 0.5, 0] },
});

/** Adds `text` to `scene`, on a card of its own. Needs a canvas to draw letters on: a browser's, or `options.canvas`. */
export function createText(scene: SceneGraph, renderer: Renderer, text: string, options: TextOptions = {}): SceneText {
	const { size = 1, color = [1, 1, 1, 1], quad = card(), material } = options;
	const node = new SceneNode({ name: 'Text' });
	let width = 0, height = 0;
	const set = (words: string): void => {
		const { data, w, h, px } = drawWords(words, options);
		// Clear pixels are black: white ones don't darken the letters' edges when the picture is scaled.
		for (let i = 0; i < data.length; i += 4) if (!data[i + 3]) data.fill(255, i, i + 3);
		width = (w / px) * size;
		height = (h / px) * size;
		const positions = quad.positions.map((v, i) => v * [width, height, 1][i % 3]!);
		const geometry = uploadGeometry(scene, renderer, 'Text', { ...quad, positions, bounds: computeAABBFromPositions(positions) });
		const texture = uploadTexture(scene, renderer, 'Text', { width: w, height: h, format: 'rgba8unorm-srgb', data, generateMipmaps: true, wrapS: 'clamp-to-edge', wrapT: 'clamp-to-edge' });
		const look = registerMaterial(scene, 'Text', unlitMaterial({ alphaMode: 'blend', doubleSided: true, baseColor: color, ...material, baseColorTexture: texture }));
		// The node holds on to them from here, and lets go of the last ones.
		node.attach({ kind: 'mesh', geometry, material: look, castShadow: false, receiveShadow: false });
		for (const handle of [geometry, texture, look]) handle.release();
	};
	set(text);
	scene.add(node);
	const dispose = (): void => node.dispose();
	return {
		node,
		get width() {
			return width;
		},
		get height() {
			return height;
		},
		set,
		dispose,
		[DISPOSE_SYMBOL]: dispose,
	};
}

export interface LabelOptions {
	/** The point it marks, in the node's space (default its origin). */
	readonly offset?: Vec3;
}

export interface Labels extends Disposable {
	/** Keeps `element` centered on `node`. Its own CSS sets how it looks; a margin moves it off the point. */
	add(node: SceneNode, element: HTMLElement, options?: LabelOptions): void;
	/** Takes the node's element away. */
	remove(node: SceneNode): void;
	/** Moves each one to where its node is on screen. Call it after each render. */
	update(camera: SceneNode): void;
	dispose(): void;
}

/**
 * HTML labels over the canvas: sharp, selectable, styled with CSS, and read by screen readers. `container` holds the
 * canvas and is the size of it. Those behind the camera, off screen or on hidden nodes are hidden; nearer ones are
 * on top. `covered` can hide more, such as those a raycast finds something in front of.
 */
export function createLabels(container: HTMLElement, covered?: (point: Vec3, node: SceneNode) => boolean): Labels {
	const all = new Map<SceneNode, { element: HTMLElement; offset: Vec3 }>();
	if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
	const remove = (node: SceneNode): void => {
		all.get(node)?.element.remove();
		all.delete(node);
	};
	const dispose = (): void => [...all.keys()].forEach(remove);
	return {
		add(node, element, { offset = [0, 0, 0] }: LabelOptions = {}) {
			remove(node);
			Object.assign(element.style, { position: 'absolute', left: '0', top: '0' });
			container.append(element);
			all.set(node, { element, offset });
		},
		remove,
		update(camera) {
			const { clientWidth: w, clientHeight: h } = container, view = viewExtent(camera, w / h), toView = createMat4();
			invertMat4(toView, camera.worldMatrix);
			for (const [node, { element, offset }] of all) {
				const point = transformPoint([0, 0, 0], node.worldMatrix, offset), p = transformPoint([0, 0, 0], toView, point);
				const depth = view.ortho ? 1 : -p[2], x = (p[0] / depth - view.x) / view.halfW, y = (p[1] / depth - view.y) / view.halfH;
				let shown = p[2] < 0 && Math.abs(x) <= 1 && Math.abs(y) <= 1;
				for (let n: SceneNode | null = node; shown && n; n = n.parent) shown = n.visible;
				shown &&= !covered?.(point, node);
				element.style.visibility = shown ? '' : 'hidden';
				if (!shown) continue;
				element.style.transform = `translate(${(((x + 1) / 2) * w).toFixed(2)}px, ${(((1 - y) / 2) * h).toFixed(2)}px) translate(-50%, -50%)`;
				element.style.zIndex = `${Math.round(1e6 / (1 - p[2]))}`;
			}
		},
		dispose,
		[DISPOSE_SYMBOL]: dispose,
	};
}
