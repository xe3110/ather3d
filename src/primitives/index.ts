// Lines, points and sprites: geometry helpers, materials, and the vertex code that turns points and sprites into
// camera-facing quads. Lines need none of it to draw (they are a pipeline topology); points and sprites need
// `usePrimitives()`, which the helpers here call for you.
import { computeAABBFromPositions } from '../math/index.ts';
import { unlitMaterial, type BaseMaterialInput, type ClassicEnvInput, type GeometryData, type MaterialData } from '../core/index.ts';
import { registerPrimitives, registerWideLines } from '../renderer/index.ts';
import { pointCorners, primitiveVertex, spriteBounds } from './support.ts';
import { segmentGeometry, wideLineVertex } from './wide-lines.ts';

export { axesGeometry, boxEdgesGeometry, edgesGeometry, gridGeometry } from './helpers.ts';

/** Lets the renderer draw points and sprites (`GeometryData.topology` `'points'` and `'sprite'`). Idempotent. */
export function usePrimitives(): void {
	registerPrimitives(primitiveVertex, spriteBounds, pointCorners);
}

/**
 * Lets the renderer draw lines wider than a pixel, sized in world units or dashed (`MaterialData.lineWidth`,
 * `worldUnits`, `dashSize`): a quad a segment, with round ends. `lineMaterial()` calls it for you. Idempotent.
 */
export function useWideLines(): void {
	registerWideLines(wideLineVertex, segmentGeometry);
}

/** Optional per-vertex attributes of `lineGeometry` and `pointsGeometry`. */
export interface PrimitiveGeometryOptions {
	/** Linear RGBA, 4 floats a vertex (or RGB, 3 a vertex, given alpha 1). Drawn with a `vertexColors` material. */
	readonly colors?: ArrayLike<number>;
	/**
	 * Lines: each point's distance along the line, which dashes are laid out by (as Three.js's
	 * `computeLineDistances()` gives). Without them, dashed lines measure their segments in order.
	 */
	readonly lineDistances?: ArrayLike<number>;
}

/** How `lineGeometry` joins its points, as Three.js's `LineSegments`, `Line` and `LineLoop` do. */
export type LineMode = 'segments' | 'strip' | 'loop';

const rgba = (colors: ArrayLike<number> | undefined, count: number): Float32Array | undefined => {
	if (!colors) return undefined;
	if (colors.length === count * 4) return Float32Array.from(colors);
	const out = new Float32Array(count * 4).fill(1);
	for (let i = 0; i < count; i++) out.set([colors[i * 3]!, colors[i * 3 + 1]!, colors[i * 3 + 2]!], i * 4);
	return out;
};
const indexArray = (n: number, vertices: number): Uint16Array | Uint32Array => (vertices > 65535 ? new Uint32Array(n) : new Uint16Array(n));

/** The segment indices of `count` points joined as `mode` joins them: pairs, a strip, or a closed loop. */
export function lineIndices(count: number, mode: LineMode = 'segments'): Uint16Array | Uint32Array {
	if (mode === 'segments') {
		const out = indexArray(count - (count % 2), count);
		for (let i = 0; i < out.length; i++) out[i] = i;
		return out;
	}
	const segments = count < 2 ? 0 : mode === 'loop' ? count : count - 1;
	const out = indexArray(segments * 2, count);
	for (let i = 0; i < segments; i++) {
		out[i * 2] = i;
		out[i * 2 + 1] = (i + 1) % count;
	}
	return out;
}

/** Line geometry through `positions` (3 floats a point), joined as `mode` says (default: separate segments). */
export function lineGeometry(positions: ArrayLike<number>, mode: LineMode = 'segments', options: PrimitiveGeometryOptions = {}): GeometryData {
	const pos = Float32Array.from(positions);
	const count = Math.floor(pos.length / 3);
	const colors = rgba(options.colors, count);
	const ld = options.lineDistances;
	return {
		positions: pos,
		normals: new Float32Array(count * 3),
		indices: lineIndices(count, mode),
		topology: 'lines',
		bounds: computeAABBFromPositions(pos),
		...(colors ? { colors } : {}),
		...(ld ? { lineDistances: Float32Array.from(ld) } : {}),
	};
}

/** Point geometry: one point at each of `positions` (3 floats a point). */
export function pointsGeometry(positions: ArrayLike<number>, options: PrimitiveGeometryOptions = {}): GeometryData {
	usePrimitives();
	const pos = Float32Array.from(positions);
	const count = Math.floor(pos.length / 3);
	const indices = indexArray(count, count);
	for (let i = 0; i < count; i++) indices[i] = i;
	const colors = rgba(options.colors, count);
	return { positions: pos, normals: new Float32Array(count * 3), indices, topology: 'points', bounds: computeAABBFromPositions(pos), ...(colors ? { colors } : {}) };
}

/**
 * A sprite's quad: 1 × 1 in its XY plane, with `center` (in UV units, default `[0.5, 0.5]`, as Three.js's
 * `Sprite.center`) at the mesh's origin, which it turns about. UV `(0, 0)` is its top left, the image's first row.
 * Size it with the mesh's X and Y scale.
 */
export function spriteGeometry(center: readonly [number, number] = [0.5, 0.5]): GeometryData {
	usePrimitives();
	const [cx, cy] = center;
	const x0 = 0 - cx, x1 = 1 - cx, y0 = 0 - cy, y1 = 1 - cy;
	const positions = new Float32Array([x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y1, 0]);
	return {
		positions,
		normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
		uvs: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]),
		indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
		topology: 'sprite',
		bounds: computeAABBFromPositions(positions),
	};
}

/** Options of `pointsMaterial`, `spriteMaterial` and `lineMaterial`: an unlit material's, with their size, rotation and line width. */
export type PrimitiveMaterialInput = BaseMaterialInput & ClassicEnvInput & Partial<Pick<MaterialData, 'pointSize' | 'sizeAttenuation' | 'rotation'>>;

/** An unlit material for points (Three.js `PointsMaterial`): `pointSize` pixels wide (default 1), shrinking with distance. */
export function pointsMaterial(options: PrimitiveMaterialInput = {}): MaterialData {
	usePrimitives();
	return unlitMaterial(options);
}

/** An unlit material for sprites (Three.js `SpriteMaterial`), blended by default as Three.js's is (`transparent: true`). */
export function spriteMaterial(options: PrimitiveMaterialInput = {}): MaterialData {
	usePrimitives();
	return unlitMaterial({ alphaMode: 'blend', ...options });
}

/**
 * An unlit material for lines (Three.js `LineBasicMaterial`, `LineDashedMaterial`, and `LineMaterial` for wide
 * ones): `lineWidth` pixels wide (default 1), or world units with `worldUnits`; dashed with `dashSize` and
 * `gapSize`. Lines wider than a pixel are quads with round ends.
 */
export function lineMaterial(options: PrimitiveMaterialInput = {}): MaterialData {
	if ((options.lineWidth ?? 1) !== 1 || options.worldUnits || (options.dashSize ?? 0) > 0) useWideLines();
	return unlitMaterial(options);
}
