import {
	createMat4,
	invertMat4,
	multiplyMat4,
	transformDirection,
	transformPoint,
	type Ray,
	type Vec3,
} from '../math/index.ts';
import type { GeometryData, SceneNode } from '../core/index.ts';

export interface RaycastHit {
	node: SceneNode | null;
	/** The hit triangle (of a sprite's quad, too); -1 for a line or point. */
	triangleIndex: number;
	/** World distance from the ray's origin to the hit; for a line or point, to the ray's point nearest it. */
	distance: number;
	/** The hit point: on the triangle; for a line, the segment's point nearest the ray; for a point, the ray's nearest the point. */
	point: Vec3;
	/** Barycentric coordinates on the triangle; for a line, `u` is how far along the segment `point` is (0 to 1); for a sprite, its UV. */
	u: number;
	v: number;
	/** Index of the hit instance for instanced meshes; -1 otherwise. */
	instanceIndex?: number;
	/** What was hit, as the geometry's `topology` names it. */
	primitive?: 'triangle' | 'line' | 'point' | 'sprite';
	/**
	 * A line: its segment's first vertex (Three.js's `index` for a `Line`, `LineLoop` or `LineSegments` without an index
	 * list); a point: its vertex. -1 otherwise.
	 */
	index?: number;
	/** A point: how far it is from the ray, in world units. */
	distanceToRay?: number;
}

const LEAF_CAPACITY = 4;
const SAH_BINS = 8;
const _invWorld = createMat4();
const _localOrigin: Vec3 = [0, 0, 0];
const _localDir: Vec3 = [0, 0, 0];
const _worldHit: Vec3 = [0, 0, 0];
const _instWorld = createMat4();
const _instLocal = createMat4();
const _localPoint: Vec3 = [0, 0, 0];
const _onRay: Vec3 = [0, 0, 0];
const _grow: Vec3 = [0, 0, 0];

/** Each segment's ends' distances along the line: the geometry's `lineDistances`, or its segments' lengths summed in order, as dashed lines draw them. */
const _lineDistances = new WeakMap<GeometryData, Float32Array>();
function lineDistances(g: GeometryData): Float32Array {
	let d = _lineDistances.get(g);
	if (!d) {
		const idx = g.indices, P = g.positions, given = g.lineDistances;
		d = new Float32Array(idx.length - (idx.length % 2));
		for (let i = 0, acc = 0; i < d.length; i += 2) {
			const a = idx[i]!, b = idx[i + 1]!;
			const len = Math.hypot(P[b * 3]! - P[a * 3]!, P[b * 3 + 1]! - P[a * 3 + 1]!, P[b * 3 + 2]! - P[a * 3 + 2]!);
			if (given) (d[i] = given[a]!), (d[i + 1] = given[b]!);
			else (d[i] = acc), (d[i + 1] = acc += len);
		}
		_lineDistances.set(g, d);
	}
	return d;
}
/** Whether a dashed line draws a dash `along` (0 to 1) segment `segment`, as its shader decides. */
const dashAt = (g: GeometryData, m: { readonly dashSize?: number; readonly gapSize?: number; readonly dashScale?: number; readonly dashOffset?: number }) => {
	const d = lineDistances(g), dash = m.dashSize!, total = dash + (m.gapSize ?? 1);
	return (segment: number, along: number): boolean => {
		const at = (d[segment * 2]! + (d[segment * 2 + 1]! - d[segment * 2]!) * along) * (m.dashScale ?? 1) + (m.dashOffset ?? 0);
		return at - total * Math.floor(at / total) <= dash;
	};
};
const _spriteCorners = new Float32Array(12);
const _camInv = createMat4();

const _uv = [0, 0];
/**
 * Möller–Trumbore: how far along the ray (in units of its direction) it crosses the triangle whose corners start at
 * offsets `a`, `b` and `c` of `p`, either side, or −1. The crossing's barycentric coordinates go in `_uv`.
 */
function triangleHit(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, p: ArrayLike<number>, a: number, b: number, c: number): number {
	const v0x = p[a]!, v0y = p[a + 1]!, v0z = p[a + 2]!;
	const e1x = p[b]! - v0x, e1y = p[b + 1]! - v0y, e1z = p[b + 2]! - v0z;
	const e2x = p[c]! - v0x, e2y = p[c + 1]! - v0y, e2z = p[c + 2]! - v0z;
	const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x;
	const det = e1x * hx + e1y * hy + e1z * hz;
	if (det > -1e-9 && det < 1e-9) return -1;
	const f = 1 / det;
	const sx = ox - v0x, sy = oy - v0y, sz = oz - v0z;
	const u = f * (sx * hx + sy * hy + sz * hz);
	if (u < 0 || u > 1) return -1;
	const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
	const v = f * (dx * qx + dy * qy + dz * qz);
	if (v < 0 || u + v > 1) return -1;
	_uv[0] = u;
	_uv[1] = v;
	return f * (e2x * qx + e2y * qy + e2z * qz);
}

/** Indices to one primitive of a geometry's `topology`: 3 a triangle (and sprite), 2 a line, 1 a point. */
const indicesPer = (g: GeometryData): number => (g.topology === 'lines' ? 2 : g.topology === 'points' ? 1 : 3);

/**
 * Flat-typed-array binned Surface Area Heuristic (SAH) Bounding Volume Hierarchy.
 * Zero per-node JS objects — compact `Float32Array` bounds + `Int32Array` metadata.
 *
 * Node layout (`_bounds`, 6 floats/node): `[minX, minY, minZ, maxX, maxY, maxZ]`
 * Meta layout (`_meta`, 4 ints/node):
 *   - Internal: `[leftChild, rightChild, 0, 0]` (`count === 0`)
 *   - Leaf:     `[firstTriOffset, 0, triCount, axis]` (`count > 0`)
 */
export class MeshBVH {
	/** Primitives the tree holds: triangles, or the lines or points of a geometry with that `topology`. */
	readonly triangleCount: number;
	private readonly _per: number;
	readonly nodeCount: number;
	private readonly _positions: Float32Array;
	private readonly _indices: Uint16Array | Uint32Array;
	private readonly _triOrder: Int32Array;
	private readonly _bounds: Float32Array;
	private readonly _meta: Int32Array;
	private readonly _stack = new Int32Array(64);

	constructor(geometry: GeometryData) {
		this._positions = geometry.positions;
		this._indices = geometry.indices;
		const per = indicesPer(geometry);
		this._per = per;
		const triCount = Math.floor(geometry.indices.length / per);
		this.triangleCount = triCount;

		const triOrder = new Int32Array(triCount);
		const triMinX = new Float32Array(triCount);
		const triMinY = new Float32Array(triCount);
		const triMinZ = new Float32Array(triCount);
		const triMaxX = new Float32Array(triCount);
		const triMaxY = new Float32Array(triCount);
		const triMaxZ = new Float32Array(triCount);
		const centX = new Float32Array(triCount);
		const centY = new Float32Array(triCount);
		const centZ = new Float32Array(triCount);

		const pos = geometry.positions;
		const idx = geometry.indices;
		for (let t = 0; t < triCount; t++) {
			triOrder[t] = t;
			// A line's or point's last corners repeat its first.
			const i0 = idx[t * per]! * 3;
			const i1 = idx[t * per + (per > 1 ? 1 : 0)]! * 3;
			const i2 = idx[t * per + (per > 2 ? 2 : 0)]! * 3;
			const ax = pos[i0]!, ay = pos[i0 + 1]!, az = pos[i0 + 2]!;
			const bx = pos[i1]!, by = pos[i1 + 1]!, bz = pos[i1 + 2]!;
			const cx = pos[i2]!, cy = pos[i2 + 1]!, cz = pos[i2 + 2]!;
			const mnX = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx);
			const mnY = ay < by ? (ay < cy ? ay : cy) : (by < cy ? by : cy);
			const mnZ = az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz);
			const mxX = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx);
			const mxY = ay > by ? (ay > cy ? ay : cy) : (by > cy ? by : cy);
			const mxZ = az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz);
			triMinX[t] = mnX; triMinY[t] = mnY; triMinZ[t] = mnZ;
			triMaxX[t] = mxX; triMaxY[t] = mxY; triMaxZ[t] = mxZ;
			centX[t] = (mnX + mxX) * 0.5;
			centY[t] = (mnY + mxY) * 0.5;
			centZ[t] = (mnZ + mxZ) * 0.5;
		}

		const maxNodes = Math.max(1, triCount * 2);
		const bounds = new Float32Array(maxNodes * 6);
		const meta = new Int32Array(maxNodes * 4);
		let nextNode = 0;

		const binCount = new Int32Array(SAH_BINS);
		const binMinX = new Float32Array(SAH_BINS);
		const binMinY = new Float32Array(SAH_BINS);
		const binMinZ = new Float32Array(SAH_BINS);
		const binMaxX = new Float32Array(SAH_BINS);
		const binMaxY = new Float32Array(SAH_BINS);
		const binMaxZ = new Float32Array(SAH_BINS);

		const surfaceArea = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number => {
			const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
			return dx * dy + dy * dz + dz * dx;
		};

		const build = (start: number, count: number): number => {
			const nodeId = nextNode++;
			let mnX = Infinity, mnY = Infinity, mnZ = Infinity;
			let mxX = -Infinity, mxY = -Infinity, mxZ = -Infinity;
			let cMnX = Infinity, cMnY = Infinity, cMnZ = Infinity;
			let cMxX = -Infinity, cMxY = -Infinity, cMxZ = -Infinity;

			for (let i = start; i < start + count; i++) {
				const t = triOrder[i]!;
				if (triMinX[t]! < mnX) mnX = triMinX[t]!;
				if (triMinY[t]! < mnY) mnY = triMinY[t]!;
				if (triMinZ[t]! < mnZ) mnZ = triMinZ[t]!;
				if (triMaxX[t]! > mxX) mxX = triMaxX[t]!;
				if (triMaxY[t]! > mxY) mxY = triMaxY[t]!;
				if (triMaxZ[t]! > mxZ) mxZ = triMaxZ[t]!;

				const cx = centX[t]!, cy = centY[t]!, cz = centZ[t]!;
				if (cx < cMnX) cMnX = cx; if (cx > cMxX) cMxX = cx;
				if (cy < cMnY) cMnY = cy; if (cy > cMxY) cMxY = cy;
				if (cz < cMnZ) cMnZ = cz; if (cz > cMxZ) cMxZ = cz;
			}

			const bo = nodeId * 6;
			bounds[bo] = mnX; bounds[bo + 1] = mnY; bounds[bo + 2] = mnZ;
			bounds[bo + 3] = mxX; bounds[bo + 4] = mxY; bounds[bo + 5] = mxZ;

			const mo = nodeId * 4;
			if (count <= LEAF_CAPACITY) {
				meta[mo] = start;
				meta[mo + 2] = count;
				return nodeId;
			}

			// Choose axis with widest centroid extent and run binned SAH split
			const extX = cMxX - cMnX;
			const extY = cMxY - cMnY;
			const extZ = cMxZ - cMnZ;
			const axis = extX >= extY && extX >= extZ ? 0 : extY >= extZ ? 1 : 2;
			const cArr = axis === 0 ? centX : axis === 1 ? centY : centZ;
			const cMin = axis === 0 ? cMnX : axis === 1 ? cMnY : cMnZ;
			const cSpan = axis === 0 ? extX : axis === 1 ? extY : extZ;

			if (cSpan < 1e-7) {
				meta[mo] = start;
				meta[mo + 2] = count;
				return nodeId;
			}

			binCount.fill(0);
			binMinX.fill(Infinity); binMinY.fill(Infinity); binMinZ.fill(Infinity);
			binMaxX.fill(-Infinity); binMaxY.fill(-Infinity); binMaxZ.fill(-Infinity);
			const scale = SAH_BINS / cSpan;
			for (let i = start; i < start + count; i++) {
				const t = triOrder[i]!;
				let b = Math.floor((cArr[t]! - cMin) * scale);
				if (b >= SAH_BINS) b = SAH_BINS - 1;
				if (b < 0) b = 0;
				binCount[b] = binCount[b]! + 1;
				if (triMinX[t]! < binMinX[b]!) binMinX[b] = triMinX[t]!;
				if (triMinY[t]! < binMinY[b]!) binMinY[b] = triMinY[t]!;
				if (triMinZ[t]! < binMinZ[b]!) binMinZ[b] = triMinZ[t]!;
				if (triMaxX[t]! > binMaxX[b]!) binMaxX[b] = triMaxX[t]!;
				if (triMaxY[t]! > binMaxY[b]!) binMaxY[b] = triMaxY[t]!;
				if (triMaxZ[t]! > binMaxZ[b]!) binMaxZ[b] = triMaxZ[t]!;
			}

			let bestCost = Infinity;
			let bestBin = -1;
			for (let split = 1; split < SAH_BINS; split++) {
				let lCnt = 0, rCnt = 0;
				let l0 = Infinity, l1 = Infinity, l2 = Infinity, l3 = -Infinity, l4 = -Infinity, l5 = -Infinity;
				let r0 = Infinity, r1 = Infinity, r2 = Infinity, r3 = -Infinity, r4 = -Infinity, r5 = -Infinity;
				for (let b = 0; b < split; b++) {
					if (binCount[b]! === 0) continue;
					lCnt += binCount[b]!;
					if (binMinX[b]! < l0) l0 = binMinX[b]!;
					if (binMinY[b]! < l1) l1 = binMinY[b]!;
					if (binMinZ[b]! < l2) l2 = binMinZ[b]!;
					if (binMaxX[b]! > l3) l3 = binMaxX[b]!;
					if (binMaxY[b]! > l4) l4 = binMaxY[b]!;
					if (binMaxZ[b]! > l5) l5 = binMaxZ[b]!;
				}
				for (let b = split; b < SAH_BINS; b++) {
					if (binCount[b]! === 0) continue;
					rCnt += binCount[b]!;
					if (binMinX[b]! < r0) r0 = binMinX[b]!;
					if (binMinY[b]! < r1) r1 = binMinY[b]!;
					if (binMinZ[b]! < r2) r2 = binMinZ[b]!;
					if (binMaxX[b]! > r3) r3 = binMaxX[b]!;
					if (binMaxY[b]! > r4) r4 = binMaxY[b]!;
					if (binMaxZ[b]! > r5) r5 = binMaxZ[b]!;
				}
				if (lCnt === 0 || rCnt === 0) continue;
				const cost = lCnt * surfaceArea(l0, l1, l2, l3, l4, l5) + rCnt * surfaceArea(r0, r1, r2, r3, r4, r5);
				if (cost < bestCost) {
					bestCost = cost;
					bestBin = split;
				}
			}

			// Partition in-place
			let mid = start;
			if (bestBin === -1) {
				mid = start + (count >> 1);
			} else {
				const splitPos = cMin + (bestBin / SAH_BINS) * cSpan;
				let i = start;
				let j = start + count - 1;
				while (i <= j) {
					if (cArr[triOrder[i]!]! < splitPos) {
						i++;
					} else {
						const tmp = triOrder[i]!;
						triOrder[i] = triOrder[j]!;
						triOrder[j] = tmp;
						j--;
					}
				}
				mid = i === start || i === start + count ? start + (count >> 1) : i;
			}

			const left = build(start, mid - start);
			const right = build(mid, start + count - mid);
			meta[mo] = left;
			meta[mo + 1] = right;
			meta[mo + 2] = 0;
			meta[mo + 3] = axis;
			return nodeId;
		};

		if (triCount > 0) build(0, triCount);
		this.nodeCount = nextNode;
		this._triOrder = triOrder;
		this._bounds = bounds.subarray(0, Math.max(1, nextNode) * 6);
		this._meta = meta.subarray(0, Math.max(1, nextNode) * 4);
	}

	/**
	 * Allocation-free O(log n) nearest line or point (by the geometry's `topology`) within `threshold` of a ray, in
	 * local space: the one whose nearest point on the ray comes first. Fills `outHit`'s `distance` (along the ray),
	 * `point`, `index` and, for a line, `u`; `_localPoint` gets a hit point's position. With `grow`, the threshold at
	 * a line's or point's position p grows by `max(0, grow · p)`: as a line a number of pixels wide is, with depth.
	 * With `accept`, a line is hit only where it says so (`segment` numbers the segments in order, `along` runs
	 * from 0 at its start to 1 at its end): where a dashed line has a dash.
	 */
	raycastLocalNear(
		ox: number, oy: number, oz: number,
		dx: number, dy: number, dz: number,
		threshold: number,
		maxDist: number,
		outHit: RaycastHit,
		grow?: Readonly<Vec3>,
		accept?: (segment: number, along: number) => boolean,
	): boolean {
		if (this.triangleCount === 0 || this._per === 3) return false;
		const invX = 1 / (dx === 0 ? 1e-20 : dx);
		const invY = 1 / (dy === 0 ? 1e-20 : dy);
		const invZ = 1 / (dz === 0 ? 1e-20 : dz);
		const { _bounds: bounds, _meta: meta, _triOrder: order, _positions: pos, _indices: idx, _stack: stack } = this;
		const lines = this._per === 2;
		const gx = grow?.[0] ?? 0, gy = grow?.[1] ?? 0, gz = grow?.[2] ?? 0;
		let sp = 0;
		stack[sp++] = 0;
		let closest = maxDist;
		let hitAny = false;
		while (sp > 0) {
			const nodeId = stack[--sp]!;
			const bo = nodeId * 6;
			// The node's box, grown by the threshold (its largest in the box): a ray within it of a primitive passes through.
			const r = grow
				? threshold + Math.max(0, Math.max(gx * bounds[bo]!, gx * bounds[bo + 3]!) + Math.max(gy * bounds[bo + 1]!, gy * bounds[bo + 4]!) + Math.max(gz * bounds[bo + 2]!, gz * bounds[bo + 5]!))
				: threshold;
			const tx1 = (bounds[bo]! - r - ox) * invX, tx2 = (bounds[bo + 3]! + r - ox) * invX;
			const ty1 = (bounds[bo + 1]! - r - oy) * invY, ty2 = (bounds[bo + 4]! + r - oy) * invY;
			const tz1 = (bounds[bo + 2]! - r - oz) * invZ, tz2 = (bounds[bo + 5]! + r - oz) * invZ;
			const tmin = Math.max(Math.min(tx1, tx2), Math.min(ty1, ty2), Math.min(tz1, tz2));
			const tmax = Math.min(Math.max(tx1, tx2), Math.max(ty1, ty2), Math.max(tz1, tz2));
			if (tmin > tmax || tmax < 0 || tmin > closest) continue;
			const mo = nodeId * 4;
			const count = meta[mo + 2]!;
			if (count === 0) {
				stack[sp++] = meta[mo + 1]!;
				stack[sp++] = meta[mo]!;
				continue;
			}
			for (let i = meta[mo]!; i < meta[mo]! + count; i++) {
				const t = order[i]!;
				const a = idx[t * this._per]! * 3;
				const ax = pos[a]!, ay = pos[a + 1]!, az = pos[a + 2]!;
				let s: number, sx: number, sy: number, sz: number, along = 0;
				if (lines) {
					// Nearest points of the ray (s ≥ 0) and the segment (along, 0 to 1), as Ericson's segment–segment test finds them.
					const b = idx[t * 2 + 1]! * 3;
					const ux = pos[b]! - ax, uy = pos[b + 1]! - ay, uz = pos[b + 2]! - az;
					const rx = ox - ax, ry = oy - ay, rz = oz - az;
					const e = ux * ux + uy * uy + uz * uz;
					const bd = dx * ux + dy * uy + dz * uz;
					const c = dx * rx + dy * ry + dz * rz;
					const f = ux * rx + uy * ry + uz * rz;
					if (e < 1e-20) s = Math.max(0, -c);
					else {
						const den = e - bd * bd;
						s = den > 1e-12 * e ? Math.max(0, (bd * f - c * e) / den) : 0;
						along = (bd * s + f) / e;
						if (along < 0) (along = 0), (s = Math.max(0, -c));
						else if (along > 1) (along = 1), (s = Math.max(0, bd - c));
					}
					sx = ax + ux * along; sy = ay + uy * along; sz = az + uz * along;
				} else {
					s = Math.max(0, (ax - ox) * dx + (ay - oy) * dy + (az - oz) * dz);
					sx = ax; sy = ay; sz = az;
				}
				const qx = ox + dx * s - sx, qy = oy + dy * s - sy, qz = oz + dz * s - sz;
				const dSq = qx * qx + qy * qy + qz * qz;
				const thr = threshold + Math.max(0, gx * sx + gy * sy + gz * sz);
				const thrSq = thr * thr;
				// As Three.js: a line within the threshold, a point closer than it.
				if ((lines ? dSq > thrSq : dSq >= thrSq) || s >= closest || (accept && !accept(t, along))) continue;
				closest = s;
				hitAny = true;
				outHit.distance = s;
				outHit.index = idx[t * this._per]!;
				outHit.u = along;
				outHit.v = 0;
				_localPoint[0] = sx; _localPoint[1] = sy; _localPoint[2] = sz;
				// Lines report the segment's point, points the ray's.
				const px = lines ? sx : ox + dx * s, py = lines ? sy : oy + dy * s, pz = lines ? sz : oz + dz * s;
				outHit.point[0] = px; outHit.point[1] = py; outHit.point[2] = pz;
			}
		}
		return hitAny;
	}

	/** Allocation-free O(log n) closest-hit raycast in local space. */
	raycastLocalFirst(
		ox: number, oy: number, oz: number,
		dx: number, dy: number, dz: number,
		maxDist: number,
		outHit: RaycastHit,
	): boolean {
		if (this.triangleCount === 0 || this._per !== 3) return false;
		const invX = 1 / (dx === 0 ? 1e-20 : dx);
		const invY = 1 / (dy === 0 ? 1e-20 : dy);
		const invZ = 1 / (dz === 0 ? 1e-20 : dz);
		const bounds = this._bounds;
		const meta = this._meta;
		const triOrder = this._triOrder;
		const pos = this._positions;
		const idx = this._indices;
		const stack = this._stack;

		let sp = 0;
		stack[sp++] = 0;
		let closest = maxDist;
		let hitAny = false;

		while (sp > 0) {
			const nodeId = stack[--sp]!;
			const bo = nodeId * 6;
			const tx1 = (bounds[bo]! - ox) * invX;
			const tx2 = (bounds[bo + 3]! - ox) * invX;
			let tmin = tx1 < tx2 ? tx1 : tx2;
			let tmax = tx1 > tx2 ? tx1 : tx2;

			const ty1 = (bounds[bo + 1]! - oy) * invY;
			const ty2 = (bounds[bo + 4]! - oy) * invY;
			const tymin = ty1 < ty2 ? ty1 : ty2;
			const tymax = ty1 > ty2 ? ty1 : ty2;
			if (tmin > tymax || tymin > tmax) continue;
			if (tymin > tmin) tmin = tymin;
			if (tymax < tmax) tmax = tymax;

			const tz1 = (bounds[bo + 2]! - oz) * invZ;
			const tz2 = (bounds[bo + 5]! - oz) * invZ;
			const tzmin = tz1 < tz2 ? tz1 : tz2;
			const tzmax = tz1 > tz2 ? tz1 : tz2;
			if (tmin > tzmax || tzmin > tmax) continue;
			if (tzmin > tmin) tmin = tzmin;
			if (tzmax < tmax) tmax = tzmax;
			if (tmax < 0 || tmin > closest) continue;

			const mo = nodeId * 4;
			const count = meta[mo + 2]!;
			if (count > 0) {
				const start = meta[mo]!;
				for (let i = start; i < start + count; i++) {
					const t = triOrder[i]!;
					const dist = triangleHit(ox, oy, oz, dx, dy, dz, pos, idx[t * 3]! * 3, idx[t * 3 + 1]! * 3, idx[t * 3 + 2]! * 3);
					if (dist > 1e-6 && dist < closest) {
						closest = dist;
						hitAny = true;
						outHit.triangleIndex = t;
						outHit.distance = dist;
						outHit.u = _uv[0]!;
						outHit.v = _uv[1]!;
						outHit.point[0] = ox + dx * dist;
						outHit.point[1] = oy + dy * dist;
						outHit.point[2] = oz + dz * dist;
					}
				}
			} else {
				stack[sp++] = meta[mo + 1]!;
				stack[sp++] = meta[mo]!;
			}
		}

		return hitAny;
	}
}

/**
 * Native BVH-accelerated Raycaster supporting 64-bit `bigint` layer masks and
 * automatic singular-matrix skipping. It hits triangles, lines, points and sprites (`GeometryData.topology`).
 */
export class Raycaster {
	layerMask = ~0n;
	/**
	 * How near the ray a line or point must pass to be hit, in world units (Three.js's `Raycaster.params.Line` and
	 * `.Points`, also 1 by default). As in Three.js it is divided by the mesh's largest scale, in its own space.
	 */
	readonly params = { line: { threshold: 1 }, points: { threshold: 1 } };
	/**
	 * The camera node sprites turn to face. Without one, sprites are not hit (Three.js asks for `Raycaster.camera` too).
	 */
	camera: SceneNode | null = null;
	/**
	 * The height in pixels of what `camera` draws into (the canvas's `height`). With it and `camera`, a line as
	 * wide as a number of pixels is hit within half that width of the ray, as drawn, past the threshold (Three.js
	 * picks its `Line2` so, from `LineMaterial.resolution`; its `Line` by the threshold alone, as ather3d does without it).
	 */
	viewportHeight = 0;
	private readonly _bvhCache = new WeakMap<GeometryData, MeshBVH>();

	/** True once a BVH has been built (and cached) for `geometry`; never triggers a build. */
	hasBVH(geometry: GeometryData): boolean {
		return this._bvhCache.has(geometry);
	}

	getOrBuildBVH(geometry: GeometryData): MeshBVH {
		let bvh = this._bvhCache.get(geometry);
		if (!bvh) {
			bvh = new MeshBVH(geometry);
			this._bvhCache.set(geometry, bvh);
		}
		return bvh;
	}

	raycastNodeFirst(node: SceneNode, ray: Ray, outHit: RaycastHit, maxDist = Infinity): boolean {
		let closest = maxDist;
		let hitAny = false;
		const localHit: RaycastHit = {
			node: null,
			triangleIndex: -1,
			distance: closest,
			point: [0, 0, 0],
			u: 0,
			v: 0,
		};
		const take = (n: SceneNode, worldDist: number, instanceIndex: number, primitive: NonNullable<RaycastHit['primitive']>): void => {
			closest = worldDist;
			hitAny = true;
			outHit.node = n;
			outHit.triangleIndex = primitive === 'line' || primitive === 'point' ? -1 : localHit.triangleIndex;
			outHit.distance = worldDist;
			outHit.point[0] = _worldHit[0];
			outHit.point[1] = _worldHit[1];
			outHit.point[2] = _worldHit[2];
			outHit.u = localHit.u;
			outHit.v = localHit.v;
			outHit.instanceIndex = instanceIndex;
			outHit.primitive = primitive;
			outHit.index = primitive === 'line' || primitive === 'point' ? localHit.index! : -1;
			if (primitive === 'point') outHit.distanceToRay = localHit.distanceToRay!;
			else delete outHit.distanceToRay;
		};

		const testMesh = (n: SceneNode, world: Float32Array, instanceIndex: number): void => {
			if (n.attachment?.kind !== 'mesh') return;
			const geometry = n.attachment.geometry.value;
			const topology = geometry.topology;
			if (topology === 'sprite') {
				if (this.camera && raycastSprite(geometry, instanceIndex < 0 ? n.attachment.material.value : { ...n.attachment.material.value, rotation: (n.attachment.material.value.rotation ?? 0) + Math.atan2(_instLocal[1]!, _instLocal[0]!) }, world, this.camera, ray, localHit) && localHit.distance < closest) {
					_worldHit[0] = localHit.point[0]; _worldHit[1] = localHit.point[1]; _worldHit[2] = localHit.point[2];
					take(n, localHit.distance, instanceIndex, 'sprite');
				}
				return;
			}
			if (!invertMat4(_invWorld, world)) return;
			transformPoint(_localOrigin, _invWorld, ray.origin);
			transformDirection(_localDir, _invWorld, ray.direction);
			const dirLen = Math.hypot(_localDir[0], _localDir[1], _localDir[2]);
			if (dirLen === 0) return;
			_localDir[0] /= dirLen;
			_localDir[1] /= dirLen;
			_localDir[2] /= dirLen;
			const bvh = this.getOrBuildBVH(geometry);
			const near = topology === 'lines' || topology === 'points';
			const len = (o: number): number => Math.hypot(world[o]!, world[o + 1]!, world[o + 2]!);
			// The threshold is in world units, so in the mesh's own space it is divided by its largest scale (as in Three.js).
			// Lines as wide as world units reach half their width further (as Three.js's Line2 is picked).
			const mat = n.attachment.material.value;
			let reach = topology === 'lines' ? this.params.line.threshold + (mat.worldUnits ? (mat.lineWidth ?? 1) / 2 : 0) : this.params.points.threshold;
			const scale = Math.max(len(0), len(4), len(8));
			const att = this.camera?.attachment;
			const cam = att?.kind === 'camera' ? att : undefined;
			// Lines a number of pixels wide: half that many pixels at their depth, in world units (∝ depth in perspective).
			const px = topology === 'lines' && !mat.worldUnits && cam && this.viewportHeight > 0 ? (mat.lineWidth ?? 1) / this.viewportHeight : 0;
			let grow: Vec3 | undefined;
			if (cam && px > 0) {
				const o = cam.ortho;
				if (o) reach += px * ('halfHeight' in o ? o.halfHeight : (o.top - o.bottom) / (2 * (o.zoom ?? 1)));
				else {
					// Depth along the camera's view axis (−Z), in the mesh's own space: f · p + depth of its origin.
					const k = (px * Math.tan(cam.fovRad / 2)) / scale;
					const c = this.camera!.worldMatrix;
					const fl = -1 / (Math.hypot(c[8]!, c[9]!, c[10]!) || 1);
					const fx = c[8]! * fl, fy = c[9]! * fl, fz = c[10]! * fl;
					grow = _grow;
					for (let j = 0; j < 3; j++) grow[j] = k * (world[j * 4]! * fx + world[j * 4 + 1]! * fy + world[j * 4 + 2]! * fz);
					reach += k * scale * ((world[12]! - c[12]!) * fx + (world[13]! - c[13]!) * fy + (world[14]! - c[14]!) * fz);
				}
			}
			const hit = near
				? bvh.raycastLocalNear(_localOrigin[0], _localOrigin[1], _localOrigin[2], _localDir[0], _localDir[1], _localDir[2], reach / scale, Infinity, localHit, grow, topology === 'lines' && (mat.dashSize ?? 0) > 0 ? dashAt(geometry, mat) : undefined)
				: bvh.raycastLocalFirst(_localOrigin[0], _localOrigin[1], _localOrigin[2], _localDir[0], _localDir[1], _localDir[2], Infinity, localHit);
			if (!hit) return;
			// The distance runs to the ray's point nearest the hit (for a triangle, the hit itself).
			const s = localHit.distance;
			for (let k = 0; k < 3; k++) _onRay[k] = _localOrigin[k]! + _localDir[k]! * s;
			transformPoint(_onRay, world, _onRay);
			const worldDist = Math.hypot(_onRay[0] - ray.origin[0], _onRay[1] - ray.origin[1], _onRay[2] - ray.origin[2]);
			if (worldDist >= closest) return;
			transformPoint(_worldHit, world, localHit.point);
			if (topology === 'points') {
				// How far the point is from the ray in world units (Three.js reports it in the mesh's own units).
				transformPoint(_localPoint, world, _localPoint);
				localHit.distanceToRay = Math.hypot(_localPoint[0] - _worldHit[0], _localPoint[1] - _worldHit[1], _localPoint[2] - _worldHit[2]);
			}
			take(n, worldDist, instanceIndex, topology === 'lines' ? 'line' : topology === 'points' ? 'point' : 'triangle');
		};

		const visit = (n: SceneNode): void => {
			if (!n.visible) return;
			if (n.attachment?.kind === 'mesh' && (n.layerMask & this.layerMask) !== 0n) {
				const { drawRange } = n.attachment, instances = n.attachment.placed?.() ?? n.attachment.instances;
				if (instances) {
					for (let k = 0, count = drawRange?.[0] ?? instances.length >> 4; k < count; k++) {
						_instLocal.set(instances.subarray(k * 16, k * 16 + 16));
						multiplyMat4(_instWorld, n.worldMatrix, _instLocal);
						testMesh(n, _instWorld, k);
					}
				} else {
					testMesh(n, n.worldMatrix, -1);
				}
			}
			for (let i = 0; i < n.children.length; i++) {
				visit(n.children[i]!);
			}
		};

		visit(node);
		return hitAny;
	}
}

/**
 * Hits a sprite's quad (`topology: 'sprite'`) as the renderer lays it out facing `camera`, both sides, in world
 * space (as Three.js's `Sprite.raycast`). Fills `outHit`'s `distance`, `point`, `triangleIndex` and UV (`u`, `v`).
 */
export function raycastSprite(
	geometry: GeometryData,
	material: { readonly rotation?: number; readonly sizeAttenuation?: boolean },
	world: Float32Array,
	camera: SceneNode,
	ray: Ray,
	outHit: RaycastHit,
): boolean {
	const cw = camera.worldMatrix;
	const cx = world[12]!, cy = world[13]!, cz = world[14]!;
	let sx = Math.hypot(world[0]!, world[1]!, world[2]!), sy = Math.hypot(world[4]!, world[5]!, world[6]!);
	const cam = camera.attachment?.kind === 'camera' ? camera.attachment : undefined;
	if (material.sizeAttenuation === false && cam && !cam.ortho && invertMat4(_camInv, cw)) {
		// Kept its size on screen: scaled by its depth in front of the camera.
		const depth = -(_camInv[2]! * cx + _camInv[6]! * cy + _camInv[10]! * cz + _camInv[14]!);
		sx *= depth;
		sy *= depth;
	}
	const norm = (o: number): number => Math.hypot(cw[o]!, cw[o + 1]!, cw[o + 2]!) || 1;
	const rn = norm(0), un = norm(4);
	const rot = material.rotation ?? 0, cs = Math.cos(rot), sn = Math.sin(rot);
	const pos = geometry.positions, idx = geometry.indices, uvs = geometry.uvs;
	let hit = false;
	let closest = Infinity;
	for (let t = 0; t + 2 < idx.length; t += 3) {
		for (let k = 0; k < 3; k++) {
			const v = idx[t + k]! * 3;
			const ax = pos[v]! * sx, ay = pos[v + 1]! * sy;
			const x = cs * ax - sn * ay, y = sn * ax + cs * ay;
			_spriteCorners[k * 3] = cx + (cw[0]! / rn) * x + (cw[4]! / un) * y;
			_spriteCorners[k * 3 + 1] = cy + (cw[1]! / rn) * x + (cw[5]! / un) * y;
			_spriteCorners[k * 3 + 2] = cz + (cw[2]! / rn) * x + (cw[6]! / un) * y;
		}
		const [ox, oy, oz] = ray.origin;
		const [dx, dy, dz] = ray.direction;
		const dl = Math.hypot(dx, dy, dz);
		const s = triangleHit(ox, oy, oz, dx, dy, dz, _spriteCorners, 0, 3, 6);
		const u = _uv[0]!, v = _uv[1]!;
		if (s <= 0 || s * dl >= closest) continue;
		closest = s * dl;
		hit = true;
		outHit.distance = closest;
		outHit.point[0] = ox + dx * s; outHit.point[1] = oy + dy * s; outHit.point[2] = oz + dz * s;
		outHit.triangleIndex = t / 3;
		const w = 1 - u - v;
		const uv = (k: number, o: number): number => (uvs ? uvs[idx[t + k]! * 2 + o]! : 0);
		outHit.u = w * uv(0, 0) + u * uv(1, 0) + v * uv(2, 0);
		outHit.v = w * uv(0, 1) + u * uv(1, 1) + v * uv(2, 1);
	}
	return hit;
}
