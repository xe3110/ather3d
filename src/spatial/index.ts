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
	triangleIndex: number;
	distance: number;
	point: Vec3;
	u: number;
	v: number;
	/** Index of the hit instance for instanced meshes; -1 otherwise. */
	instanceIndex?: number;
}

const LEAF_CAPACITY = 4;
const SAH_BINS = 8;
const _invWorld = createMat4();
const _localOrigin: Vec3 = [0, 0, 0];
const _localDir: Vec3 = [0, 0, 0];
const _worldHit: Vec3 = [0, 0, 0];
const _instWorld = createMat4();
const _instLocal = createMat4();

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
	readonly triangleCount: number;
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
		const triCount = Math.floor(geometry.indices.length / 3);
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
			const i0 = idx[t * 3]! * 3;
			const i1 = idx[t * 3 + 1]! * 3;
			const i2 = idx[t * 3 + 2]! * 3;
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

	/** Allocation-free O(log n) closest-hit raycast in local space. */
	raycastLocalFirst(
		ox: number, oy: number, oz: number,
		dx: number, dy: number, dz: number,
		maxDist: number,
		outHit: RaycastHit,
	): boolean {
		if (this.triangleCount === 0) return false;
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
					const i0 = idx[t * 3]! * 3;
					const i1 = idx[t * 3 + 1]! * 3;
					const i2 = idx[t * 3 + 2]! * 3;
					const v0x = pos[i0]!, v0y = pos[i0 + 1]!, v0z = pos[i0 + 2]!;
					const e1x = pos[i1]! - v0x, e1y = pos[i1 + 1]! - v0y, e1z = pos[i1 + 2]! - v0z;
					const e2x = pos[i2]! - v0x, e2y = pos[i2 + 1]! - v0y, e2z = pos[i2 + 2]! - v0z;

					// Möller–Trumbore
					const hx = dy * e2z - dz * e2y;
					const hy = dz * e2x - dx * e2z;
					const hz = dx * e2y - dy * e2x;
					const a = e1x * hx + e1y * hy + e1z * hz;
					if (a > -1e-9 && a < 1e-9) continue;

					const f = 1 / a;
					const sx = ox - v0x, sy = oy - v0y, sz = oz - v0z;
					const u = f * (sx * hx + sy * hy + sz * hz);
					if (u < 0 || u > 1) continue;

					const qx = sy * e1z - sz * e1y;
					const qy = sz * e1x - sx * e1z;
					const qz = sx * e1y - sy * e1x;
					const v = f * (dx * qx + dy * qy + dz * qz);
					if (v < 0 || u + v > 1) continue;

					const dist = f * (e2x * qx + e2y * qy + e2z * qz);
					if (dist > 1e-6 && dist < closest) {
						closest = dist;
						hitAny = true;
						outHit.triangleIndex = t;
						outHit.distance = dist;
						outHit.u = u;
						outHit.v = v;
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
 * automatic singular-matrix skipping.
 */
export class Raycaster {
	layerMask = ~0n;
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

		const testMesh = (n: SceneNode, world: Float32Array, instanceIndex: number): void => {
			if (n.attachment?.kind !== 'mesh') return;
			const geometry = n.attachment.geometry.value;
			if (invertMat4(_invWorld, world)) {
				transformPoint(_localOrigin, _invWorld, ray.origin);
				transformDirection(_localDir, _invWorld, ray.direction);
				const dirLen = Math.hypot(_localDir[0], _localDir[1], _localDir[2]);
				if (dirLen > 0) {
					_localDir[0] /= dirLen;
					_localDir[1] /= dirLen;
					_localDir[2] /= dirLen;
					const bvh = this.getOrBuildBVH(geometry);
					if (bvh.raycastLocalFirst(_localOrigin[0], _localOrigin[1], _localOrigin[2], _localDir[0], _localDir[1], _localDir[2], Infinity, localHit)) {
						transformPoint(_worldHit, world, localHit.point);
						const worldDist = Math.hypot(
							_worldHit[0] - ray.origin[0],
							_worldHit[1] - ray.origin[1],
							_worldHit[2] - ray.origin[2],
						);
						if (worldDist < closest) {
							closest = worldDist;
							hitAny = true;
							outHit.node = n;
							outHit.triangleIndex = localHit.triangleIndex;
							outHit.distance = worldDist;
							outHit.point[0] = _worldHit[0];
							outHit.point[1] = _worldHit[1];
							outHit.point[2] = _worldHit[2];
							outHit.u = localHit.u;
							outHit.v = localHit.v;
							outHit.instanceIndex = instanceIndex;
						}
					}
				}
			}
		};

		const visit = (n: SceneNode): void => {
			if (!n.visible) return;
			if (n.attachment?.kind === 'mesh' && (n.layerMask & this.layerMask) !== 0n) {
				const instances = n.attachment.instances;
				if (instances) {
					for (let k = 0; k * 16 + 16 <= instances.length; k++) {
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
