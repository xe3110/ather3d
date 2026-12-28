// The eyes bake-people.mjs gives its people in place of the avatars' own (which share one picture, with a reflection painted
// in): eyeballs with a cornea that bulges, an iris of each person's own, the shade of the lids on them, and lashes. All of it is computed here; nothing comes from a photo.

/** Each person's iris: its outer and inner color (sRGB), and how dark its rim is. */
export const IRISES = {
	f09: { outer: [78, 52, 32], inner: [116, 78, 46], rim: 0.75 },
	f14: { outer: [86, 87, 66], inner: [120, 94, 58], rim: 0.7 },
	f17: { outer: [88, 104, 117], inner: [124, 132, 128], rim: 0.7 },
	m06: { outer: [66, 43, 28], inner: [98, 65, 39], rim: 0.75 },
	m08: { outer: [94, 103, 102], inner: [120, 114, 94], rim: 0.65 },
	m12: { outer: [48, 29, 19], inner: [74, 45, 27], rim: 0.6 },
};

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
function dice(seed) {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
/** Smooth noise from 0 to 1; `wrap`: after how many units of x it repeats. */
function noise(seed) {
	const random = dice(seed), table = Float32Array.from({ length: 4096 }, random), cell = (x, y) => table[(Math.imul(x, 73) + Math.imul(y, 1597)) & 4095];
	return (x, y, wrap = 1 << 20) => {
		const i = Math.floor(x), j = Math.floor(y), u = smooth(0, 1, x - i), v = smooth(0, 1, y - j), a = ((i % wrap) + wrap) % wrap, b = (a + 1) % wrap;
		return mix(mix(cell(a, j), cell(b, j), u), mix(cell(a, j + 1), cell(b, j + 1), u), v);
	};
}

/** How far from its front an eyeball is modelled and pictured, in radians. */
const REACH = 1.2;
/** How far out in the picture an angle is, from 0 to 1: the iris gets more than its share. */
const spread = (angle) => (angle / REACH) ** 0.7;

/** An eye's picture, from its front out to `REACH`; `iris`: the iris's radius in radians. The nose is toward −x. */
export function eyePicture(size, { outer, inner, rim }, iris, seed) {
	const data = Buffer.alloc(size * size * 4), n = noise(seed), PUPIL = 0.36;
	for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
		const px = ((x + 0.5) / size) * 2 - 1, py = 1 - ((y + 0.5) / size) * 2, turn = Math.atan2(py, px) / (Math.PI * 2) + 0.5, angle = Math.hypot(px, py) ** (1 / 0.7) * REACH, r = angle / iris;
		// The white: warmer and redder toward its corners, with a few faint vessels that run in from them.
		const side = smooth(0.3, 0.95, angle * Math.abs(px) / Math.hypot(px, py)), wander = n(px * 9, py * 9) * 0.5 + n(px * 21, py * 21) * 0.2;
		const vessel = Math.max(smooth(0.055, 0, Math.abs(n(px * 5 + 7, py * 11 + wander) - 0.5)), 0.7 * smooth(0.05, 0, Math.abs(n(px * 9 + 31, py * 19 + wander) - 0.5))) * (0.14 + 0.6 * side) * n(px * 4 + 50, py * 4);
		const white = [177 - side * 6, 164 - side * 28, 155 - side * 32].map((v, k) => v - vessel * [18, 62, 58][k] + (n(px * 14, py * 14 + 90) - 0.5) * 7);
		// The iris: fibers from the pupil outward, a paler frill around the pupil, dark gaps, and a dark soft rim.
		const f = clamp((r - PUPIL) / (1 - PUPIL)), sway = (n(turn * 24, f * 3, 24) - 0.5) * 0.02, at = turn + sway;
		const fiber = 0.5 * n(at * 150, f * 2.2, 150) + 0.32 * n(at * 320 + 0.5, f * 3 + 9, 320) + 0.18 * n(at * 64, f * 4 + 20, 64);
		const frill = 0.3 + 0.07 * (n(turn * 18, 3, 18) - 0.5), center = smooth(frill + 0.16, frill - 0.12, f), ridge = Math.exp(-(((f - frill) / 0.05) ** 2));
		const gap = smooth(0.68, 0.82, n(at * 34, f * 5 + 40, 34)) * smooth(0.15, 0.4, f) * smooth(0.95, 0.7, f);
		const light = (0.5 + 0.95 * fiber + 0.16 * ridge) * (1 - 0.45 * gap) * (1 - rim * smooth(0.72, 1, f)) * (0.55 + 0.45 * smooth(0, 0.12, f));
		const color = outer.map((v, k) => mix(v, inner[k], center * 0.85 + 0.12 * fiber) * light);
		const pupil = smooth(PUPIL + 0.02, PUPIL - 0.02, r + (n(turn * 40, 70, 40) - 0.5) * 0.012), edge = smooth(0.93, 1.09, r);
		for (let k = 0; k < 3; k++) data[(y * size + x) * 4 + k] = clamp(mix(mix(color[k], [7, 6, 6][k], pupil), white[k], edge), 0, 255);
		data[(y * size + x) * 4 + 3] = 255;
	}
	return data;
}

/** The picture that shades and lashes share: upper lashes over its top half, lower ones to three quarters, shade fading downward below. */
export function lashPicture(size) {
	const alpha = new Float32Array(size * size), random = dice(5);
	const hair = (x, root, length, lean, curl, width) => {
		for (let s = 0; s <= 1; s += 0.35 / length) {
			const cx = x + lean * s + curl * s * s, cy = root - length * s, w = width * (1 - s) ** 0.7 + 0.25;
			for (let i = Math.floor(cx - w - 1); i <= cx + w + 1; i++) {
				const j = Math.round(cy);
				if (i < 0 || i >= size || j < 0 || j >= size) continue;
				alpha[j * size + i] = Math.max(alpha[j * size + i], clamp(w + 0.5 - Math.abs(i - cx)) * (1 - 0.35 * s));
			}
		}
	};
	const row = (count, root, length, width) => {
		for (let i = 0; i < count; i++) {
			const u = (i + 0.2 + random() * 0.6) / count, k = Math.min(1, Math.sin(Math.PI * clamp(u * 0.94 + 0.03)) * 1.5);
			hair(u * size, root, length * k * (0.65 + random() * 0.35), (u - 0.45) * size * 0.05 + (random() - 0.5) * 12, (u - 0.45) * size * 0.06, width * (0.7 + random() * 0.5));
		}
	};
	row(120, size * 0.5 - 1, size * 0.47, 1.25);
	row(64, size * 0.75 - 1, size * 0.2, 0.9);
	const data = Buffer.alloc(size * size * 4);
	for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
		const i = y * size + x, v = y / size, shade = v > 0.77;
		const a = shade ? 0.72 * (1 - smooth(0.785, 0.985, v)) ** 2 : alpha[i];
		data.set([...(shade ? [34, 15, 11] : [17, 12, 10]), Math.round(a * 255)], i * 4);
	}
	return data;
}

/**
 * One eye. `ball`: its old points; `skin`: the head's triangles, each `[a, b, c]` with a point `p` and its joints' weights
 * `w`; `side`: 1 for the left eye; `joint`: its joint; `long`: how long the lashes are, 1 for a man's. All in metres, y up, facing +z. Returns the parts to add, as lists of
 * vertices and triangles, and `iris`, its radius in radians.
 */
export function makeEye({ ball, skin, side, joint, long }) {
	const box = (k, f) => ball.reduce((b, p) => f(b, p[k]), ball[0][k]);
	const R = (box(1, Math.max) - box(1, Math.min)) / 2, C = [(box(0, Math.max) + box(0, Math.min)) / 2, (box(1, Math.max) + box(1, Math.min)) / 2, box(2, Math.max) - R];
	// How the lids frame it: seen from the front, up and down from its middle to the first skin in front of it.
	const near = skin.filter((t) => t.some(({ p }) => Math.abs(p[0] - C[0]) < R * 1.3 && Math.abs(p[1] - C[1]) < R * 1.3 && p[2] > C[2]));
	const over = (x, y) => {
		let best = null;
		for (const [a, b, c] of near) {
			const d = (b.p[1] - c.p[1]) * (a.p[0] - c.p[0]) + (c.p[0] - b.p[0]) * (a.p[1] - c.p[1]);
			if (Math.abs(d) < 1e-14) continue;
			const u = ((b.p[1] - c.p[1]) * (x - c.p[0]) + (c.p[0] - b.p[0]) * (y - c.p[1])) / d, v = ((c.p[1] - a.p[1]) * (x - c.p[0]) + (a.p[0] - c.p[0]) * (y - c.p[1])) / d, w = 1 - u - v;
			if (u < 0 || v < 0 || w < 0) continue;
			const z = u * a.p[2] + v * b.p[2] + w * c.p[2];
			if (!best || z > best.z) best = { z, at: [[a, u], [b, v], [c, w]] };
		}
		return best;
	};
	const surface = (x, y) => { const q = R * R - (x - C[0]) ** 2 - (y - C[1]) ** 2; return C[2] + Math.sqrt(Math.max(0, q)); };
	const STEP = R / 90, covered = (x, y) => { const s = over(x, y); return s && s.z > surface(x, y) ? s : null; };
	const edge = (x, up) => {
		for (let y = C[1], i = 0; i < 90; i++, y += up * STEP) { const s = covered(x, y); if (s) return i ? { y: y - (up * STEP) / 2, s } : null; }
		return null;
	};
	const columns = [];
	for (let i = -88; i <= 88; i++) {
		const x = C[0] + i * STEP, top = edge(x, 1), low = edge(x, -1);
		if (top && low) columns.push({ x, top, low });
		else if (columns.length && i < 0) columns.length = 0;
		else if (columns.length) break;
	}
	if (columns.length < 40) throw new Error(`no opening found for an eye (${columns.length} columns)`);
	const width = columns.at(-1).x - columns[0].x, iris = Math.asin(clamp((width * 0.222) / R, 0.2, 0.6));

	// The ball: a sphere, and over the iris a cornea that stands out of it.
	const RINGS = [0, 0.3, 0.55, 0.78, 0.92, 1, 1.1, 1.3].map((k) => k * iris).concat([0.25, 0.5, 0.75, 1].map((k) => mix(iris * 1.3, REACH, k))), AROUND = 32;
	const radius = (a) => R * (1 + (a < iris * 1.06 ? 0.055 * (1 - (a / (iris * 1.06)) ** 2) ** 1.4 : 0));
	const eyeball = { points: [], index: [] };
	RINGS.forEach((a, ring) => {
		for (let i = 0; i < (ring ? AROUND : 1); i++) {
			const t = (i / AROUND) * Math.PI * 2, d = [Math.cos(t), Math.sin(t)], r = radius(a), slope = (radius(a + 1e-3) - radius(Math.max(0, a - 1e-3))) / (a > 1e-3 ? 2e-3 : 1e-3 + a), s = Math.sin(a), c = Math.cos(a);
			// Square to the profile (r sin a, r cos a).
			const tx = slope * s + r * c, tz = slope * c - r * s, l = Math.hypot(tx, tz);
			eyeball.points.push({ p: [C[0] + d[0] * r * s, C[1] + d[1] * r * s, C[2] + r * c], n: ring ? [(d[0] * -tz) / l, (d[1] * -tz) / l, tx / l] : [0, 0, 1], t: [0.5 + (side * d[0] * spread(a)) / 2, 0.5 - (d[1] * spread(a)) / 2], w: new Map([[joint, 1]]) });
			const at = (g, k) => (g ? 1 + (g - 1) * AROUND + (k % AROUND) : 0);
			if (ring === 1) eyeball.index.push(0, at(1, i), at(1, i + 1));
			else if (ring) eyeball.index.push(at(ring - 1, i), at(ring, i), at(ring, i + 1), at(ring - 1, i), at(ring, i + 1), at(ring - 1, i + 1));
		}
	});

	// Along the lids: soft shade lying on the ball, and lashes. Each point moves as the skin at the rim does.
	const strips = { points: [], index: [] }, COLUMNS = 18;
	const weightsOf = ({ at }) => { const w = new Map(); for (const [v, k] of at) for (const [j, x] of v.w) w.set(j, (w.get(j) ?? 0) + x * k); return w; };
	const rim = (which) => Array.from({ length: COLUMNS + 1 }, (_, i) => {
		const k = (i / COLUMNS) * (columns.length - 1), a = columns[Math.floor(k)], b = columns[Math.ceil(k)], f = k - Math.floor(k), around = columns.slice(Math.max(0, Math.round(k) - 4), Math.round(k) + 5);
		// The ends reach on under the skin, into the corners.
		const x = mix(a.x, b.x, f) + (i ? (i === COLUMNS ? 0.0016 : 0) : -0.0016), y = around.reduce((s, c) => s + c[which].y, 0) / around.length;
		return { x, y, z: around.reduce((s, c) => s + c[which].s.z, 0) / around.length, w: weightsOf(around[around.length >> 1][which].s), u: side > 0 ? i / COLUMNS : 1 - i / COLUMNS };
	});
	/** Rows of points along a rim: each `[place(point), v]`. */
	const strip = (points, rows, normal) => {
		const base = strips.points.length;
		for (const [place, v] of rows) for (const q of points) strips.points.push({ p: place(q), n: normal, t: [q.u, v], w: q.w });
		for (let r = 0; r + 1 < rows.length; r++) for (let i = 0; i < COLUMNS; i++) { const a = base + r * (COLUMNS + 1) + i, b = a + COLUMNS + 1; strips.index.push(a, b, b + 1, a, b + 1, a + 1); }
	};
	/** On the ball `down` from the rim (less toward the corners), and `off` it, clear of the cornea wherever the eye turns. */
	const lie = (down, off) => (q) => {
		const k = 0.45 + 0.55 * Math.sin(Math.PI * q.u) ** 0.7, dx = q.x - C[0], dy = q.y + down * k - C[1], h = Math.hypot(dx, dy) || 1, a = Math.asin(clamp(h / R, 0, 0.999)), r = R + off;
		return [C[0] + (dx / h) * r * Math.sin(a), C[1] + (dy / h) * r * Math.sin(a), C[2] + r * Math.cos(a)];
	};
	const top = rim('top'), low = rim('low'), unit = R / 0.0155, CLEAR = R * 0.055 + 0.0002;
	const shade = (points, from, to, v, rows) => strip(points, Array.from({ length: rows }, (_, i) => [lie(mix(from, to, i / (rows - 1)) * unit, CLEAR), mix(v, 0.99, i / (rows - 1))]), [0, 0, 1]);
	shade(top, 0.0003, -0.0052, 0.785, 6);
	shade(low, -0.0001, 0.0022, 0.85, 3);
	const reach = (up, out) => (q) => [q.x + ((q.x - C[0]) / width) * out * 0.7, q.y + up, q.z + out * (1 - 0.5 * Math.abs((q.x - C[0]) / width))];
	strip(top, [[reach(0.0001, -0.0003), 0.498], [reach(0.0004, 0.0028 * long), 0.33], [reach(0.0031 * long ** 1.7, 0.0056 * long), 0.02]], [0, 0.5, 0.85]);
	strip(low, [[reach(-0.0001, -0.0003), 0.748], [reach(-0.0015 * long, 0.0025 * long), 0.53]], [0, 0.5, 0.85]);
	return { eyeball, strips, iris, width };
}
