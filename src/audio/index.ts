// Sounds that come from places in the scene. The browser's Web Audio does the hearing; this keeps it told where
// everything is, and adds what it lacks: the Doppler effect, and walls that muffle.
import type { SceneNode } from '../core/index.ts';
import type { Vec3 } from '../math/index.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

export interface ListenerOptions {
	/** The audio context to play in (default: a new one, which `dispose()` closes). */
	readonly context?: AudioContext;
	/** How strongly movement changes pitch: 0 for not at all (default), 1 as in air at 343 units a second. */
	readonly doppler?: number;
	/**
	 * How much stands between the ear and a sound, from 0 (nothing: as clear as it gets) to 1 (muffled all through).
	 * Called for every playing sound at each `update()`; a raycast answers it.
	 */
	readonly blocked?: (ear: Vec3, sound: Vec3) => number;
}

export interface SoundOptions {
	readonly volume?: number;
	readonly loop?: boolean;
	/** Within this distance it is at its loudest (default 1). */
	readonly near?: number;
	/** From this distance on it gets no quieter (default 10000), or with `falloff: 'linear'` is silent. */
	readonly far?: number;
	/** How it fades: halved with each doubling of the distance (`'inverse'`, the default), evenly from `near` to `far` (`'linear'`), or by a power (`'exponential'`). */
	readonly falloff?: DistanceModelType;
	/** How fast it fades (default 1). */
	readonly rolloff?: number;
	/** Louder ahead (along the node's -Z): full within `inner` radians, down to `outside` (default 0) past `outer`. */
	readonly cone?: { readonly inner: number; readonly outer: number; readonly outside?: number };
	/** `'HRTF'` (the default) places it around the head, for headphones; `'equalpower'` only from left to right, and is cheaper. */
	readonly panning?: PanningModelType;
	/** Playback speed, and with it pitch (default 1). */
	readonly speed?: number;
}

export interface Sound extends Disposable {
	readonly node: SceneNode;
	/** Loudness; set it at any time. */
	readonly gain: GainNode;
	readonly panner: PannerNode;
	readonly playing: boolean;
	/** Starts it, over again if it was playing. `at` seconds into it (default 0). */
	play(at?: number): void;
	stop(): void;
	/** Called when it has played to its end, or was stopped. */
	onEnd?: () => void;
	dispose(): void;
}

export interface Listener extends Disposable {
	readonly context: AudioContext;
	/** The loudness of everything. */
	readonly gain: GainNode;
	/** Fetches and decodes a sound file. */
	load(url: string, signal?: AbortSignal): Promise<AudioBuffer>;
	/** A sound at `node`, wherever that goes: a decoded buffer, or an `<audio>` or `<video>` element, or a microphone or call. */
	sound(node: SceneNode, source: AudioBuffer | HTMLMediaElement | MediaStream, options?: SoundOptions): Sound;
	/** Tells the browser where the camera and the sounds are. Call it once a frame, after moving things. */
	update(): void;
	dispose(): void;
}

const at = (m: ArrayLike<number>): Vec3 => [m[12]!, m[13]!, m[14]!];
const fresh = (node: SceneNode): Float32Array => {
	let top = node;
	while (top.parent) top = top.parent;
	top.updateWorldMatrices();
	return node.worldMatrix;
};

/**
 * Hears the scene from `camera`. Browsers keep a page silent until it is clicked, tapped or typed on: what is played
 * before that starts then.
 */
export function createListener(camera: SceneNode, { context, doppler = 0, blocked }: ListenerOptions = {}): Listener {
	const ctx = context ?? new AudioContext(), gain = ctx.createGain(), sounds = new Set<{ update(ear: Vec3, dt: number, when: number): void; dispose(): void }>();
	gain.connect(ctx.destination);
	const wakers = ['pointerup', 'keydown'], wake = (): void => {
		void ctx.resume();
		sleep();
	};
	const sleep = (): void => wakers.forEach((e) => globalThis.removeEventListener?.(e, wake));
	if (ctx.state === 'suspended') wakers.forEach((e) => globalThis.addEventListener?.(e, wake));

	/** Glides there by `when`, so that a moving sound doesn't crackle; what has no history goes at once. */
	const to = (param: AudioParam, value: number, when: number, first: boolean): void => {
		if (first) param.value = value;
		else param.linearRampToValueAtTime(value, when);
	};
	let ear: Vec3 | undefined, last = ctx.currentTime;
	const listener: Listener = {
		context: ctx,
		gain,
		async load(url, signal) {
			const r = await fetch(url, signal ? { signal } : {});
			if (!r.ok) throw new Error(`ather3d: ${url}: HTTP ${r.status}`);
			return ctx.decodeAudioData(await r.arrayBuffer());
		},
		sound(node, source, options = {}) {
			const { volume = 1, loop = false, near = 1, far = 10000, falloff = 'inverse', rolloff = 1, cone, panning = 'HRTF', speed = 1 } = options;
			const out = ctx.createGain(), panner = ctx.createPanner(), clear = blocked && ctx.createBiquadFilter();
			out.gain.value = volume;
			Object.assign(panner, { panningModel: panning, distanceModel: falloff, refDistance: near, maxDistance: far, rolloffFactor: rolloff });
			if (cone) Object.assign(panner, { coneInnerAngle: (cone.inner * 360) / Math.PI, coneOuterAngle: (cone.outer * 360) / Math.PI, coneOuterGain: cone.outside ?? 0 });
			out.connect(panner);
			if (clear) (clear.frequency.value = 22000), panner.connect(clear).connect(gain);
			else panner.connect(gain);
			const media = 'play' in source ? source : undefined, stream = 'getTracks' in source ? source : undefined;
			let from: AudioNode | undefined = media ? ctx.createMediaElementSource(media) : stream && ctx.createMediaStreamSource(stream);
			from?.connect(out);
			let voice: AudioBufferSourceNode | undefined, live = !!stream, was: Vec3 | undefined, heard = false;
			if (media) (media.loop = loop), (media.playbackRate = speed);
			const ended = (): void => {
				if (!live) return;
				live = false;
				sound.onEnd?.();
			};
			media?.addEventListener('ended', ended);
			const stop = (): void => {
				if (voice) (voice.onended = null), voice.stop(), voice.disconnect(), (voice = undefined);
				media?.pause();
				if (!stream) ended();
			};
			const sound: Sound = {
				node,
				gain: out,
				panner,
				get playing() {
					return live;
				},
				play(start = 0) {
					stop();
					if (stream) return;
					live = true;
					heard = false;
					was = undefined;
					part.update(ear ?? at(fresh(camera)), 0, ctx.currentTime);
					if (media) (media.currentTime = start), void media.play().catch(ended);
					else {
						const v = (voice = ctx.createBufferSource());
						v.buffer = source as AudioBuffer;
						v.loop = loop;
						v.playbackRate.value = speed;
						v.onended = () => (voice = undefined, ended());
						v.connect(out);
						v.start(0, start);
					}
				},
				stop,
				dispose() {
					stop();
					live = false;
					sounds.delete(part);
					media?.removeEventListener('ended', ended);
					from?.disconnect();
					for (const n of [out, panner, clear]) n?.disconnect();
					from = undefined;
				},
				[DISPOSE_SYMBOL]() {
					sound.dispose();
				},
			};
			const part = {
				update(e: Vec3, dt: number, when: number): void {
					if (!live) return;
					const m = fresh(node), p = at(m), size = Math.hypot(m[8]!, m[9]!, m[10]!) || 1;
					[panner.positionX, panner.positionY, panner.positionZ].forEach((a, k) => to(a, p[k]!, when, !heard));
					if (cone) [panner.orientationX, panner.orientationY, panner.orientationZ].forEach((a, k) => to(a, -m[8 + k]! / size, when, !heard));
					if (clear) to(clear.frequency, 22000 * 0.02 ** Math.min(1, Math.max(0, blocked(e, p))), when, !heard);
					if (doppler && dt && was && ear) {
						// How fast the sound and the ear near each other: what waves bunch up by.
						const way = p.map((v, k) => v - e[k]!), len = Math.hypot(...way) || 1;
						const own = way.reduce((s, v, k) => s + (v / len) * (p[k]! - was![k]!), 0) / dt, mine = way.reduce((s, v, k) => s + (v / len) * (e[k]! - ear![k]!), 0) / dt;
						const c = 343 / doppler, rate = speed * Math.min(4, Math.max(0.25, (c + Math.max(-c * 0.9, mine)) / (c + Math.max(-c * 0.7, own))));
						if (voice) to(voice.playbackRate, rate, when, false);
						else if (media) media.playbackRate = rate;
					}
					was = p;
					heard = true;
				},
				dispose: () => sound.dispose(),
			};
			sounds.add(part);
			return sound;
		},
		update() {
			const m = fresh(camera), p = at(m), l = ctx.listener, now = ctx.currentTime, dt = now - last, when = now + Math.min(0.1, Math.max(0.01, dt)), first = !ear;
			const z = Math.hypot(m[8]!, m[9]!, m[10]!) || 1, y = Math.hypot(m[4]!, m[5]!, m[6]!) || 1;
			const look = [-m[8]! / z, -m[9]! / z, -m[10]! / z, m[4]! / y, m[5]! / y, m[6]! / y] as const;
			if (l.positionX) [l.positionX, l.positionY, l.positionZ, l.forwardX, l.forwardY, l.forwardZ, l.upX, l.upY, l.upZ].forEach((a, k) => to(a, [...p, ...look][k]!, when, first));
			// Firefox has only the old way.
			else l.setPosition(...p), l.setOrientation(...look);
			for (const s of sounds) s.update(p, dt, when);
			ear = p;
			last = now;
		},
		dispose() {
			sleep();
			for (const s of [...sounds]) s.dispose();
			gain.disconnect();
			if (!context) void ctx.close();
		},
		[DISPOSE_SYMBOL]() {
			listener.dispose();
		},
	};
	return listener;
}
