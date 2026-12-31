// The editor's side of scripts: it hands them out, sets their values and plays them.
import type { SceneNode } from '../core/index.ts';
import { runScripts, usesOf, type Scripts, type ScriptUse, type ScriptValue as Value } from '../scripts/index.ts';
import type { EditorTool } from './editor.ts';

/** Adds "Play" to the editor, and scripts to its nodes. Stopping puts everything back. */
export const playTool = (scripts: Scripts): EditorTool => ({ scene, state, history, editor, inspect, tell, h, numbers, check }) => {
	let run: ((dt: number) => void) | null = null, back = (): void => {}, last = 0;
	const set = (n: SceneNode, uses: ScriptUse[]): void => {
		n.extras = { ...n.extras, scripts: uses };
		if (!uses.length) delete n.extras.scripts;
	};
	/** How everything stands; returns what puts it back. */
	const keep = (): (() => void) => {
		const all: [SceneNode, SceneNode[], number[], number[], number[], boolean, SceneNode['attachment']][] = [], visit = (n: SceneNode): void => {
			all.push([n, [...n.children], [...n.position], [...n.quaternion], [...n.scale], n.visible, n.attachment]);
			n.children.forEach(visit);
		};
		visit(scene.root);
		const steps = history.done.length;
		return () => {
			// What was edited meanwhile goes, too.
			while (history.done.length > steps) history.undo();
			for (const [n, kids, p, q, s, visible, attachment] of all) {
				n.setPosition(p[0]!, p[1]!, p[2]!).setQuaternion(q[0]!, q[1]!, q[2]!, q[3]!).setScale(s[0]!, s[1]!, s[2]!);
				n.visible = visible;
				if (attachment && n.attachment !== attachment) n.attach(attachment);
				if (n.children.length === kids.length && kids.every((k, i) => k === n.children[i])) continue;
				for (const k of [...n.children]) if (!k.name.startsWith('ather3d:')) n.remove(k);
				for (const k of kids) if (!n.children.includes(k)) k.parent?.remove(k), n.add(k);
			}
		};
	};
	const stop = (): void => {
		if (!run) return;
		run = null;
		state.playing = false;
		back();
		show();
	};
	const button = h('button', { type: 'button', onclick: () => {
		if (run) return stop();
		back = keep();
		try {
			run = runScripts(scene, scripts);
			state.playing = true;
		} catch (e) {
			back(), tell(`A script failed: ${(e as Error).message}`);
		}
		last = performance.now();
		show();
	} }), show = (): void => {
		button.textContent = run ? '■ Stop' : '▶ Play';
		button.title = run ? 'Stop, and put everything back' : 'Run the scripts';
		button.setAttribute('aria-pressed', String(!!run));
	};
	show();
	return {
		buttons: [button],
		update() {
			if (!run) return;
			const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000);
			last = now;
			try {
				run(dt);
			} catch (e) {
				stop(), tell(`A script failed: ${(e as Error).message}`);
			}
		},
		rows(n) {
			const change = (label: string, to: ScriptUse[]): void => {
				const was = usesOf(n);
				history.run({ label, redo: () => (set(n, to), editor.selected === n && inspect()), undo: () => (set(n, was), editor.selected === n && inspect()) });
			};
			const menu = h('select', { 'aria-label': 'Add a script', onchange: () => change(`add ${menu.value}`, [...usesOf(n), { name: menu.value, values: { ...scripts[menu.value]!.values } }]) }, h('option', { value: '', textContent: '＋ Script' }), ...Object.keys(scripts).map((s) => h('option', { value: s, textContent: s })));
			return [h('h3', {}, 'Scripts'), ...usesOf(n).flatMap((use, i) => [
				h('label', {}, h('b', {}, use.name), h('div', {}, h('button', { type: 'button', textContent: 'Remove', 'aria-label': `Remove ${use.name}`, onclick: () => change(`remove ${use.name}`, usesOf(n).filter((_, k) => k !== i)) }))),
				...Object.entries(scripts[use.name]?.values ?? {}).map(([key, first]) => {
					const get = (): Value => usesOf(n)[i]?.values[key] ?? first, put = (v: Value): void => set(n, usesOf(n).map((u, k) => (k === i ? { ...u, values: { ...u.values, [key]: v } } : u)));
					if (typeof first === 'number') return numbers(key, () => [get() as number], (v) => put(v[0]!));
					if (typeof first === 'boolean') return check(key, () => get() as boolean, put);
					const text = h('input', { type: 'text', value: String(get()), 'aria-label': key, onchange: () => {
						const was = get(), now = text.value;
						history.run({ label: key, redo: () => put(now), undo: () => put(was) });
					} });
					return h('label', {}, key, h('div', {}, text));
				}),
			]), menu];
		},
		dispose: stop,
	};
};
