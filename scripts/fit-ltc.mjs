// Fits the linearly transformed cosines (LTC) that rect area lights shade with, and writes src/shading/ltc-table.ts.
// The method is Heitz, Dupuy, Hill and Neubelt's "Real-Time Polygonal-Light Shading with Linearly Transformed Cosines"
// (SIGGRAPH 2016): for each roughness and view angle, the GGX lobe (height-correlated Smith masking, times the cosine)
// is fitted by a cosine lobe under a 3x3 matrix, by Nelder-Mead on a sampled L3 error, starting from the fit next to it.
//
// The table is 32 × 32 (64 × 64 gives the same light to within 2%; the method's own error is larger): x is the
// roughness (alpha = roughness²), y is sqrt(1 - cos θv). Each texel holds the inverse matrix's four free entries,
// scaled so its middle entry is 1 (m00, m20, m02, m22, as the shader puts them in columns), the lobe's magnitude (its
// integral) and its Fresnel part (the integral weighted by (1 - V·H)^5), as float16. They are stored as six planes
// of row-wise differences, high bytes then low bytes, which gzip packs well (decodeLTCTable() in
// src/shading/rect-lights.ts undoes it).
//
// Run: node scripts/fit-ltc.mjs [--check]. With --check it compares the stored table's light with numerical
// integration of GGX and of the cosine over a rectangle, writes nothing, and fails if the diffuse light is off.
import { writeFileSync, readFileSync } from 'node:fs';

const N = 32;
const NS = 32; // samples per axis
const MIN_ALPHA = 1e-5;

const normalize = (v) => {
	const l = Math.hypot(v[0], v[1], v[2]);
	return [v[0] / l, v[1] / l, v[2] / l];
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// 3x3 matrices as row-major arrays of 9.
const mul = (a, b) => {
	const o = new Array(9);
	for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
	return o;
};
const mulv = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
const det = (m) => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
const inverse = (m) => {
	const d = det(m);
	return [
		(m[4] * m[8] - m[5] * m[7]) / d, (m[2] * m[7] - m[1] * m[8]) / d, (m[1] * m[5] - m[2] * m[4]) / d,
		(m[5] * m[6] - m[3] * m[8]) / d, (m[0] * m[8] - m[2] * m[6]) / d, (m[2] * m[3] - m[0] * m[5]) / d,
		(m[3] * m[7] - m[4] * m[6]) / d, (m[1] * m[6] - m[0] * m[7]) / d, (m[0] * m[4] - m[1] * m[3]) / d,
	];
};

// GGX with height-correlated Smith masking-shadowing: brdf × cos θl, and the pdf of sampling L through D(h) cos θh.
const lambda = (alpha, c) => {
	if (c >= 1) return 0;
	const a = 1 / alpha / Math.tan(Math.acos(c));
	return 0.5 * (-1 + Math.sqrt(1 + 1 / (a * a)));
};
function ggx(V, L, alpha) {
	if (V[2] <= 0) return [0, 0];
	const G2 = L[2] <= 0 ? 0 : 1 / (1 + lambda(alpha, V[2]) + lambda(alpha, L[2]));
	const H = normalize([V[0] + L[0], V[1] + L[1], V[2] + L[2]]);
	const sx = H[0] / H[2], sy = H[1] / H[2];
	let D = 1 / (1 + (sx * sx + sy * sy) / alpha / alpha);
	D = (D * D) / (Math.PI * alpha * alpha * H[2] ** 4);
	const pdf = Math.abs((D * H[2]) / 4 / dot(V, H));
	return [(D * G2) / 4 / V[2], pdf];
}
function ggxSample(V, alpha, u1, u2) {
	const phi = 2 * Math.PI * u1;
	const r = alpha * Math.sqrt(u2 / (1 - u2));
	const H = normalize([r * Math.cos(phi), r * Math.sin(phi), 1]);
	const k = 2 * dot(H, V);
	return [-V[0] + k * H[0], -V[1] + k * H[1], -V[2] + k * H[2]];
}

// A linearly transformed cosine: M = [X Y Z] · [[m11, 0, m13], [0, m22, 0], [0, 0, 1]].
function ltcOf(X, Y, Z, m11, m22, m13, magnitude) {
	const B = [X[0], Y[0], Z[0], X[1], Y[1], Z[1], X[2], Y[2], Z[2]];
	const M = mul(B, [m11, 0, m13, 0, m22, 0, 0, 0, 1]);
	return { X, Y, Z, m11, m22, m13, magnitude, M, invM: inverse(M), detM: Math.abs(det(M)) };
}
function ltcEval(ltc, L) {
	const Lo = normalize(mulv(ltc.invM, L));
	const Lt = mulv(ltc.M, Lo);
	const l = Math.hypot(Lt[0], Lt[1], Lt[2]);
	const jac = ltc.detM / (l * l * l);
	return (ltc.magnitude * Math.max(0, Lo[2])) / Math.PI / jac;
}
function ltcSample(ltc, u1, u2) {
	const theta = Math.acos(Math.sqrt(u1)), phi = 2 * Math.PI * u2;
	return normalize(mulv(ltc.M, [Math.sin(theta) * Math.cos(phi), Math.sin(theta) * Math.sin(phi), Math.cos(theta)]));
}

function avgTerms(V, alpha) {
	let norm = 0, fresnel = 0;
	const avg = [0, 0, 0];
	for (let j = 0; j < NS; j++)
		for (let i = 0; i < NS; i++) {
			const L = ggxSample(V, alpha, (i + 0.5) / NS, (j + 0.5) / NS);
			const [ev, pdf] = ggx(V, L, alpha);
			if (pdf > 0) {
				const w = ev / pdf;
				const H = normalize([V[0] + L[0], V[1] + L[1], V[2] + L[2]]);
				norm += w;
				fresnel += w * (1 - Math.max(dot(V, H), 0)) ** 5;
				avg[0] += w * L[0];
				avg[1] += w * L[1];
				avg[2] += w * L[2];
			}
		}
	avg[1] = 0;
	return { norm: norm / (NS * NS), fresnel: fresnel / (NS * NS), avg: normalize(avg) };
}

function error(ltc, V, alpha) {
	let e = 0;
	const term = (L) => {
		const [eb, pb] = ggx(V, L, alpha);
		const el = ltcEval(ltc, L);
		const pl = el / ltc.magnitude;
		const d = Math.abs(eb - el);
		return (d * d * d) / (pl + pb);
	};
	for (let j = 0; j < NS; j++)
		for (let i = 0; i < NS; i++) {
			const u1 = (i + 0.5) / NS, u2 = (j + 0.5) / NS;
			e += term(ltcSample(ltc, u1, u2));
			e += term(ggxSample(V, alpha, u1, u2));
		}
	return e / (NS * NS);
}

function nelderMead(start, delta, tolerance, maxIters, fn) {
	const D = start.length;
	const s = [start.slice()];
	for (let i = 1; i <= D; i++) {
		const p = start.slice();
		p[i - 1] += delta;
		s.push(p);
	}
	const f = s.map(fn);
	let lo = 0;
	for (let it = 0; it < maxIters; it++) {
		lo = 0;
		let hi = 0, nh = 0;
		for (let i = 1; i <= D; i++) {
			if (f[i] < f[lo]) lo = i;
			if (f[i] > f[hi]) (nh = hi), (hi = i);
			else if (f[i] > f[nh]) nh = i;
		}
		const a = Math.abs(f[lo]), b = Math.abs(f[hi]);
		if (2 * Math.abs(a - b) < (a + b) * tolerance) break;
		const o = new Array(D).fill(0);
		for (let i = 0; i <= D; i++) if (i !== hi) for (let d = 0; d < D; d++) o[d] += s[i][d];
		for (let d = 0; d < D; d++) o[d] /= D;
		const r = o.map((v, d) => v + (v - s[hi][d]));
		const fr = fn(r);
		if (fr < f[nh]) {
			if (fr < f[lo]) {
				const e = o.map((v, d) => v + 2 * (v - s[hi][d]));
				const fe = fn(e);
				if (fe < fr) {
					(s[hi] = e), (f[hi] = fe);
					continue;
				}
			}
			(s[hi] = r), (f[hi] = fr);
			continue;
		}
		const c = o.map((v, d) => v - 0.5 * (v - s[hi][d]));
		const fc = fn(c);
		if (fc < f[hi]) {
			(s[hi] = c), (f[hi] = fc);
			continue;
		}
		for (let k = 0; k <= D; k++)
			if (k !== lo) {
				s[k] = s[k].map((v, d) => s[lo][d] + 0.5 * (v - s[lo][d]));
				f[k] = fn(s[k]);
			}
	}
	return s[lo];
}

function fitTable() {
	const tab = new Array(N * N), mag = new Float64Array(N * N), fres = new Float64Array(N * N);
	let ltc = ltcOf([1, 0, 0], [0, 1, 0], [0, 0, 1], 1, 1, 0, 1);
	for (let a = N - 1; a >= 0; a--)
		for (let t = 0; t < N; t++) {
			const x = t / (N - 1);
			const theta = Math.min(1.57, Math.acos(1 - x * x));
			const V = [Math.sin(theta), 0, Math.cos(theta)];
			const r = a / (N - 1);
			const alpha = Math.max(r * r, MIN_ALPHA);
			const { norm, fresnel, avg } = avgTerms(V, alpha);
			let isotropic;
			if (t === 0) {
				const prev = a === N - 1 ? null : tab[a + 1 + t * N];
				ltc = ltcOf([1, 0, 0], [0, 1, 0], [0, 0, 1], prev ? prev.m11 : 1, prev ? prev.m22 : 1, 0, norm);
				isotropic = true;
			} else {
				ltc = ltcOf([avg[2], 0, -avg[0]], [0, 1, 0], avg, ltc.m11, ltc.m22, ltc.m13, norm);
				isotropic = false;
			}
			const make = (p) => {
				const m11 = Math.max(p[0], 1e-7), m22 = Math.max(p[1], 1e-7);
				return isotropic ? ltcOf(ltc.X, ltc.Y, ltc.Z, m11, m11, 0, norm) : ltcOf(ltc.X, ltc.Y, ltc.Z, m11, m22, p[2], norm);
			};
			const best = nelderMead([ltc.m11, ltc.m22, ltc.m13], 0.05, 1e-5, 100, (p) => error(make(p), V, alpha));
			ltc = make(best);
			tab[a + t * N] = ltc;
			mag[a + t * N] = norm;
			fres[a + t * N] = fresnel;
		}
	return { tab, mag, fres };
}

// float16 from a number (round to nearest even).
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
function toHalf(v) {
	f32[0] = v;
	const x = u32[0], sign = (x >>> 16) & 0x8000, e = ((x >>> 23) & 0xff) - 127 + 15, m = x & 0x7fffff;
	if (e >= 31) return sign | 0x7c00;
	if (e <= 0) {
		if (e < -10) return sign;
		const mm = (m | 0x800000) >> (1 - e);
		return sign | ((mm + 0x1000 + ((mm >> 13) & 1) - 1) >> 13);
	}
	const h = (e << 10) | (m >> 13);
	const rest = m & 0x1fff;
	return sign | (rest > 0x1000 || (rest === 0x1000 && h & 1) ? h + 1 : h);
}
function fromHalf(h) {
	const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
	return e === 0 ? s * m * 2 ** -24 : e === 31 ? s * Infinity : s * (1 + m / 1024) * 2 ** (e - 15);
}

/** The six values of each texel, from a fitted LTC. */
function texelValues(ltc, magnitude, fresnel) {
	const inv = ltc.invM;
	const s = inv[4];
	// Row-major inv: m00 = inv[0], m02 = inv[2], m20 = inv[6], m22 = inv[8]. The shader builds
	// mat3(vec3(t.x, 0, t.y), vec3(0, 1, 0), vec3(t.z, 0, t.w)) in columns: column 0 is (m00, m10, m20).
	return [inv[0] / s, inv[6] / s, inv[2] / s, inv[8] / s, magnitude, fresnel];
}

// The shader's evaluation, in JS: the cosine integral of the polygon, after the inverse matrix (Three.js's
// LTC_Evaluate, with its clipped-sphere horizon approximation).
function edgeFF(v1, v2) {
	const x = dot(v1, v2), y = Math.abs(x);
	const a = 0.8543985 + (0.4965155 + 0.0145206 * y) * y;
	const b = 3.417594 + (4.1616724 + y) * y;
	const v = a / b;
	const ts = x > 0 ? v : 0.5 / Math.sqrt(Math.max(1 - x * x, 1e-7)) - v;
	return [(v1[1] * v2[2] - v1[2] * v2[1]) * ts, (v1[2] * v2[0] - v1[0] * v2[2]) * ts, (v1[0] * v2[1] - v1[1] * v2[0]) * ts];
}
// The tangent toward V; looking straight down the normal, any tangent will do.
function tangentOf(V, Nn) {
	const t = V.map((v, i) => v - Nn[i] * dot(V, Nn));
	return Math.hypot(...t) < 1e-5 ? normalize(Math.abs(Nn[0]) < 0.9 ? [1 - Nn[0] * Nn[0], -Nn[0] * Nn[1], -Nn[0] * Nn[2]] : [-Nn[1] * Nn[0], 1 - Nn[1] * Nn[1], -Nn[1] * Nn[2]]) : normalize(t);
}
export function ltcEvaluate(Nn, V, P, minvCols, corners) {
	const v1 = corners[1].map((c, i) => c - corners[0][i]), v2 = corners[3].map((c, i) => c - corners[0][i]);
	const ln = [v1[1] * v2[2] - v1[2] * v2[1], v1[2] * v2[0] - v1[0] * v2[2], v1[0] * v2[1] - v1[1] * v2[0]];
	if (dot(ln, corners[0].map((c, i) => P[i] - c)) < 0) return 0;
	const T1 = tangentOf(V, Nn);
	const T2 = [-(Nn[1] * T1[2] - Nn[2] * T1[1]), -(Nn[2] * T1[0] - Nn[0] * T1[2]), -(Nn[0] * T1[1] - Nn[1] * T1[0])];
	// mat3(T1, T2, N) has those columns; its transpose has them as rows. minv is given as columns.
	const toLocal = (w) => [dot(T1, w), dot(T2, w), dot(Nn, w)];
	const mv = (w) => [minvCols[0][0] * w[0] + minvCols[1][0] * w[1] + minvCols[2][0] * w[2], minvCols[0][1] * w[0] + minvCols[1][1] * w[1] + minvCols[2][1] * w[2], minvCols[0][2] * w[0] + minvCols[1][2] * w[1] + minvCols[2][2] * w[2]];
	const c = corners.map((q) => normalize(mv(toLocal(q.map((v, i) => v - P[i])))));
	const f = [0, 0, 0];
	for (let i = 0; i < 4; i++) {
		const e = edgeFF(c[i], c[(i + 1) % 4]);
		f[0] += e[0], f[1] += e[1], f[2] += e[2];
	}
	const l = Math.hypot(f[0], f[1], f[2]);
	return Math.max((l * l + f[2]) / (l + 1), 0);
}

// texel-interleaved float16 (6 a texel) <-> planes of row-wise differences, high bytes then low bytes.
function encode(h) {
	const n = h.length, d = new Uint16Array(n);
	let o = 0;
	for (let k = 0; k < 6; k++)
		for (let y = 0; y < N; y++) {
			let prev = 0;
			for (let x = 0; x < N; x++) {
				const v = h[(y * N + x) * 6 + k];
				d[o++] = (v - prev) & 0xffff;
				prev = v;
			}
		}
	const b = Buffer.alloc(n * 2);
	for (let i = 0; i < n; i++) (b[i] = d[i] >> 8), (b[n + i] = d[i] & 255);
	return b;
}
function decode(b) {
	const n = b.length / 2, h = new Uint16Array(n);
	let o = 0;
	for (let k = 0; k < 6; k++)
		for (let y = 0; y < N; y++) {
			let prev = 0;
			for (let x = 0; x < N; x++, o++) h[(y * N + x) * 6 + k] = prev = (prev + ((b[o] << 8) | b[n + o])) & 0xffff;
		}
	return h;
}

const out = new URL('../src/shading/ltc-table.ts', import.meta.url);
// Only when run as a script (not when imported for ltcEvaluate).
const main = import.meta.url === new URL(process.argv[1] ?? '', 'file://').href;
if (!main) {
	// Imported: nothing to do.
} else if (process.argv.includes('--check')) {
	// Numerical check of the stored table: GGX × cos integrated over a rectangle, against LTC × magnitude.
	const src = readFileSync(out, 'utf8');
	const b64 = /'([A-Za-z0-9+/=]+)'/.exec(src)[1];
	const h = decode(Buffer.from(b64, 'base64'));
	const at = (rough, ndv) => {
		// Bilinear, as the GPU filters it.
		const fx = rough * (N - 1), fy = Math.sqrt(1 - ndv) * (N - 1);
		const x0 = Math.min(Math.floor(fx), N - 2), y0 = Math.min(Math.floor(fy), N - 2), tx = fx - x0, ty = fy - y0;
		const v = (x, y, k) => fromHalf(h[(y * N + x) * 6 + k]);
		return [0, 1, 2, 3, 4, 5].map((k) => (v(x0, y0, k) * (1 - tx) + v(x0 + 1, y0, k) * tx) * (1 - ty) + (v(x0, y0 + 1, k) * (1 - tx) + v(x0 + 1, y0 + 1, k) * tx) * ty);
	};
	const rect = (center, hw, hh) => [
		[center[0] + hw[0] - hh[0], center[1] + hw[1] - hh[1], center[2] + hw[2] - hh[2]],
		[center[0] - hw[0] - hh[0], center[1] - hw[1] - hh[1], center[2] - hw[2] - hh[2]],
		[center[0] - hw[0] + hh[0], center[1] - hw[1] + hh[1], center[2] - hw[2] + hh[2]],
		[center[0] + hw[0] + hh[0], center[1] + hw[1] + hh[1], center[2] + hw[2] + hh[2]],
	];
	// Reference: integrate brdf × cos over the rectangle's area (solid angle dω = cos θlight dA / d²).
	const reference = (P, Nn, V, alpha, center, hw, hh, n) => {
		let s = 0;
		const area = 4 * Math.hypot(...hw) * Math.hypot(...hh);
		// The side it lights: cross(hh, hw), as the shader's corner order makes it.
		const ln = normalize([hh[1] * hw[2] - hh[2] * hw[1], hh[2] * hw[0] - hh[0] * hw[2], hh[0] * hw[1] - hh[1] * hw[0]]);
		const T1 = tangentOf(V, Nn);
		const T2 = [Nn[1] * T1[2] - Nn[2] * T1[1], Nn[2] * T1[0] - Nn[0] * T1[2], Nn[0] * T1[1] - Nn[1] * T1[0]];
		const loc = (w) => [dot(T1, w), dot(T2, w), dot(Nn, w)];
		const Vl = loc(V);
		for (let j = 0; j < n; j++)
			for (let i = 0; i < n; i++) {
				const u = ((i + 0.5) / n) * 2 - 1, v = ((j + 0.5) / n) * 2 - 1;
				const q = center.map((c, k) => c + hw[k] * u + hh[k] * v);
				const d = q.map((c, k) => c - P[k]);
				const dist = Math.hypot(...d);
				const L = d.map((c) => c / dist);
				const cosLight = -dot(L, ln);
				if (cosLight <= 0) continue;
				const Ll = loc(L);
				if (Ll[2] <= 0) continue;
				const brdfCos = alpha === null ? Ll[2] / Math.PI : ggx(Vl, Ll, alpha)[0];
				s += (brdfCos * cosLight) / (dist * dist);
			}
		return (s * area) / (n * n);
	};
	let worst = 0;
	const cases = [];
	for (const rough of [0.25, 0.5, 0.8])
		for (const ang of [0.001, 0.6, 1.1]) {
			const V = [Math.sin(ang), 0, Math.cos(ang)];
			const P = [0, 0, 0], Nn = [0, 0, 1];
			// A 2 × 1 light 3 up and 2 along the mirror direction, facing down toward the point.
			const center = [-2, 0.3, 3], hw = [1, 0, 0], hh = [0, 0.5, 0];
			// Facing -Z (as the shader's corner order requires, the lit side is where cross(v1, v2) points).
			const cs = rect(center, hw, hh);
			const t = at(rough, V[2]);
			const minv = [[t[0], 0, t[1]], [0, 1, 0], [t[2], 0, t[3]]];
			const spec = ltcEvaluate(Nn, V, P, minv, cs) * t[4];
			const diff = ltcEvaluate(Nn, V, P, [[1, 0, 0], [0, 1, 0], [0, 0, 1]], cs);
			const refS = reference(P, Nn, V, rough * rough, center, hw, hh, 400);
			const refD = reference(P, Nn, V, null, center, hw, hh, 200);
			const eS = Math.abs(spec - refS) / Math.max(refS, 1e-4), eD = Math.abs(diff - refD) / refD;
			worst = Math.max(worst, eD);
			cases.push(`rough ${rough} θv ${ang}: spec ${spec.toFixed(4)} ref ${refS.toFixed(4)} (${(eS * 100).toFixed(1)}%), diffuse ${diff.toFixed(4)} ref ${refD.toFixed(4)} (${(eD * 100).toFixed(2)}%)`);
		}
	console.log(cases.join('\n'));
	console.log(`worst diffuse error ${(worst * 100).toFixed(2)}%`);
	if (worst > 0.02) process.exitCode = 1;
} else {
	const t0 = Date.now();
	const { tab, mag, fres } = fitTable();
	const h = new Uint16Array(N * N * 6);
	for (let t = 0; t < N; t++)
		for (let a = 0; a < N; a++) {
			const i = a + t * N;
			const v = texelValues(tab[i], mag[i], fres[i]);
			for (let k = 0; k < 6; k++) h[i * 6 + k] = toHalf(v[k]);
		}
	const b64 = encode(h).toString('base64');
	const back = decode(Buffer.from(b64, 'base64'));
	for (let i = 0; i < h.length; i++) if (back[i] !== h[i]) throw new Error(`encoding round trip failed at ${i}`);
	writeFileSync(
		out,
		`// Generated by scripts/fit-ltc.mjs: don't edit. Rect area lights' LTC table (see that script): 32 × 32 texels of 6
// float16 values (the inverse matrix's m00, m20, m02 and m22, the GGX lobe's magnitude and its Fresnel part), encoded
// as decodeLTCTable() (rect-lights.ts) reads it, in base64.
export const LTC_TABLE = '${b64}';\n`,
	);
	console.log(`fitted in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
