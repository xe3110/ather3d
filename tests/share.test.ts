import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { SceneGraph, SceneNode, pbrMaterial, type MeshAttachment } from '../src/core/index.ts';
import { publishTool, roomChannel, shareTool, type Channel, type EditorKit } from '../src/editor/index.ts';
import { createHistory } from '../src/editor/history.ts';
import { HeadlessMockBackend } from '../src/hal/index.ts';
import { serveRooms } from '../src/host/index.ts';
import { Renderer, createBoxGeometry, registerMaterial, uploadGeometry, uploadTexture } from '../src/renderer/index.ts';

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const until = async (what: string, ok: () => boolean, most = 8000): Promise<void> => {
	for (const end = Date.now() + most; !ok(); await wait(15)) assert.ok(Date.now() < end, `${what}: not in time`);
};
/** An editor's insides without its page. */
const person = async (channel: Channel, name: string) => {
	const scene = new SceneGraph(), renderer = new Renderer({ backend: new HeadlessMockBackend() }), camera = new SceneNode({ name: 'Camera' }), said: string[] = [], marks = new Map<SceneNode, string>(), owned: { release(): void }[] = [], state = { playing: false };
	scene.root.add(camera);
	const h = (_: string, props: object = {}) => ({ style: {}, classList: { toggle() {} }, replaceChildren() {}, append() {}, ...props });
	let picked: SceneNode[] = [];
	const history = createHistory(() => {}), editor = { get selected() { return picked[0] ?? null; }, set selected(n) { picked = n ? [n] : []; }, toGLB: async () => new TextEncoder().encode('glTF and more') };
	const kit = { scene, renderer, camera, state, history, editor, picked: () => picked, tell: (t: string) => said.push(t), inspect() {}, refresh() {}, mark: (n: SceneNode, c: string | null, t = '') => (c ? marks.set(n, t) : marks.delete(n)), own: (x: { release(): void }) => owned.push(x), h } as unknown as EditorKit;
	const box = (label: string, x = 0, parent = scene.root): SceneNode => {
		const n = new SceneNode({ name: label, position: [x, 0, 0], attachment: { kind: 'mesh', geometry: uploadGeometry(scene, renderer, label, createBoxGeometry(1)), material: registerMaterial(scene, label, pbrMaterial({ baseColor: [1, 0, 0, 1], metallic: 0, roughness: 0.5 })), castShadow: false, receiveShadow: false } });
		parent.add(n);
		return n;
	};
	const open = () => shareTool(channel, { name })(kit);
	return { scene, renderer, kit, said, marks, history, state, box, open, pick: (...n: SceneNode[]) => (picked = n), picked: () => picked, find: (label: string) => find(scene.root, label) };
};
type Person = Awaited<ReturnType<typeof person>>;
const find = (n: SceneNode, label: string): SceneNode | undefined => (n.name === label ? n : n.children.map((c) => find(c, label)).find(Boolean));
/** All of a scene that people see, in no order. */
const looks = (p: Person): string => {
	const one = (n: SceneNode): string => {
		const a = n.attachment, m = a?.kind === 'mesh' ? [[...a.geometry.value.positions].length, Object.entries(a.material.value).filter(([, v]) => typeof v !== 'object' || Array.isArray(v)).sort()] : a;
		return JSON.stringify([n.name, n.visible, [...n.position], [...n.quaternion], [...n.scale], Object.entries(n.extras ?? {}).sort(), m, n.children.filter((c) => c.name !== 'Camera').map(one).sort()]);
	};
	return one(p.scene.root);
};
/** Carries messages between `all`, each a while later, in order from each one. */
const hub = (late = 0) => {
	const all: Channel[] = [];
	return (): Channel => {
		let line = Promise.resolve();
		const c: Channel = { open: true, onmessage: null, onstate: null, send: (t) => void (line = line.then(() => wait(Math.random() * late)).then(() => all.forEach((o) => o !== c && o.onmessage?.(t)))), close: () => void all.splice(all.indexOf(c), 1) };
		all.push(c);
		return c;
	};
};
const run = (tools: { update?(): void }[]): (() => void) => {
	const t = setInterval(() => tools.forEach((x) => x.update?.()), 20);
	return () => clearInterval(t);
};

test('share: another gets the scene, and changes, undo and removal go both ways', async () => {
	const channel = hub(), a = await person(channel(), 'Ann'), b = await person(channel(), 'Ben');
	const crate = a.box('Crate', 2), m = crate.attachment as MeshAttachment;
	const picture = uploadTexture(a.scene, a.renderer, 'dots', { width: 2, height: 1, format: 'rgba8unorm', data: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]) } as never);
	Object.assign(m.material.value, { baseColorTexture: picture });
	crate.extras = { scripts: [{ name: 'spin', values: { speed: 2 } }], 'a.b': 1 };
	const lamp = new SceneNode({ name: 'Lamp', position: [0, 3, 0], attachment: { kind: 'point-light', color: [1, 1, 1], intensity: 10 } });
	crate.add(lamp);
	b.box('What Ben had');
	const ta = a.open();
	const stop = run([ta]);
	await wait(900);
	const tb = b.open(), more = run([tb]);
	try {
		await until('the scene', () => looks(a) === looks(b) && !!b.find('Crate')?.attachment);
		assert.equal(b.find('What Ben had'), undefined);
		const theirs = b.find('Crate')!, bm = theirs.attachment as MeshAttachment;
		assert.deepEqual([...((bm.material.value as unknown as { baseColorTexture: { value: { data: Uint8Array } } }).baseColorTexture.value.data)], [1, 2, 3, 4, 5, 6, 7, 8]);
		assert.deepEqual([...bm.geometry.value.indices], [...m.geometry.value.indices]);
		assert.equal(b.find('Lamp')!.parent, theirs);

		b.history.run({ label: 'move', redo: () => theirs.setPosition(5, 0, 0), undo: () => theirs.setPosition(2, 0, 0) });
		Object.assign(bm.material.value, { roughness: 0.1 });
		await until('moved', () => crate.position[0] === 5 && m.material.value.roughness === 0.1);
		b.history.undo();
		await until('undone', () => crate.position[0] === 2);
		crate.extras = { 'a.b': 1 };
		lamp.attach({ kind: 'point-light', color: [0, 1, 0], intensity: 4 });
		await until('light and extras', () => (b.find('Lamp')!.attachment as { intensity: number }).intensity === 4 && !('scripts' in theirs.extras!));

		a.pick(crate);
		await until('who has it', () => b.marks.get(theirs) === 'Ann');
		b.pick(theirs);
		a.scene.root.remove(crate);
		await until('removed', () => !theirs.parent && !b.picked().length);
		a.scene.root.add(crate);
		await until('back, with what is in it', () => theirs.parent === b.scene.root && b.find('Lamp')?.parent === theirs);

		// What moves while it plays is no change.
		a.state.playing = true;
		crate.setPosition(9, 9, 9);
		await wait(300);
		assert.equal(theirs.position[0], 2);
		theirs.setScale(2, 2, 2);
		await wait(200);
		crate.setPosition(2, 0, 0);
		a.state.playing = false;
		await until('after playing', () => crate.scale[0] === 2 && looks(a) === looks(b));
	} finally {
		stop(), more(), ta.dispose!(), tb.dispose!();
	}
	assert.ok(![...a.said, ...b.said].some((s) => s.startsWith('Can’t') || s.startsWith('Not')), String([a.said, b.said]));
});

test('share: two who come at once end up with one scene, and one who comes later gets it', async () => {
	const channel = hub(5), all = [await person(channel(), 'A'), await person(channel(), 'B')];
	all.forEach((p, i) => p.box(`From ${i}`));
	const tools = all.map((p) => p.open()), stops = tools.map((t) => run([t]));
	await until('together', () => looks(all[0]!) === looks(all[1]!) && all[0]!.scene.root.children.length === 2);
	const c = await person(channel(), 'C'), t = c.open();
	stops.push(run([t]));
	await until('later', () => looks(c) === looks(all[0]!));
	stops.forEach((s) => s()), [...tools, t].forEach((x) => x.dispose!());
});

test('share: whatever four people do at once, and however late it arrives, all see the same', async () => {
	const channel = hub(60), people = await Promise.all(['A', 'B', 'C', 'D'].map((n) => person(channel(), n)));
	for (let i = 0; i < 4; i++) people[0]!.box(`n${i}`, i);
	const tools = [people[0]!.open()], stops = [run(tools)];
	await wait(800);
	for (const p of people.slice(1)) tools.push(p.open()), stops.push(run([tools.at(-1)!]));
	await until('joined', () => people.every((p) => looks(p) === looks(people[0]!)));
	let seed = 7;
	const random = (n: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), Math.floor((seed / 0x7fffffff) * n));
	for (let i = 0; i < 260; i++) {
		const p = people[random(4)]!, nodes: SceneNode[] = [], visit = (n: SceneNode): void => n.children.forEach((c) => c.name !== 'Camera' && (nodes.push(c), visit(c)));
		visit(p.scene.root);
		const n = nodes[random(nodes.length)], o = nodes[random(nodes.length)], what = random(8);
		if (!n || what === 0) p.box(`new${i}`, i);
		else if (what === 1 && nodes.length > 6) n.parent!.remove(n);
		else if (what === 2) n.name = `r${i}`;
		else if (what === 3 && n.attachment?.kind === 'mesh') Object.assign(n.attachment.material.value, { roughness: random(100) / 100 });
		else if (what === 4) {
			// Two at once can put each other's node under their own.
			let inside = false;
			for (let k: SceneNode | null = o!; k; k = k.parent) inside ||= k === n;
			if (!inside) n.parent!.remove(n), o!.add(n);
		} else if (what === 5) n.extras = random(3) ? { ...n.extras, tag: i } : {};
		else n.setPosition(random(9), random(9), random(9));
		if (i % 3 === 0) await wait(12);
	}
	try {
		await until('the same', () => people.every((p) => looks(p) === looks(people[0]!)));
	} catch {
		const [x, y] = [people[0]!, people.find((p) => looks(p) !== looks(people[0]!))!].map((p) => looks(p).split('[\\'));
		assert.deepEqual(y, x);
	}
	await wait(400);
	assert.ok(people.every((p) => looks(p) === looks(people[0]!)));
	const count = (n: SceneNode): number => n.children.reduce((s, c) => s + count(c), 1);
	assert.ok(count(people[0]!.scene.root) > 5);
	assert.deepEqual(people.flatMap((p) => p.said.filter((s) => /Can’t|Not shared/.test(s))), []);
	stops.forEach((s) => s()), tools.forEach((t) => t.dispose!());
});

test('host: a room is kept, survives a restart, and people come back to it by themselves', async () => {
	const folder = await mkdtemp(join(tmpdir(), 'ather3d-'));
	let host = await serveRooms({ folder, port: 0, key: 'open' });
	const port = host.port, url = `ws://127.0.0.1:${port}/rooms/garden`, stops: (() => void)[] = [], tools: { dispose?(): void }[] = [];
	const enter = async (name: string, key = 'open', fill?: (p: Person) => void): Promise<Person> => {
		const p = await person(roomChannel(url, key), name);
		fill?.(p);
		const t = p.open();
		tools.push(t), stops.push(run([t]));
		return p;
	};
	try {
		const [a, b] = await Promise.all([enter('Ann', 'open', (p) => p.box('Tree', 1)), enter('Ben', 'open', (p) => p.box('Bush', 1))]);
		await until('one scene', () => looks(a) === looks(b) && a.scene.root.children.length === 2);
		const bad = await enter('Eve', 'wrong');
		await until('kept out', () => bad.said.some((s) => s.includes('the key is wrong')));
		assert.equal(bad.scene.root.children.length, 1);

		const tree = a.scene.root.children.find((c) => c.name !== 'Camera')!;
		tree.setPosition(4, 0, 0);
		await until('moved', () => b.find(tree.name)!.position[0] === 4);
		await host.close();
		await until('told', () => a.said.some((s) => s.startsWith('Not connected')));
		// Done while nobody is connected.
		tree.setPosition(6, 0, 0), a.box('Made offline', 3), (b.find(tree.name)!.name = 'Renamed offline');
		await wait(200);
		host = await serveRooms({ folder, port, key: 'open' });
		await until('again', () => looks(a) === looks(b) && b.find('Renamed offline')?.position[0] === 6 && !!b.find('Made offline')?.attachment, 15000);
		stops.splice(0).forEach((s) => s()), tools.splice(0).forEach((t) => t.dispose!());
		await wait(100);
		await host.close();
		host = await serveRooms({ folder, port, key: 'open' });
		const late = await enter('Cat');
		await until('from the disk', () => looks(late) === looks(a));
	} finally {
		stops.forEach((s) => s()), tools.forEach((t) => t.dispose!());
		await host.close();
		await rm(folder, { recursive: true });
	}
});

test('host: scenes are published with the key only, and nothing else can be reached', async () => {
	const folder = await mkdtemp(join(tmpdir(), 'ather3d-')), site = join(folder, 'site');
	await mkdir(join(site, 'js'), { recursive: true });
	await writeFile(join(site, 'index.html'), '<p>Hi'), await writeFile(join(site, 'js', 'a.js'), '1'), await writeFile(join(site, '.env'), 'secret'), await writeFile(join(folder, 'outside.txt'), 'secret');
	const host = await serveRooms({ folder: join(folder, 'data'), site, port: 0, key: 'open', most: 0.01 }), at = `http://127.0.0.1:${host.port}`, open = await serveRooms({ folder: join(folder, 'open'), port: 0 });
	const put = (name: string, key: string, body: string, headers = {}): Promise<number> => fetch(`${at}/scenes/${name}.glb`, { method: 'PUT', body, headers: { authorization: `Bearer ${key}`, ...headers } }).then((r) => r.status);
	/** As typed, which `fetch()` would tidy up. */
	const raw = (text: string, port = host.port): Promise<string> => new Promise((done) => {
		let s = '';
		const c = connect(port, '127.0.0.1', () => c.write(text));
		c.on('data', (b) => (s += b.toString('latin1'))), c.on('close', () => done(s)), c.on('error', () => done(s));
		setTimeout(() => c.destroy(), 500);
	});
	try {
		const p = await person(roomChannel(`ws://127.0.0.1:${host.port}/rooms/x`, 'open'), 'Ann'), buttons = publishTool(at, { key: 'open', page: (s) => `https://see.example/?${s}` })(p.kit).buttons as unknown as { onclick(): Promise<void>; href: string; value: string }[];
		buttons[0]!.value = 'my garden';
		await buttons[1]!.onclick();
		assert.match(p.said.at(-1)!, /Not published: a name has letters/);
		buttons[0]!.value = 'garden';
		await buttons[1]!.onclick();
		assert.equal(buttons[2]!.href, `https://see.example/?${at}/scenes/garden.glb`);
		const got = await fetch(`${at}/scenes/garden.glb`, { headers: { origin: 'https://elsewhere.example' } });
		assert.deepEqual([await got.text(), got.headers.get('content-type'), got.headers.get('access-control-allow-origin')], ['glTF and more', 'model/gltf-binary', 'https://elsewhere.example']);
		assert.deepEqual(await Promise.all([put('a', 'wrong', 'glTF'), put('a', 'open', 'text'), put('a', 'open', 'glTF', { origin: 'https://elsewhere.example' }), put('..%2Fa', 'open', 'glTF')]), [403, 400, 403, 405]);
		assert.ok([413, 'cut'].includes(await put('a', 'open', `glTF${'x'.repeat(20000)}`).catch(() => 'cut' as const)));
		assert.deepEqual(await readdir(join(folder, 'data', 'scenes')), ['garden.glb']);
		assert.deepEqual([await (await fetch(at)).text(), (await fetch(`${at}/js/a.js`)).headers.get('content-type')], ['<p>Hi', 'text/javascript']);
		for (const path of ['/../outside.txt', '/%2e%2e/outside.txt', '/..%2foutside.txt', '/..%5coutside.txt', '/.env', '/js/../../outside.txt', '/%00', '/%', '//etc/passwd']) {
			const s = await raw(`GET ${path} HTTP/1.1\r\nhost: 127.0.0.1\r\nconnection: close\r\n\r\n`);
			assert.match(s, /^HTTP\/1.1 40[04]/, path);
			assert.ok(!s.includes('secret'), path);
		}
		const upgrade = (headers: string, port?: number, room = 'unasked'): Promise<string> => raw(`GET /rooms/${room} HTTP/1.1\r\nconnection: Upgrade\r\nupgrade: websocket\r\nsec-websocket-version: 13\r\nsec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==\r\n${headers}\r\n\r\n`, port);
		assert.match(await upgrade('host: a.example'), /101[^]*s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=/);
		assert.match(await upgrade('host: a.example\r\norigin: https://b.example'), / 403 /);
		assert.match(await upgrade('host: a.example', undefined, '..'), / 404 /);
		// Without a key: only by this computer's own names, even if the page's name leads here.
		assert.match(await upgrade('host: evil.example\r\norigin: http://evil.example', open.port), / 403 /);
		assert.match(await upgrade('host: localhost:1\r\norigin: http://localhost:5173', open.port), / 101 /);
		// Asking for a room without its key makes nothing.
		assert.deepEqual(await readdir(join(folder, 'data', 'rooms')), ['x']);
		await assert.rejects(() => serveRooms({ folder, host: '0.0.0.0', port: 0 }), /needs a key/);
		p.open().dispose!();
	} finally {
		await host.close(), await open.close();
		await rm(folder, { recursive: true });
	}
});
