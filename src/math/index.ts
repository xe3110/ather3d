export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
export type Mat4 = Float32Array;

export interface AABB {
	min: Vec3;
	max: Vec3;
}

export interface Sphere {
	center: Vec3;
	radius: number;
}

export interface Ray {
	origin: Vec3;
	direction: Vec3;
}

export interface Plane {
	normal: Vec3;
	constant: number;
}

export function createMat4(): Mat4 {
	const m = new Float32Array(16);
	m[0] = 1;
	m[5] = 1;
	m[10] = 1;
	m[15] = 1;
	return m;
}

export function identityMat4(out: Mat4): Mat4 {
	out.fill(0);
	out[0] = 1;
	out[5] = 1;
	out[10] = 1;
	out[15] = 1;
	return out;
}

export function composeTRS(out: Mat4, p: Vec3, q: Quat, s: Vec3): Mat4 {
	// Not taken apart as arrays, which is slower: every node that moves comes through here.
	const qx = q[0], qy = q[1], qz = q[2], qw = q[3], sx = s[0], sy = s[1], sz = s[2];
	const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
	const xx = qx * x2, xy = qx * y2, xz = qx * z2;
	const yy = qy * y2, yz = qy * z2, zz = qz * z2;
	const wx = qw * x2, wy = qw * y2, wz = qw * z2;

	out[0] = (1 - (yy + zz)) * sx;
	out[1] = (xy + wz) * sx;
	out[2] = (xz - wy) * sx;
	out[3] = 0;

	out[4] = (xy - wz) * sy;
	out[5] = (1 - (xx + zz)) * sy;
	out[6] = (yz + wx) * sy;
	out[7] = 0;

	out[8] = (xz + wy) * sz;
	out[9] = (yz - wx) * sz;
	out[10] = (1 - (xx + yy)) * sz;
	out[11] = 0;

	out[12] = p[0];
	out[13] = p[1];
	out[14] = p[2];
	out[15] = 1;
	return out;
}

export function multiplyMat4(out: Mat4, a: Mat4, b: Mat4): Mat4 {
	const a00 = a[0]!, a01 = a[1]!, a02 = a[2]!, a03 = a[3]!;
	const a10 = a[4]!, a11 = a[5]!, a12 = a[6]!, a13 = a[7]!;
	const a20 = a[8]!, a21 = a[9]!, a22 = a[10]!, a23 = a[11]!;
	const a30 = a[12]!, a31 = a[13]!, a32 = a[14]!, a33 = a[15]!;

	for (let i = 0; i < 4; i++) {
		const o = i * 4;
		const b0 = b[o]!, b1 = b[o + 1]!, b2 = b[o + 2]!, b3 = b[o + 3]!;
		out[o] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
		out[o + 1] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
		out[o + 2] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
		out[o + 3] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;
	}
	return out;
}

/**
 * Analytic 4x4 matrix inversion returning `false` without corrupting `out`
 * when the matrix is singular (determinant === 0).
 */
export function invertMat4(out: Mat4, m: Mat4): boolean {
	const m00 = m[0]!, m01 = m[1]!, m02 = m[2]!, m03 = m[3]!;
	const m10 = m[4]!, m11 = m[5]!, m12 = m[6]!, m13 = m[7]!;
	const m20 = m[8]!, m21 = m[9]!, m22 = m[10]!, m23 = m[11]!;
	const m30 = m[12]!, m31 = m[13]!, m32 = m[14]!, m33 = m[15]!;

	const b00 = m00 * m11 - m01 * m10;
	const b01 = m00 * m12 - m02 * m10;
	const b02 = m00 * m13 - m03 * m10;
	const b03 = m01 * m12 - m02 * m11;
	const b04 = m01 * m13 - m03 * m11;
	const b05 = m02 * m13 - m03 * m12;
	const b06 = m20 * m31 - m21 * m30;
	const b07 = m20 * m32 - m22 * m30;
	const b08 = m20 * m33 - m23 * m30;
	const b09 = m21 * m32 - m22 * m31;
	const b10 = m21 * m33 - m23 * m31;
	const b11 = m22 * m33 - m23 * m32;

	const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
	if (det === 0) return false;
	const invDet = 1 / det;

	out[0] = (m11 * b11 - m12 * b10 + m13 * b09) * invDet;
	out[1] = (m02 * b10 - m01 * b11 - m03 * b09) * invDet;
	out[2] = (m31 * b05 - m32 * b04 + m33 * b03) * invDet;
	out[3] = (m22 * b04 - m21 * b05 - m23 * b03) * invDet;
	out[4] = (m12 * b08 - m10 * b11 - m13 * b07) * invDet;
	out[5] = (m00 * b11 - m02 * b08 + m03 * b07) * invDet;
	out[6] = (m32 * b02 - m30 * b05 - m33 * b01) * invDet;
	out[7] = (m20 * b05 - m22 * b02 + m23 * b01) * invDet;
	out[8] = (m10 * b10 - m11 * b08 + m13 * b06) * invDet;
	out[9] = (m01 * b08 - m00 * b10 - m03 * b06) * invDet;
	out[10] = (m30 * b04 - m31 * b02 + m33 * b00) * invDet;
	out[11] = (m21 * b02 - m20 * b04 - m23 * b00) * invDet;
	out[12] = (m11 * b07 - m10 * b09 - m12 * b06) * invDet;
	out[13] = (m00 * b09 - m01 * b07 + m02 * b06) * invDet;
	out[14] = (m31 * b01 - m30 * b03 - m32 * b00) * invDet;
	out[15] = (m20 * b03 - m21 * b01 + m22 * b00) * invDet;
	return true;
}

/** WebGPU `[0, 1]` or reverse-Z `[1, 0]` right-handed perspective projection. */
export function perspectiveZeroToOne(
	out: Mat4,
	fovRad: number,
	aspect: number,
	near: number,
	far: number,
	reverseZ = true,
): Mat4 {
	const f = 1 / Math.tan(fovRad * 0.5);
	out.fill(0);
	out[0] = f / aspect;
	out[5] = f;
	out[11] = -1;
	if (reverseZ) {
		out[10] = near / (far - near);
		out[14] = (far * near) / (far - near);
	} else {
		out[10] = far / (near - far);
		out[14] = (far * near) / (near - far);
	}
	return out;
}

/** WebGPU `[0, 1]` (or, with `reverseZ`, `[1, 0]`) right-handed orthographic projection. */
export function orthoZeroToOne(
	out: Mat4,
	left: number,
	right: number,
	bottom: number,
	top: number,
	near: number,
	far: number,
	reverseZ = false,
): Mat4 {
	out.fill(0);
	out[0] = 2 / (right - left);
	out[5] = 2 / (top - bottom);
	out[10] = reverseZ ? 1 / (far - near) : 1 / (near - far);
	out[12] = -(right + left) / (right - left);
	out[13] = -(top + bottom) / (top - bottom);
	out[14] = reverseZ ? far / (far - near) : near / (near - far);
	out[15] = 1;
	return out;
}

export function lookAtMat4(out: Mat4, eye: Vec3, target: Vec3, up: Vec3): Mat4 {
	let zx = eye[0] - target[0];
	let zy = eye[1] - target[1];
	let zz = eye[2] - target[2];
	const zLen = Math.hypot(zx, zy, zz) || 1;
	zx /= zLen; zy /= zLen; zz /= zLen;

	let xx = up[1] * zz - up[2] * zy;
	let xy = up[2] * zx - up[0] * zz;
	let xz = up[0] * zy - up[1] * zx;
	const xLen = Math.hypot(xx, xy, xz) || 1;
	xx /= xLen; xy /= xLen; xz /= xLen;

	const yx = zy * xz - zz * xy;
	const yy = zz * xx - zx * xz;
	const yz = zx * xy - zy * xx;

	out[0] = xx; out[4] = xy; out[8] = xz; out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
	out[1] = yx; out[5] = yy; out[9] = yz; out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
	out[2] = zx; out[6] = zy; out[10] = zz; out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
	out[3] = 0;  out[7] = 0;  out[11] = 0;  out[15] = 1;
	return out;
}

export function transformPoint(out: Vec3, m: Mat4, p: Vec3): Vec3 {
	const x = p[0], y = p[1], z = p[2];
	out[0] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
	out[1] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
	out[2] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
	return out;
}

export function transformDirection(out: Vec3, m: Mat4, d: Vec3): Vec3 {
	const x = d[0], y = d[1], z = d[2];
	out[0] = m[0]! * x + m[4]! * y + m[8]! * z;
	out[1] = m[1]! * x + m[5]! * y + m[9]! * z;
	out[2] = m[2]! * x + m[6]! * y + m[10]! * z;
	return out;
}

export function normalizeVec3(out: Vec3, v: Vec3): Vec3 {
	const len = Math.hypot(v[0], v[1], v[2]) || 1;
	out[0] = v[0] / len;
	out[1] = v[1] / len;
	out[2] = v[2] / len;
	return out;
}

export function quatFromAxisAngle(out: Quat, axis: Vec3, rad: number): Quat {
	const half = rad * 0.5;
	const s = Math.sin(half);
	out[0] = axis[0] * s;
	out[1] = axis[1] * s;
	out[2] = axis[2] * s;
	out[3] = Math.cos(half);
	return out;
}

export function computeAABBFromPositions(positions: Float32Array): AABB {
	let minX = Infinity, minY = Infinity, minZ = Infinity;
	let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
	for (let i = 0; i < positions.length; i += 3) {
		const x = positions[i]!;
		const y = positions[i + 1]!;
		const z = positions[i + 2]!;
		if (x < minX) minX = x;
		if (y < minY) minY = y;
		if (z < minZ) minZ = z;
		if (x > maxX) maxX = x;
		if (y > maxY) maxY = y;
		if (z > maxZ) maxZ = z;
	}
	return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

export function sphereFromAABB(aabb: AABB): Sphere {
	const cx = (aabb.min[0] + aabb.max[0]) * 0.5;
	const cy = (aabb.min[1] + aabb.max[1]) * 0.5;
	const cz = (aabb.min[2] + aabb.max[2]) * 0.5;
	const r = Math.hypot(aabb.max[0] - cx, aabb.max[1] - cy, aabb.max[2] - cz);
	return { center: [cx, cy, cz], radius: r };
}

export function transformAABB(out: AABB, aabb: AABB, m: Mat4): AABB {
	const cx = (aabb.min[0] + aabb.max[0]) * 0.5;
	const cy = (aabb.min[1] + aabb.max[1]) * 0.5;
	const cz = (aabb.min[2] + aabb.max[2]) * 0.5;
	const ex = (aabb.max[0] - aabb.min[0]) * 0.5;
	const ey = (aabb.max[1] - aabb.min[1]) * 0.5;
	const ez = (aabb.max[2] - aabb.min[2]) * 0.5;

	const ncx = m[0]! * cx + m[4]! * cy + m[8]! * cz + m[12]!;
	const ncy = m[1]! * cx + m[5]! * cy + m[9]! * cz + m[13]!;
	const ncz = m[2]! * cx + m[6]! * cy + m[10]! * cz + m[14]!;

	const nex = Math.abs(m[0]!) * ex + Math.abs(m[4]!) * ey + Math.abs(m[8]!) * ez;
	const ney = Math.abs(m[1]!) * ex + Math.abs(m[5]!) * ey + Math.abs(m[9]!) * ez;
	const nez = Math.abs(m[2]!) * ex + Math.abs(m[6]!) * ey + Math.abs(m[10]!) * ez;

	out.min[0] = ncx - nex; out.min[1] = ncy - ney; out.min[2] = ncz - nez;
	out.max[0] = ncx + nex; out.max[1] = ncy + ney; out.max[2] = ncz + nez;
	return out;
}

export class Frustum {
	readonly planes: [Plane, Plane, Plane, Plane, Plane, Plane];

	constructor() {
		this.planes = [
			{ normal: [0, 0, 0], constant: 0 },
			{ normal: [0, 0, 0], constant: 0 },
			{ normal: [0, 0, 0], constant: 0 },
			{ normal: [0, 0, 0], constant: 0 },
			{ normal: [0, 0, 0], constant: 0 },
			{ normal: [0, 0, 0], constant: 0 },
		];
	}

	/** Extracts frustum planes for WebGPU `[0, 1]` NDC clip space. */
	setFromViewProjection(vp: Mat4, reverseZ = true): this {
		const m0 = vp[0]!, m1 = vp[1]!, m2 = vp[2]!, m3 = vp[3]!;
		const m4 = vp[4]!, m5 = vp[5]!, m6 = vp[6]!, m7 = vp[7]!;
		const m8 = vp[8]!, m9 = vp[9]!, m10 = vp[10]!, m11 = vp[11]!;
		const m12 = vp[12]!, m13 = vp[13]!, m14 = vp[14]!, m15 = vp[15]!;

		this._setPlane(0, m3 + m0, m7 + m4, m11 + m8, m15 + m12); // left
		this._setPlane(1, m3 - m0, m7 - m4, m11 - m8, m15 - m12); // right
		this._setPlane(2, m3 + m1, m7 + m5, m11 + m9, m15 + m13); // bottom
		this._setPlane(3, m3 - m1, m7 - m5, m11 - m9, m15 - m13); // top
		if (reverseZ) {
			this._setPlane(4, m3 - m2, m7 - m6, m11 - m10, m15 - m14); // near (z <= 1)
			this._setPlane(5, m2, m6, m10, m14);                       // far (z >= 0)
		} else {
			this._setPlane(4, m2, m6, m10, m14);
			this._setPlane(5, m3 - m2, m7 - m6, m11 - m10, m15 - m14);
		}
		return this;
	}

	private _setPlane(idx: number, nx: number, ny: number, nz: number, c: number): void {
		const p = this.planes[idx]!;
		const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
		p.normal[0] = nx * inv;
		p.normal[1] = ny * inv;
		p.normal[2] = nz * inv;
		p.constant = c * inv;
	}

	intersectsAABB(aabb: AABB): boolean {
		for (let i = 0; i < 6; i++) {
			const p = this.planes[i]!;
			const nx = p.normal[0], ny = p.normal[1], nz = p.normal[2];
			const px = nx > 0 ? aabb.max[0] : aabb.min[0];
			const py = ny > 0 ? aabb.max[1] : aabb.min[1];
			const pz = nz > 0 ? aabb.max[2] : aabb.min[2];
			if (nx * px + ny * py + nz * pz + p.constant < 0) return false;
		}
		return true;
	}
}

export interface InstanceTransform {
	readonly position: Vec3;
	readonly quaternion?: Quat;
	readonly scale?: Vec3;
}

/** Packs TRS instance transforms into the tightly packed `mat4` array used by instanced meshes. */
export function composeInstanceMatrices(transforms: readonly InstanceTransform[]): Float32Array {
	const out = new Float32Array(transforms.length * 16);
	const m = createMat4();
	for (let i = 0; i < transforms.length; i++) {
		const t = transforms[i]!;
		composeTRS(m, t.position, t.quaternion ?? [0, 0, 0, 1], t.scale ?? [1, 1, 1]);
		out.set(m, i * 16);
	}
	return out;
}

/** Writes the union AABB of `aabb` placed by each packed instance matrix, then by `world`. */
export function instancedBoundsAABB(out: AABB, aabb: AABB, world: Mat4, instances: Float32Array): AABB {
	const inst = createMat4();
	const full = createMat4();
	const tmp: AABB = { min: [0, 0, 0], max: [0, 0, 0] };
	out.min[0] = out.min[1] = out.min[2] = Infinity;
	out.max[0] = out.max[1] = out.max[2] = -Infinity;
	for (let o = 0; o + 16 <= instances.length; o += 16) {
		inst.set(instances.subarray(o, o + 16));
		multiplyMat4(full, world, inst);
		transformAABB(tmp, aabb, full);
		for (let k = 0; k < 3; k++) {
			if (tmp.min[k]! < out.min[k]!) out.min[k] = tmp.min[k]!;
			if (tmp.max[k]! > out.max[k]!) out.max[k] = tmp.max[k]!;
		}
	}
	return out;
}

/**
 * Extracts a unit quaternion from the upper-left 3x3 rotation block of a column-major Mat4
 * using Shepperd's numerically stable 4-branch algorithm.
 */
export function quatFromRotationMatrix(out: Quat, m: Mat4): Quat {
	const m11 = m[0]!, m21 = m[1]!, m31 = m[2]!;
	const m12 = m[4]!, m22 = m[5]!, m32 = m[6]!;
	const m13 = m[8]!, m23 = m[9]!, m33 = m[10]!;
	const trace = m11 + m22 + m33;

	if (trace > 0) {
		const s = 0.5 / Math.sqrt(trace + 1.0);
		out[3] = 0.25 / s;
		out[0] = (m32 - m23) * s;
		out[1] = (m13 - m31) * s;
		out[2] = (m21 - m12) * s;
	} else if (m11 > m22 && m11 > m33) {
		const s = 2.0 * Math.sqrt(1.0 + m11 - m22 - m33);
		out[3] = (m32 - m23) / s;
		out[0] = 0.25 * s;
		out[1] = (m12 + m21) / s;
		out[2] = (m13 + m31) / s;
	} else if (m22 > m33) {
		const s = 2.0 * Math.sqrt(1.0 + m22 - m11 - m33);
		out[3] = (m13 - m31) / s;
		out[0] = (m12 + m21) / s;
		out[1] = 0.25 * s;
		out[2] = (m23 + m32) / s;
	} else {
		const s = 2.0 * Math.sqrt(1.0 + m33 - m11 - m22);
		out[3] = (m21 - m12) / s;
		out[0] = (m13 + m31) / s;
		out[1] = (m23 + m32) / s;
		out[2] = 0.25 * s;
	}
	const len = Math.hypot(out[0], out[1], out[2], out[3]) || 1;
	out[0] /= len; out[1] /= len; out[2] /= len; out[3] /= len;
	return out;
}

/** Decomposes a column-major TRS matrix into position, unit quaternion, and scale. */
export function decomposeTRS(m: Mat4, outPos: Vec3, outQuat: Quat, outScale: Vec3): void {
	outPos[0] = m[12]!;
	outPos[1] = m[13]!;
	outPos[2] = m[14]!;

	let sx = Math.hypot(m[0]!, m[1]!, m[2]!);
	const sy = Math.hypot(m[4]!, m[5]!, m[6]!);
	const sz = Math.hypot(m[8]!, m[9]!, m[10]!);

	// Check determinant for reflection
	const det =
		m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) -
		m[4]! * (m[1]! * m[10]! - m[2]! * m[9]!) +
		m[8]! * (m[1]! * m[6]! - m[2]! * m[5]!);
	if (det < 0) sx = -sx;

	outScale[0] = sx;
	outScale[1] = sy;
	outScale[2] = sz;

	const rot = createMat4();
	const invX = sx !== 0 ? 1 / sx : 0;
	const invY = sy !== 0 ? 1 / sy : 0;
	const invZ = sz !== 0 ? 1 / sz : 0;
	rot[0] = m[0]! * invX; rot[1] = m[1]! * invX; rot[2] = m[2]! * invX;
	rot[4] = m[4]! * invY; rot[5] = m[5]! * invY; rot[6] = m[6]! * invY;
	rot[8] = m[8]! * invZ; rot[9] = m[9]! * invZ; rot[10] = m[10]! * invZ;
	quatFromRotationMatrix(outQuat, rot);
}

/**
 * Computes the inverse-transpose of the upper-left 3x3 of `m`, padded into a column-major
 * `mat4` (std140 / WGSL 16-byte aligned). Falls back to identity if singular.
 */
export function normalMatrixFromMat4(out: Mat4, m: Mat4): Mat4 {
	const a00 = m[0]!, a01 = m[1]!, a02 = m[2]!;
	const a10 = m[4]!, a11 = m[5]!, a12 = m[6]!;
	const a20 = m[8]!, a21 = m[9]!, a22 = m[10]!;

	const c00 = a11 * a22 - a12 * a21;
	const c01 = a12 * a20 - a10 * a22;
	const c02 = a10 * a21 - a11 * a20;
	const det = a00 * c00 + a01 * c01 + a02 * c02;
	if (Math.abs(det) < 1e-12) return identityMat4(out);

	const invDet = 1 / det;
	out.fill(0);
	// Transpose of inverse = cofactor matrix / det
	out[0] = c00 * invDet;
	out[1] = c01 * invDet;
	out[2] = c02 * invDet;
	out[4] = (a02 * a21 - a01 * a22) * invDet;
	out[5] = (a00 * a22 - a02 * a20) * invDet;
	out[6] = (a01 * a20 - a00 * a21) * invDet;
	out[8] = (a01 * a12 - a02 * a11) * invDet;
	out[9] = (a02 * a10 - a00 * a12) * invDet;
	out[10] = (a00 * a11 - a01 * a10) * invDet;
	out[15] = 1;
	return out;
}
