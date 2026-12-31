// A timeline: where things are at which second, and all that lies between. Saved with the scene as an animation.
import type { AnimationClip } from '../animation/index.ts';
import type { SceneNode } from '../core/index.ts';
import type { EditorTool } from './editor.ts';

interface Key { readonly time: number; readonly p: readonly number[]; readonly q: readonly number[]; readonly s: readonly number[] }

/** Adds a timeline to the editor: "Key" (K) keeps where the selected things are at this second, in the scene itself (a node's `extras`). `clip` is called with the animation after each change. */
export const keyTool = ({ seconds = 5, clip: changed }: { readonly seconds?: number; readonly clip?: (clip: AnimationClip) => void } = {}): EditorTool => ({ scene, state, history, picked, h }) => {
	const marks = h('div', {}), off = new AbortController();
	const keysOf = (n: SceneNode): Key[] => (n.extras?.keys as Key[] | undefined) ?? [];
	const keep = (n: SceneNode, keys: Key[]): void => {
		const { keys: _, ...rest } = n.extras ?? {};
		n.extras = keys.length ? { ...rest, keys } : rest;
	};
	/** All that has keys. */
	const moving = (n: SceneNode = scene.root): SceneNode[] => [...(keysOf(n).length ? [n] : []), ...n.children.flatMap(moving)];
	let shown: Key[] = [];
	let time = 0, length = seconds, from = 0;
	const clip = (): AnimationClip => ({
		name: 'Timeline', duration: length,
		tracks: moving().flatMap((target) => ([['translation', 'p'], ['rotation', 'q'], ['scale', 's']] as const).map(([path, f]) => ({ target, path, times: Float32Array.from(keysOf(target), (k) => k.time), values: Float32Array.from(keysOf(target).flatMap((k) => k[f])), interpolation: 'LINEAR' as const }))),
	});
	/** Puts everything where it is at `time`. */
	const pose = (): void => moving().forEach((n) => {
		const keys = keysOf(n);
		const i = keys.findIndex((k) => k.time > time), a = keys[i < 0 ? keys.length - 1 : Math.max(0, i - 1)]!, b = keys[i < 0 ? keys.length - 1 : i]!, t = b.time > a.time ? Math.min(1, Math.max(0, (time - a.time) / (b.time - a.time))) : 0;
		const mix = (u: readonly number[], v: readonly number[], w = 1): number[] => u.map((x, k) => x * (1 - t) + v[k]! * t * w), q = mix(a.q, b.q, a.q.reduce((s, x, k) => s + x * b.q[k]!, 0) < 0 ? -1 : 1), l = Math.hypot(...q) || 1, p = mix(a.p, b.p), s = mix(a.s, b.s);
		n.setPosition(p[0]!, p[1]!, p[2]!).setQuaternion(q[0]! / l, q[1]! / l, q[2]! / l, q[3]! / l).setScale(s[0]!, s[1]!, s[2]!);
	});
	const show = (): void => {
		slide.max = String(length), (slide.value = String(time)), (at.textContent = `${time.toFixed(2)} s`);
		const own = (shown = picked().flatMap(keysOf));
		marks.replaceChildren(slide, ...[...new Set(own.map((k) => k.time))].map((t) => {
			const u = h('u', { title: `${t.toFixed(2)} s` });
			u.style.left = `calc(8px + (100% - 16px) * ${t / length})`;
			return u;
		}));
		drop.disabled = !own.some((k) => Math.abs(k.time - time) < 0.02);
	};
	const set = (label: string, change: (keys: Key[], n: SceneNode) => Key[]): void => {
		const all = picked().filter((n) => n.parent), was = all.map(keysOf), now = all.map((n, i) => change(was[i]!, n).sort((a, b) => a.time - b.time));
		const put = (keys: Key[][]) => (): void => (all.forEach((n, i) => keep(n, keys[i]!)), show(), changed?.(clip()));
		if (all.length) history.run({ label, redo: put(now), undo: put(was) });
	};
	const without = (keys: Key[]): Key[] => keys.filter((k) => Math.abs(k.time - time) >= 0.02);
	const key = (): void => set('key', (keys, n) => [...without(keys), { time, p: [...n.position], q: [...n.quaternion], s: [...n.scale] }]);
	const go = (t: number): void => ((time = Math.min(length, Math.max(0, t))), pose(), show());
	const button = (textContent: string, title: string, onclick: () => void): HTMLButtonElement => h('button', { type: 'button', textContent, title, onclick });
	const slide = h('input', { type: 'range', min: 0, step: 0.01, 'aria-label': 'Time', oninput: () => (from && (state.playing = false), (from = 0), label(), go(slide.valueAsNumber)) }), at = h('span', {}), drop = button('Remove key', 'Remove the selected thing’s key at this second', () => set('remove key', without));
	const play = button('', 'Play the timeline', () => ((state.playing = !from), (from = from ? 0 : performance.now() - (time >= length ? 0 : time) * 1000), label())), label = (): void => void (play.textContent = from ? '❚❚' : '▶');
	const long = h('input', { type: 'number', min: 0.1, step: 0.5, value: String(length), 'aria-label': 'Length in seconds', title: 'Length in seconds', onchange: () => ((length = Math.max(0.1, long.valueAsNumber || length)), go(time), changed?.(clip())) });
	label();
	window.addEventListener('keydown', (e) => {
		const to = e.composedPath()[0];
		if (e.key.toLowerCase() === 'k' && !e.ctrlKey && !e.metaKey && !e.altKey && !(to instanceof HTMLElement && /^(input|textarea|select)$/i.test(to.tagName))) key();
	}, { signal: off.signal });
	show();
	return {
		strip: h('div', { className: 'strip', role: 'group', 'aria-label': 'Timeline' }, play, at, marks, long, button('◆ Key', 'Keep where the selected things are at this second (K)', key), drop),
		select: show,
		update() {
			if (from) go(((performance.now() - from) / 1000) % length);
			// Undone, or changed by someone else.
			else if (picked().flatMap(keysOf).some((k, i, all) => k !== shown[i] || all.length !== shown.length) || (shown.length && !picked().flatMap(keysOf).length)) show();
		},
		animations: () => (clip().tracks.length ? [clip()] : []),
		dispose: () => off.abort(),
	};
};
