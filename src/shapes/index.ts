// Basic shapes: plane, disc, cylinder, cone, torus, capsule, and any profile turned round an axis. Each is a function
// of its own, so an app carries only the ones it calls. Images show upright on all of them: UV (0, 0) is the top left,
// a texture's first row. Sizes, axes and argument order follow Three.js's shapes of the same name.
import type { GeometryData } from '../core/index.ts';
import { computeAABBFromPositions } from '../math/index.ts';

/** One circle of a surface of revolution: radius, height, the normal's outward and upward parts, and the V coordinate. */
type Ring = readonly [r: number, y: number, nr: number, ny: number, v: number];

const TAU = Math.PI * 2;
const count = (n: number, least: number): number => Math.max(least, Math.floor(n) || 0);

const finish = (positions: number[], normals: number[], uvs: number[], indices: number[]): GeometryData => {
	const pos = new Float32Array(positions);
	return {
		positions: pos,
		normals: new Float32Array(normals),
		uvs: new Float32Array(uvs),
		indices: positions.length / 3 > 65535 ? new Uint32Array(indices) : new Uint16Array(indices),
		bounds: computeAABBFromPositions(pos),
	};
};

/**
 * Turns `strips` (each a run of rings from top to bottom, joined smoothly; strips meet at hard edges) round the Y axis,
 * or, with `faceZ`, round the Z axis. The strips numbered in `caps` are flat ends, with the image laid straight across.
 */
function revolve(strips: readonly (readonly Ring[])[], segs: number, arc = TAU, faceZ = false, caps: readonly number[] = []): GeometryData {
	const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
	const put = (out: number[], x: number, y: number, z: number): void => void (faceZ ? out.push(x, -z, y) : out.push(x, y, z));
	strips.forEach((rings, s) => {
		const cap = caps.includes(s);
		const rim = Math.max(...rings.map((ring) => ring[0])) || 1;
		rings.forEach(([r, y, nr, ny, v], j) => {
			const first = positions.length / 3;
			for (let i = 0; i <= segs; i++) {
				// On the axis, each triangle has a tip of its own, halfway round it, so cones shade evenly up to the point.
				const u = (r === 0 ? i + 0.5 : i) / segs;
				// A full turn ends exactly where it began, so the seam has no gap.
				const a = (arc === TAU && i === segs && r !== 0 ? 0 : u) * arc;
				const sin = Math.sin(a), cos = Math.cos(a);
				put(positions, r * sin, y, r * cos);
				put(normals, nr * sin, ny, nr * cos);
				if (cap) uvs.push(0.5 + (r * sin) / rim / 2, 0.5 + ((ny < 0 ? -1 : 1) * r * cos) / rim / 2);
				else uvs.push(u, v);
			}
			const next = rings[j + 1];
			// The last ring, or a band with no area (a capsule of height 0, a profile that runs along the axis).
			if (!next || (r === next[0] && (r === 0 || y === next[1]))) return;
			for (let i = 0; i < segs; i++) {
				const a = first + i, b = a + segs + 1;
				if (r === 0) indices.push(a, b, b + 1);
				else if (next[0] === 0) indices.push(a, b, a + 1);
				else indices.push(a, b, a + 1, b, b + 1, a + 1);
			}
		});
	});
	return finish(positions, normals, uvs, indices);
}

/** A flat rectangle in the XY plane, facing +Z, centered on the origin. Turn it by −90° about X to lay it down as a floor. */
export function createPlaneGeometry(width = 1, height = 1, widthSegs = 1, heightSegs = 1): GeometryData {
	const w = count(widthSegs, 1), h = count(heightSegs, 1);
	const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
	for (let j = 0; j <= h; j++) {
		for (let i = 0; i <= w; i++) {
			positions.push((i / w - 0.5) * width, (0.5 - j / h) * height, 0);
			normals.push(0, 0, 1);
			uvs.push(i / w, j / h);
			if (i === w || j === h) continue;
			const a = j * (w + 1) + i, b = a + w + 1;
			indices.push(a, b, a + 1, b, b + 1, a + 1);
		}
	}
	return finish(positions, normals, uvs, indices);
}

/** A flat disc in the XY plane, facing +Z, with a round hole when `innerRadius` is above 0 (Three.js's circle and ring). */
export function createDiscGeometry(radius = 1, innerRadius = 0, segs = 48): GeometryData {
	return revolve([[[innerRadius, 0, 0, 1, 0], [radius, 0, 0, 1, 1]]], count(segs, 3), TAU, true, [0]);
}

/** A cylinder round the Y axis, centered on the origin; radii that differ make a truncated cone. `openEnded` leaves its ends off. */
export function createCylinderGeometry(radiusTop = 1, radiusBottom = 1, height = 1, radialSegs = 32, heightSegs = 1, openEnded = false): GeometryData {
	const h = height / 2, rows = count(heightSegs, 1);
	const slope = radiusBottom - radiusTop, len = Math.hypot(height, slope) || 1;
	const side = Array.from({ length: rows + 1 }, (_, j): Ring => [j === rows ? radiusBottom : radiusTop + (slope * j) / rows, h - (height * j) / rows, height / len, slope / len, j / rows]);
	const strips: Ring[][] = [side], caps: number[] = [];
	const end = (...rings: Ring[]): void => void caps.push(strips.push(rings) - 1);
	if (!openEnded && radiusTop > 0) end([0, h, 0, 1, 0], [radiusTop, h, 0, 1, 1]);
	if (!openEnded && radiusBottom > 0) end([radiusBottom, -h, 0, -1, 0], [0, -h, 0, -1, 1]);
	return revolve(strips, count(radialSegs, 3), TAU, false, caps);
}

/** A cone round the Y axis, its tip up, centered on the origin. `openEnded` leaves its base off. */
export function createConeGeometry(radius = 1, height = 1, radialSegs = 32, heightSegs = 1, openEnded = false): GeometryData {
	return createCylinderGeometry(0, radius, height, radialSegs, heightSegs, openEnded);
}

/** A ring-shaped tube round the Z axis: `radius` to the middle of the tube, which is `tube` in radius. */
export function createTorusGeometry(radius = 1, tube = 0.4, radialSegs = 16, tubularSegs = 64): GeometryData {
	const n = count(radialSegs, 3);
	const rings = Array.from({ length: n + 1 }, (_, j): Ring => {
		// From the inside of the ring over its front and round the back; the last ring is the first, exactly.
		const a = ((j % n) / n) * TAU, out = -Math.cos(a), up = Math.sin(a);
		return [radius + tube * out, tube * up, out, up, j / n];
	});
	return revolve([rings], count(tubularSegs, 3), TAU, true);
}

/** A cylinder with round ends, round the Y axis. `height` is the straight part's: the whole is `height + 2 × radius` tall. */
export function createCapsuleGeometry(radius = 0.5, height = 1, capSegs = 8, radialSegs = 32): GeometryData {
	const n = count(capSegs, 1), total = Math.PI * radius + height || 1;
	const rings: Ring[] = [];
	for (const end of [0, 1]) {
		for (let j = 0; j <= n; j++) {
			// V follows the length along the surface, so an image isn't squashed at the ends.
			const a = ((end + j / n) * Math.PI) / 2;
			const nr = end + j / n === 2 ? 0 : Math.sin(a), ny = Math.cos(a);
			rings.push([radius * nr, radius * ny + (end ? -height : height) / 2, nr, ny, (radius * a + end * height) / total]);
		}
	}
	return revolve([rings], count(radialSegs, 3));
}

/**
 * Turns a profile round the Y axis: a vase, a bottle, a wheel. `points` are `[radius, height]` pairs, in either
 * direction; the side facing away from the solid is the outside. Corners sharper than `crease` radians (default 30°)
 * stay hard edges and gentler ones are smoothed (Three.js's `LatheGeometry` smooths them all). `arc` turns it only
 * part of the way round.
 */
export function createLatheGeometry(points: readonly (readonly [radius: number, height: number])[], segs = 48, arc = TAU, crease = Math.PI / 6): GeometryData {
	// Radii a rounding error from the axis are on it. Repeated points have no direction, so they are left out.
	let line = points.map(([r, y]) => [Math.abs(r) < 1e-9 ? 0 : r, y] as const).filter(([r, y], i, all) => i === 0 || r !== all[i - 1]![0] || y !== all[i - 1]![1]);
	// The volume it encloses is negative when the profile runs downward on the outside, as `revolve` wants it.
	let volume = 0;
	for (let i = 1; i < line.length; i++) {
		const [r0, y0] = line[i - 1]!, [r1, y1] = line[i]!;
		volume += (r0 * r0 + r0 * r1 + r1 * r1) * (y1 - y0);
	}
	if (volume > 0) line = line.reverse();
	const parts = line.slice(1).map(([r, y], i) => {
		const dr = r - line[i]![0], dy = y - line[i]![1], len = Math.hypot(dr, dy);
		return { nr: -dy / len, ny: dr / len, len };
	});
	const total = parts.reduce((sum, p) => sum + p.len, 0) || 1;
	const closed = line.length > 3 && line[0]![0] === line[line.length - 1]![0] && line[0]![1] === line[line.length - 1]![1];
	const strips: Ring[][] = [];
	let at = 0;
	/** The normal where parts `i` and `j` meet: shared when they bend gently, otherwise part `own`'s. */
	const normal = (i: number, j: number, own: number): [number, number, boolean] => {
		const wrap = (k: number) => (closed ? parts[(k + parts.length) % parts.length] : parts[k]);
		const a = wrap(i), b = wrap(j), o = parts[own]!;
		if (!a || !b || a.nr * b.nr + a.ny * b.ny < Math.cos(crease)) return [o.nr, o.ny, false];
		const x = a.nr + b.nr, y = a.ny + b.ny, len = Math.hypot(x, y);
		return [x / len, y / len, true];
	};
	parts.forEach((p, i) => {
		const [r0, y0] = line[i]!, [r1, y1] = line[i + 1]!;
		const [nr, ny, smooth] = normal(i - 1, i, i);
		if (i === 0 || !smooth) strips.push([[r0, y0, nr, ny, at / total]]);
		at += p.len;
		const [mr, my] = normal(i, i + 1, i);
		strips[strips.length - 1]!.push([r1, y1, mr, my, at / total]);
	});
	return revolve(strips, count(segs, 3), arc);
}
