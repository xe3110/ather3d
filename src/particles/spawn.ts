// What both kinds of particles share: their settings, and how one is born.
import type { SceneNode } from '../core/index.ts';
import type { Vec3 } from '../math/index.ts';

/** A value for every particle, or a range that each draws its own from. */
export type ParticleRange = number | readonly [min: number, max: number];

/** What new particles are made with. Change any of it while they fly: `particles.settings.rate = 0` stops the flow. */
export interface ParticleSettings {
	/** Particles a second (default 50). 0 with `emit()` makes bursts. */
	rate: number;
	/** Seconds each lives (default 1 to 2). */
	life: ParticleRange;
	/** Where they start, in the node's space, and how far around that point (a ball's radius; default 0). */
	origin: Vec3;
	radius: number;
	/** Which way they set off (default up), up to `spread` radians off it (default 0.3; π for every way), at `speed` units a second (default 1). */
	direction: Vec3;
	spread: number;
	speed: ParticleRange;
	/** Multiplies the size of each (default 1). */
	scale: ParticleRange;
	/** How far each is turned at birth, in radians, and how fast it turns (default 0). Sprites turn in place; other shapes about an axis of their own, by chance. */
	angle: ParticleRange;
	spin: ParticleRange;
	/** Acceleration, in units a second squared (default none). For all of them, at once. */
	gravity: Vec3;
	/** How fast the air slows them, a second (default 0). With gravity, they end up falling at `gravity / drag`. */
	drag: number;
	/** Their size over their life, evenly spaced from birth to death (default `[0.2]`). */
	sizes: readonly number[];
	/** Their color over their life, linear RGBA, evenly spaced (default white, fading out). */
	colors: readonly (readonly [number, number, number, number])[];
}

/** The defaults, under `options`. */
export const settle = (options: Partial<ParticleSettings>): ParticleSettings => ({
	rate: 50, life: [1, 2], origin: [0, 0, 0], radius: 0, direction: [0, 1, 0], spread: 0.3, speed: 1, scale: 1, angle: 0, spin: 0,
	gravity: [0, 0, 0], drag: 0, sizes: [0.2], colors: [[1, 1, 1, 1], [1, 1, 1, 0]], ...options,
});

/** A direction up to `angle` off `axis`, all as likely. */
export const within = (axis: Vec3, angle: number, random: () => number): Vec3 => {
	const len = Math.hypot(...axis) || 1, [x, y, z] = axis.map((v) => v / len) as Vec3;
	const c = 1 - random() * (1 - Math.cos(angle)), s = Math.sqrt(Math.max(0, 1 - c * c)), turn = random() * Math.PI * 2;
	// Two directions square to the axis (Duff et al.).
	const g = z < 0 ? -1 : 1, a = -1 / (g + z), b = x * y * a, u = Math.cos(turn) * s, v = Math.sin(turn) * s;
	return [x * c + (1 + g * x * x * a) * u + b * v, y * c + g * b * u + (g + y * y * a) * v, z * c - g * x * u - y * v];
};

/** Where something thrown from `p` at velocity `v` is after `t` seconds, and how fast, accelerating by `a` and slowed by the air. */
export const fly = (p: ArrayLike<number>, v: ArrayLike<number>, a: ArrayLike<number>, drag: number, t: number): { p: Vec3; v: Vec3 } => {
	const run = drag ? (1 - Math.exp(-drag * t)) / drag : t, fall = drag ? (t - run) / drag : (t * t) / 2, all = (f: (k: number) => number): Vec3 => [f(0), f(1), f(2)];
	return { p: all((k) => p[k]! + v[k]! * run + a[k]! * fall), v: all((k) => v[k]! * (1 - drag * run) + a[k]! * run) };
};

/** Which two of `n` evenly spaced stops `t` (0 to 1) lies between, and how far from the first to the second. */
export const stop = (n: number, t: number): [number, number, number] => {
	const x = t * (n - 1), j = Math.floor(x);
	return [j, Math.min(j + 1, n - 1), x - j];
};
export const sizeAt = (sizes: readonly number[], t: number): number => {
	const [a, b, f] = stop(sizes.length, t);
	return sizes[a]! + (sizes[b]! - sizes[a]!) * f;
};

export const born = (settings: ParticleSettings, random: () => number): { from: number[]; way: number[]; life: number; scale: number; angle: number; spin: number } => {
	const pick = (r: ParticleRange): number => (typeof r === 'number' ? r : r[0] + random() * (r[1] - r[0]));
	const out = within([0, 0, 1], Math.PI, random), way = within(settings.direction, settings.spread, random), far = settings.radius * Math.cbrt(random()), speed = pick(settings.speed);
	return { from: settings.origin.map((v, k) => v + out[k]! * far), way: way.map((v) => v * speed), life: pick(settings.life), scale: pick(settings.scale), angle: pick(settings.angle), spin: pick(settings.spin) };
};

/** Brings the world matrices of all that is in `node`'s scene up to date. */
export const refresh = (node: SceneNode): void => {
	let top = node;
	while (top.parent) top = top.parent;
	top.updateWorldMatrices();
};
