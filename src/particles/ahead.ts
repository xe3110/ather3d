// Bounces for particles the GPU moves: each one's next hit is found when it sets off, so nothing is asked of it until then.
import type { Vec3 } from '../math/index.ts';
import { EPS, along, dot, firstHit, type BounceOptions, type Collider, type Hit } from './collide.ts';
import type { Flight, FlightPlanner, NextFlight } from './gpu.ts';
import { fly } from './spawn.ts';

export interface BounceAheadOptions extends BounceOptions {
	/** How far off its true curve a flight is looked at, as a share of the particle's size (default 0.2). Smaller costs more. */
	readonly precision?: number;
}

/** Seconds one that lies on something slides before it is looked at again, and least time between two hits. */
const SLIDE = 0.05, LEAST = 1e-3;

/** What `bounceAhead()` keeps of one that lies on something: the way up from there, and when it will have stopped. */
interface Lying extends Flight {
	readonly up?: Vec3 | undefined;
	readonly stops?: number;
}

/**
 * For `createGPUParticles()`'s `collide`: makes particles bounce, slide and come to rest on `colliders`, as `bounceOff()`
 * does. Each looks ahead once, when it is born and at each bounce, so what moves goes in `movingCollider()`: all are
 * held against that at each step.
 */
export function bounceAhead(all: readonly Collider[], options: BounceAheadOptions = {}): FlightPlanner {
	const { bounce = 0.5, friction = 0.2, radius = 0.5, precision = 0.2 } = options, colliders = all.filter((c) => !c.sweep), movers = all.filter((c) => c.sweep);
	const plan: FlightPlanner = (flight, world) => {
		const { p, v, a, g, drag, size, left, up, stops = Infinity } = flight as Lying, r = size * radius;
		/** It touches something at velocity `now`: how it goes on from there. */
		const land = (after: number, { point, normal: n }: Hit, now: Vec3): NextFlight & Lying => {
			const into = Math.max(0, -dot(now, n)), press = -dot(g, n), back = into * bounce, lies = press > 0 && (!!up || back < press * SLIDE);
			let slide = along(now, n, -dot(now, n)), speed = Math.hypot(...slide);
			const kept = Math.max(0, 1 - (friction * (into + back)) / (speed || 1));
			slide = slide.map((x) => x * kept) as Vec3;
			const next = { ...flight, after: Math.max(after, LEAST), p: along(point, n, EPS), up: undefined, stops: Infinity, a: g };
			if (!lies) return { ...next, v: along(slide, n, up ? Math.max(0, dot(now, n)) : back) };
			// Gravity along the surface, less what friction holds back.
			const pull = along(g, n, press), hold = friction * press, pulled = Math.hypot(...pull);
			speed *= kept;
			if (speed < 1e-3) return pulled <= hold ? { ...next, up: n, v: [0, 0, 0], a: [0, 0, 0] } : { ...next, up: n, v: [0, 0, 0], a: pull.map((x) => x * (1 - hold / pulled)) as Vec3 };
			const way = slide.map((x) => x / speed) as Vec3, slows = hold - dot(pull, way);
			return { ...next, up: n, v: slide, a: along(pull, way, -hold), stops: slows > 0 ? (drag ? Math.log(1 + (drag * speed) / slows) / drag : speed / slows) : Infinity };
		};
		if (up) {
			if (!v.some(Boolean) && !a.some(Boolean)) return undefined;
			const t = Math.min(stops, SLIDE), to = fly(p, v, a, drag, t), now: Vec3 = stops <= SLIDE ? [0, 0, 0] : to.v;
			const wall = firstHit(colliders, p, to.p, world, r);
			// What it lies on may bend away below it, or end.
			const below = wall ?? firstHit(colliders, to.p, along(to.p, up, -(Math.hypot(...along(to.p, p, -1)) + 4 * EPS)), world, r);
			return below ? land(wall ? t * wall.at : t, below, now) : { ...flight, after: t, p: to.p, v: to.v, a: g, up: undefined } as NextFlight;
		}
		for (let t = 0, from = p; t < left; ) {
			// As far as the chord of its curve stays close to it.
			const now = fly(p, v, a, drag, t).v, bend = Math.hypot(...along(a, now, -drag));
			const step = Math.min(left - t, Math.max(0.01, Math.sqrt((8 * precision * size) / (bend || 1e-9)))), to = fly(p, v, a, drag, t + step).p, hit = firstHit(colliders, from, to, world, r);
			if (hit) return land(t + step * hit.at, hit, fly(p, v, a, drag, t + step * hit.at).v);
			t += step;
			from = to;
		}
		return undefined;
	};
	return movers.length ? Object.assign(plan, { step: ((crowd, moved, world, dt) => movers.forEach((c) => (c.tick!(world, dt), c.sweep!(crowd, moved, world, dt, options)))) as FlightPlanner['step'] }) : plan;
}
