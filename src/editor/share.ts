// Working on one scene together: each value has a clock and an author, and the newest one counts, whatever order they come
// in, so that everyone ends up with the same. What changed is found by looking at the scene ten times a second, which
// catches every tool's changes, undone ones too. Scripts go by name: no code is ever taken from others.
import type { GeometryData, MaterialData, NodeAttachment, ResourceHandle, TextureData } from '../core/index.ts';
import { SceneNode } from '../core/index.ts';
import { registerMaterial, uploadGeometry, uploadTexture } from '../renderer/index.ts';
import type { Channel } from './channel.ts';
import type { EditorTool } from './editor.ts';

type Entry = [key: string, value: string, clock: number, by: string];
type Asset = [id: string, what: 'geometry' | 'texture', data: string];
type Message = { do: 'hello'; who: string } | { do: 'state'; to: string; doc: Entry[]; assets: Asset[] } | { do: 'set'; doc: Entry[] } | { do: 'asset'; asset: Asset } | { do: 'here'; who: string; name: string; color: string; on: string[] } | { do: 'bye'; who: string };
type Handle = ResourceHandle<GeometryData | MaterialData | TextureData>;

const ARRAYS = { Float32Array, Float64Array, Uint8Array, Uint8ClampedArray, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array } as const;
const text = (b: Uint8Array): string => {
	let s = '';
	for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
	return btoa(s);
};
const bytes = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const through = async (b: Uint8Array<ArrayBuffer>, by: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(by)).arrayBuffer());
const isHandle = (v: object): v is Handle => typeof (v as Handle).retain === 'function' && 'value' in v;

/** Shares the scene with all who are on `channel`. Whoever comes in later gets the scene as it is there, in place of their own. */
export const shareTool = (channel: Channel, { name = 'Someone', color = `hsl(${Math.floor(Math.random() * 360)} 80% 65%)` }: { readonly name?: string; readonly color?: string } = {}): EditorTool => ({ scene, renderer, camera, editor, history, state, picked, tell, inspect, refresh, mark, own, h }) => {
	const fresh = (): string => Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => (b % 36).toString(36)).join(''), me = fresh();
	const doc = new Map<string, Entry>(), byOwner = new Map<string, Set<string>>(), nodes = new Map<string, SceneNode>([['root', scene.root]]), handles = new Map<string, Handle>(), ids = new WeakMap<object, string>([[scene.root, 'root']]), packed = new WeakMap<object, string>(), sent = new Set<string>(), waiting = new Set<string>(), gone: SceneNode[] = [];
	/** What the scene last looked like: only what differs from that is news. */
	let last = new Map<string, ReadonlyMap<string, string>>(), clock = 0, joined = false, out: Promise<unknown> = Promise.resolve(), next = 0, held: Message[] = [], timer: ReturnType<typeof setTimeout> | undefined, on = '', greet = true, took = 0;
	const people = new Map<string, { name: string; color: string; on: string[]; at: number }>(), list = h('span', { className: 'who' });
	const say = (m: Message): void => channel.send(JSON.stringify(m));
	const idOf = (o: SceneNode | Handle): string => {
		let id = ids.get(o);
		if (!id) {
			ids.set(o, (id = fresh()));
			if (o instanceof SceneNode) nodes.set(id, o);
			else handles.set(id, o);
		}
		return id;
	};
	/** As JSON has it: numbers' arrays as text, handles and nodes by their ids; what can't be sent is left out. */
	const pack = (v: unknown): unknown => {
		if (typeof v === 'number') return Number.isFinite(v) ? v : { $: 'n', d: String(v) };
		if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
		if (typeof v !== 'object') return undefined;
		if (Array.isArray(v)) return v.map((x) => pack(x) ?? null);
		if (ArrayBuffer.isView(v)) return v.constructor.name in ARRAYS ? { $: v.constructor.name, d: text(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) } : undefined;
		if (v instanceof SceneNode) return { $: 's', d: idOf(v) };
		if (isHandle(v)) return { $: 'h', d: idOf(v) };
		if (Object.getPrototypeOf(v) !== Object.prototype) return undefined;
		return Object.fromEntries(Object.entries(v).flatMap(([k, x]) => ((x = pack(x)) === undefined ? [] : [[k, x]])));
	};
	/** Back again. Throws `null` for what isn't here yet. */
	const unpack = (v: unknown): unknown => {
		if (Array.isArray(v)) return v.map(unpack);
		if (!v || typeof v !== 'object') return v;
		const { $: what, d } = v as { $?: string; d?: string };
		if (what === undefined) return Object.fromEntries(Object.entries(v).filter(([k]) => k !== '__proto__').map(([k, x]) => [k, unpack(x)]));
		if (what === 'n') return Number(d);
		const found = what === 's' ? nodes.get(d!) : what === 'h' ? handles.get(d!) ?? material(d!) : undefined;
		if (found) return found;
		if (!Object.hasOwn(ARRAYS, what)) throw null;
		return new ARRAYS[what as keyof typeof ARRAYS](bytes(d!).buffer);
	};
	const material = (id: string): Handle | undefined => {
		const keys = byOwner.get(`m.${id}`);
		if (!keys) return undefined;
		const m = Object.fromEntries([...keys].map((k) => [k.slice(id.length + 3), unpack(JSON.parse(doc.get(k)![1]))]).filter(([, v]) => v !== null)), made = registerMaterial(scene, 'Shared', m as unknown as MaterialData);
		own(made), ids.set(made, id), handles.set(id, made);
		return made;
	};

	type Fields = ReadonlyMap<string, string>;
	/** What each thing was when last looked at, and what there was to say about it: most stay as they are. */
	const looked = new WeakMap<object, { was: unknown[]; fields: Fields }>(), fieldsOf = (o: object, now: unknown[], make: () => Fields): Fields => {
		const old = looked.get(o);
		if (old && old.was.length === now.length && now.every((x, i) => x === old.was[i])) return old.fields;
		const fields = make();
		looked.set(o, { was: now, fields });
		return fields;
	};
	/** `v` as things to compare: what can change inside, as text. */
	const flat = (v: unknown, into: unknown[]): void => {
		if (typeof v !== 'object' || v === null || isHandle(v)) into.push(v);
		else if (Array.isArray(v)) into.push(v.length), v.forEach((x) => flat(x, into));
		else into.push(JSON.stringify(pack(v)));
	};
	/** All there is to say about the scene, by thing. */
	const observe = (): Map<string, Fields> => {
		const all = new Map<string, Fields>();
		const visit = (n: SceneNode): void => {
			const id = idOf(n), up = idOf(n.parent!), a = n.attachment, p = n.position, q = n.quaternion, s = n.scale, now: unknown[] = [up, n.name, n.visible, a, p[0], p[1], p[2], q[0], q[1], q[2], q[3], s[0], s[1], s[2]];
			for (const k in n.extras) now.push(k), flat(n.extras[k], now);
			all.set(`n.${id}`, fieldsOf(n, now, () => {
				const at = `n.${id}.`, fields = new Map([[`${at}parent`, JSON.stringify(up)], [`${at}name`, JSON.stringify(n.name)], [`${at}visible`, String(n.visible)]]);
				// What the timeline moves is where the keys have it.
				if (!(n.extras?.keys as unknown[] | undefined)?.length) fields.set(`${at}place`, JSON.stringify([...p, ...q, ...s]));
				for (const [k, v] of Object.entries(n.extras ?? {})) fields.set(`${at}extras.${k}`, JSON.stringify(pack(v) ?? null));
				// Attachments are replaced whole.
				if (a && !packed.has(a)) packed.set(a, JSON.stringify(pack(a)));
				return fields.set(`${at}attachment`, a ? packed.get(a)! : 'null');
			}));
			if (a?.kind === 'mesh') {
				const m = a.material as Handle, value = m.value as unknown as Record<string, unknown>, mid = `m.${idOf(m)}`;
				if (!all.has(mid)) {
					const look: unknown[] = [];
					for (const k in value) look.push(k), flat(value[k], look);
					all.set(mid, fieldsOf(m, look, () => {
						const fields = new Map<string, string>();
						for (const [k, v] of Object.entries(value)) {
							const t = pack(v);
							if (t !== undefined) fields.set(`${mid}.${k}`, JSON.stringify(t));
						}
						return fields;
					}));
				}
			}
			n.children.forEach((c) => shared(c) && visit(c));
		};
		scene.root.children.forEach((c) => shared(c) && visit(c));
		return all;
	};
	const shared = (n: SceneNode): boolean => n !== camera && !n.name.startsWith('ather3d:');
	const keep = (e: Entry): void => {
		const owner = e[0].split('.', 2).join('.');
		doc.set(e[0], e);
		(byOwner.get(owner) ?? byOwner.set(owner, new Set()).get(owner)!).add(e[0]);
	};
	/** The shapes and pictures that entries name, as they are sent. */
	const assetsOf = async (entries: readonly Entry[], again = false): Promise<Asset[]> => {
		const all: Asset[] = [];
		for (const [, v] of entries) for (const [, id] of v.matchAll(/"\$":"h","d":"(\w+)"/g)) {
			const g = handles.get(id!)?.value as GeometryData | TextureData | undefined;
			if (!g || !('positions' in g || 'format' in g) || (sent.has(id!) && !again) || all.some((a) => a[0] === id)) continue;
			sent.add(id!);
			all.push([id!, 'positions' in g ? 'geometry' : 'texture', text(await through(new TextEncoder().encode(JSON.stringify(pack(g))), new CompressionStream('gzip')))]);
		}
		return all;
	};
	const send = (entries: Entry[]): void => {
		// In order, and shapes before what has them.
		if (entries.length) out = out.then(async () => {
			for (const asset of await assetsOf(entries)) say({ do: 'asset', asset });
			say({ do: 'set', doc: entries });
		}).catch((e: Error) => tell(`Not shared: ${e.message}`));
	};
	/** Finds what was changed here. */
	const scan = (): void => {
		const now = observe(), news: Entry[] = [], add = (k: string, v: string): void => {
			if ((doc.get(k)?.[1] ?? 'null') === v) return;
			const e: Entry = [k, v, ++clock, me];
			keep(e), news.push(e);
		};
		for (const [owner, fields] of now) {
			const old = last.get(owner);
			if (old === fields) continue;
			for (const [k, v] of fields) if (old?.get(k) !== v) add(k, v);
			// No longer set. Where the timeline moves it, it still has a place.
			if (old) for (const k of old.keys()) if (!fields.has(k) && !k.endsWith('.place')) add(k, 'null');
		}
		// Taken out of the scene. What is under it stays there, for undo.
		for (const owner of last.keys()) if (!now.has(owner) && owner[0] === 'n' && !nodes.get(owner.slice(2))!.parent) add(`${owner}.parent`, 'null');
		last = now;
		send(news);
		// Moving one can settle where others hang.
		if (news.some((e) => e[0].endsWith('.parent'))) show([]);
	};

	/** Where a node hangs, as all agree: of nodes put under one another, the first by name goes to the top. */
	const parentOf = (id: string): string | null => {
		const up = (i: string): string | null => JSON.parse(doc.get(`n.${i}.parent`)?.[1] ?? 'null') as string | null, path = [id];
		for (let p = up(id); p && p !== 'root'; p = up(p)) {
			if (path.includes(p)) return path.slice(path.indexOf(p)).sort()[0] === id ? 'root' : up(id);
			path.push(p);
		}
		return up(id);
	};
	/** Makes the scene what the entries say. */
	const show = (keys: Iterable<string>): void => {
		let look = false;
		// All of them first: a skin names nodes that may come after it.
		for (const k of (keys = [...keys])) {
			const [kind, id] = k.split('.', 2) as [string, string];
			if (kind === 'n' && !nodes.has(id)) {
				const n = new SceneNode();
				nodes.set(id, n), ids.set(n, id);
			}
		}
		for (const k of keys) {
			const [kind, id, field] = k.split('.', 3) as [string, string, string], v = doc.get(k)?.[1] ?? 'null';
			try {
				if (kind === 'm') {
					const m = handles.get(id)?.value as unknown as Record<string, unknown> | undefined;
					if (m && field !== '__proto__') {
						if (v === 'null') delete m[field];
						else m[field] = unpack(JSON.parse(v));
						look ||= picked().some((n) => n.attachment?.kind === 'mesh' && (n.attachment.material as Handle) === handles.get(id));
					}
					continue;
				}
				const n = nodes.get(id)!;
				if (field === 'name') n.name = String(JSON.parse(v) ?? '');
				else if (field === 'visible') n.visible = v !== 'false';
				else if (field === 'place' && v !== 'null') {
					const [x, y, z, a, b, c, w, i, j, k] = JSON.parse(v) as [number, number, number, number, number, number, number, number, number, number];
					n.setPosition(x, y, z).setQuaternion(a, b, c, w).setScale(i, j, k);
				} else if (field === 'extras') {
					const name = k.slice(id.length + 10), { [name]: _, ...rest } = n.extras ?? {};
					n.extras = v === 'null' || name === '__proto__' ? rest : { ...rest, [name]: unpack(JSON.parse(v)) };
					look ||= picked().includes(n);
				} else if (field === 'attachment') {
					const a = unpack(JSON.parse(v)) as NodeAttachment | null;
					if (a) packed.set(a, v);
					n.attach(a);
					look ||= picked().includes(n);
				}
				waiting.delete(k);
			} catch (e) {
				if (e !== null) throw e;
				waiting.add(k);
			}
		}
		// Only once all of them are there.
		for (const [id, n] of nodes) if (id !== 'root') {
			const to = parentOf(id), p = to ? nodes.get(to) ?? null : null;
			if (n.parent !== p && doc.has(`n.${id}.parent`)) n.parent?.remove(n);
		}
		for (const [id, n] of nodes) if (id !== 'root' && !n.parent) nodes.get(parentOf(id) ?? '')?.add(n);
		last = observe();
		if (picked().some((n) => { for (; n.parent; n = n.parent); return n !== scene.root; })) editor.selected = null;
		refresh();
		if (look) inspect();
	};
	const take = (entries: readonly Entry[]): void => {
		// What was done here since comes first.
		scan();
		const news: string[] = [];
		for (const e of entries) {
			if (!Array.isArray(e) || !/^(n|m)\.\w+\.\w/.test(e[0]) || e[0].startsWith('n.root.')) continue;
			const old = doc.get(e[0]);
			clock = Math.max(clock, e[2]);
			if (old && (old[2] > e[2] || (old[2] === e[2] && old[3] >= e[3]))) continue;
			keep(e), news.push(e[0]);
		}
		show([...news, ...waiting]);
	};
	const receive = async ([id, what, data]: Asset): Promise<void> => {
		sent.add(id);
		if (handles.has(id)) return;
		const value = unpack(JSON.parse(new TextDecoder().decode(await through(bytes(data), new DecompressionStream('gzip')))));
		if (handles.has(id)) return;
		const made = (what === 'geometry' ? uploadGeometry(scene, renderer, 'Shared', value as GeometryData) : uploadTexture(scene, renderer, 'Shared', value as TextureData)) as Handle;
		own(made), ids.set(made, id), handles.set(id, made);
		if (waiting.size) hear({ do: 'set', doc: [] });
	};
	/** Those who are here, and what they have picked. */
	const crowd = (): void => {
		for (const n of nodes.values()) mark(n, null);
		for (const p of people.values()) for (const id of p.on) if (nodes.has(id)) mark(nodes.get(id)!, p.color, p.name);
		list.replaceChildren(...[...people.values()].map((p) => {
			const dot = h('i', { title: p.name, textContent: p.name.slice(0, 1).toUpperCase() });
			dot.style.backgroundColor = p.color;
			return dot;
		}));
		list.title = people.size ? `Here: ${[...people.values()].map((p) => p.name).join(', ')}` : 'Nobody else is here';
	};
	const join = (entries: readonly Entry[]): void => {
		if (!joined) {
			joined = true;
			clearTimeout(timer);
			if (entries.length) {
				// Theirs in place of ours, which can't be undone back into it.
				for (const n of scene.root.children.filter(shared)) scene.root.remove(n), gone.push(n);
				history.done.length = history.undone.length = 0;
				last = new Map();
			}
		}
		const theirs = new Map(entries.map((e) => [e[0], e]));
		if (entries.length) take(entries);
		else if (channel.keeps) scan(), (out = out.then(() => say({ do: 'set', doc: [] }))); // Even an empty scene is one: others wait for it.
		// What was done while the connection was down.
		send([...doc.values()].filter((e) => { const t = theirs.get(e[0]); return !t || t[2] < e[2] || (t[2] === e[2] && t[3] < e[3]); }));
		for (const m of held.splice(0)) hear(m);
	};
	const hear = (m: Message): void => {
		if (m.do === 'here') {
			if (!people.has(m.who)) tell(`${String(m.name).slice(0, 40)} is here`), (greet = true);
			people.set(m.who, { name: String(m.name).slice(0, 40), color: String(m.color), on: Array.isArray(m.on) ? m.on : [], at: Date.now() });
			crowd();
		} else if (m.do === 'bye') people.delete(m.who), crowd();
		else if (m.do === 'hello') {
			if (channel.keeps) return;
			if (!joined) {
				// Two came at once: the first by name goes first, and the other asks again.
				if (m.who > me) return held.push(m), say({ do: 'hello', who: me });
				clearTimeout(timer);
				timer = setTimeout(ask, 900);
				return;
			}
			if (!state.playing) scan();
			(out = out.then(async () => say({ do: 'state', to: m.who, doc: [...doc.values()], assets: await assetsOf([...doc.values()], true) })));
		} else if (m.do === 'state') {
			if (m.to !== me) return;
			if (state.playing) held.push(m);
			else out = out.then(async () => {
				for (const a of m.assets) await receive(a);
				join(m.doc);
			}).catch((e: Error) => tell(`Can’t read what is shared: ${e.message}`));
		} else if (!joined || state.playing) held.push(m);
		else if (m.do === 'asset') void receive(m.asset).catch((e: Error) => tell(`Can’t read what is shared: ${e.message}`));
		else take(m.doc);
	};
	const ask = (): void => {
		say({ do: 'hello', who: me });
		// Nobody answers: this one is the first.
		if (!joined && !channel.keeps) clearTimeout(timer), (timer = setTimeout(() => join([]), 700));
	};
	channel.onmessage = (s) => {
		try {
			hear(JSON.parse(s) as Message);
		} catch (e) {
			tell(`Can’t read what is shared: ${(e as Error).message}`);
		}
	};
	channel.onstate = (open, why) => {
		list.classList.toggle('off', !open);
		if (!open) return people.clear(), crowd(), (list.title = 'Not connected'), tell(`Not connected: ${why ?? 'it will try again'}`);
		// What was sent while it was down may be lost.
		sent.clear();
		ask();
	};
	/** Tells who is here, and what they have. By a timer of its own: a tab that isn't seen draws nothing, but is still here. */
	const here = (): void => {
		if (!joined) return;
		say({ do: 'here', who: me, name, color, on: on ? on.split(',') : [] });
		for (const [who, p] of people) if (Date.now() - p.at > 150000) people.delete(who), crowd();
	}, beat = setInterval(here, 3000), bye = (): void => say({ do: 'bye', who: me }), page = globalThis as Partial<Pick<Window, 'addEventListener' | 'removeEventListener'>>;
	page.addEventListener?.('pagehide', bye);
	crowd();
	if (channel.open) channel.onstate(true);
	return {
		buttons: [list],
		update() {
			const t = performance.now();
			if (t < next || state.playing) return;
			next = Math.max(t + 100, t + 20 * took);
			for (const m of held.splice(0)) hear(m);
			if (!joined) return;
			scan();
			// In a large scene less often, so that it stays a small part of the time.
			took = performance.now() - t;
			const now = picked().map(idOf).join();
			if (now !== on || greet) (on = now), (greet = false), here();
		},
		dispose() {
			clearTimeout(timer), clearInterval(beat);
			page.removeEventListener?.('pagehide', bye);
			bye();
			channel.onmessage = channel.onstate = null;
			channel.close();
			for (const n of [...gone, ...nodes.values()]) if (!n.parent && n !== scene.root) n.dispose();
		},
	};
};
