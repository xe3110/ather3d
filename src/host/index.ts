// A server for the editor, for Node: rooms where several work on one scene (`shareTool()`), kept on disk, and scenes put
// online (`publishTool()`) next to the page that shows them. It needs no package.

interface Socket { write(b: Uint8Array | string): boolean; end(b?: Uint8Array | string): void; destroy(): void; on(e: string, f: (b: Uint8Array) => void): void; setTimeout(ms: number): void; readonly writableLength: number }
interface Request extends AsyncIterable<Uint8Array> { readonly url: string; readonly method: string; readonly headers: Readonly<Record<string, string | undefined>> }
interface Response { writeHead(code: number, headers?: Record<string, string>): Response; end(b?: Uint8Array | string): void }
interface Server { listen(port: number, host: string, ready: () => void): void; on(e: string, f: (...a: never[]) => void): void; close(done: () => void): void; closeAllConnections(): void; address(): { port: number } }
interface Files { readFile(p: string): Promise<Uint8Array>; writeFile(p: string, b: Uint8Array | string): Promise<void>; rename(a: string, b: string): Promise<void>; mkdir(p: string, o: { recursive: true }): Promise<unknown>; readdir(p: string): Promise<string[]>; unlink(p: string): Promise<void> }

export interface HostOptions {
	/** Where scenes and rooms are kept. */
	readonly folder: string;
	/** Default 8787; 0: any that is free. */
	readonly port?: number;
	/** Which of the computer's addresses it answers at: by default `127.0.0.1`, only this computer. `0.0.0.0`: all of them, which needs a `key`. */
	readonly host?: string;
	/** Whoever changes anything must know it. Anyone can see published scenes. Behind HTTPS, or it can be read on the way. */
	readonly key?: string;
	/** A folder of files to serve: your built page. */
	readonly site?: string;
	/** Pages from elsewhere that may connect, such as `https://edit.example.com`. By default those of the same host name, at any port. */
	readonly origins?: readonly string[];
	/** The largest message or scene, in megabytes (default 128). */
	readonly most?: number;
}
export interface Host { readonly port: number; close(): Promise<void> }

type Entry = [key: string, value: string, clock: number, by: string];
interface Client { who: string; send(text: string): void; end(code?: number): void }
interface Room { readonly doc: Map<string, Entry>; readonly assets: Map<string, unknown[]>; readonly clients: Set<Client>; /** Those who wait for the first to say what the scene is. */ readonly queue: Client[]; first: Client | null; /** Someone has said what the scene is. */ ready: boolean; dirty: boolean; saving: Promise<void>; timer?: ReturnType<typeof setTimeout> | undefined }

const TYPES: Readonly<Record<string, string>> = { html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif', wasm: 'application/wasm', glb: 'model/gltf-binary', gltf: 'model/gltf+json', ktx2: 'image/ktx2', hdr: 'image/vnd.radiance', mp3: 'audio/mpeg', ico: 'image/x-icon', woff2: 'font/woff2' };
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11', NAME = /^[\w-]{1,64}$/;

/** Starts it. `ws://…/rooms/<name>` is a room, `/scenes/<name>.glb` a published scene, everything else a file of `site`. */
export async function serveRooms({ folder, port = 8787, host = '127.0.0.1', key = '', site, origins, most = 128 }: HostOptions): Promise<Host> {
	const node = (globalThis as unknown as { process?: { getBuiltinModule?(name: string): unknown } }).process?.getBuiltinModule;
	if (!node) throw new Error('ather3d: serveRooms() runs in Node 22 or later');
	const http = node('http') as { createServer(f: (q: Request, r: Response) => void): Server }, crypto = node('crypto') as { createHash(n: string): { update(s: string): { digest(): Uint8Array; digest(e: string): string } }; timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean }, files = node('fs/promises') as Files, path = node('path') as { join(...p: string[]): string; resolve(...p: string[]): string; sep: string };
	if (!key && !/^(127\.|localhost$|::1$)/.test(host)) throw new Error('ather3d: a server that others can reach needs a key');
	const limit = most * 1048576, scenes = path.join(folder, 'scenes'), kept = path.join(folder, 'rooms'), rooms = new Map<string, Promise<Room>>(), sockets = new Set<Client>();
	await files.mkdir(scenes, { recursive: true });
	const sha = (s: string): Uint8Array => crypto.createHash('sha256').update(s).digest(), right = (k: string): boolean => crypto.timingSafeEqual(sha(k), sha(key));
	/** Written beside and then put in place, so that a crash leaves the old one. */
	const write = async (to: string, b: Uint8Array | string): Promise<void> => (await files.writeFile(`${to}.new`, b), files.rename(`${to}.new`, to));
	/** Another site's page must not reach in, not even on this computer. */
	const welcome = ({ headers: { origin, host: at = '' } }: Request): boolean => {
		// Without a key, only by this computer's own names: a page elsewhere could have its name lead here.
		if (!key && !/^(localhost|127\.[\d.]+|\[::1\])(:\d+)?$/.test(at)) return false;
		if (!origin) return true;
		if (origins) return origins.includes(origin) || origin.replace(/^https?:\/\//, '') === at;
		try {
			return new URL(origin).hostname === new URL(`http://${at}`).hostname;
		} catch {
			return false;
		}
	};

	const roomOf = (name: string): Promise<Room> => rooms.get(name) ?? (rooms.set(name, (async () => {
		const at = path.join(kept, name), room: Room = { doc: new Map(), assets: new Map(), clients: new Set(), queue: [], first: null, ready: false, dirty: false, saving: Promise.resolve() };
		await files.mkdir(at, { recursive: true });
		for (const f of await files.readdir(at)) if (f.endsWith('.json')) {
			const v = JSON.parse(new TextDecoder().decode(await files.readFile(path.join(at, f)))) as unknown[];
			if (f === 'doc.json') for (const e of v as Entry[]) room.doc.set(e[0], e);
			else room.assets.set(f.slice(0, -5), v);
		}
		room.ready = !!room.doc.size;
		return room;
	})()), rooms.get(name)!);
	const save = (name: string, room: Room, wait = 1000): void => {
		if (wait && room.timer) return;
		clearTimeout(room.timer);
		room.timer = setTimeout(() => {
			room.timer = undefined;
			if (!room.dirty) return;
			room.dirty = false;
			const doc = JSON.stringify([...room.doc.values()]);
			room.saving = room.saving.then(() => write(path.join(kept, name, 'doc.json'), doc)).catch((e: Error) => console.error(`ather3d: room ${name} was not saved: ${e.message}`));
		}, wait);
	};
	const state = (room: Room, to: Client): void => to.send(JSON.stringify({ do: 'state', to: to.who, doc: [...room.doc.values()], assets: [...room.assets.values()] }));
	const hear = (name: string, room: Room, from: Client, text: string): void => {
		const m = JSON.parse(text) as { do: string; who?: string; doc?: Entry[]; asset?: [string, string, string] };
		const others = (): void => { for (const c of room.clients) if (c !== from) c.send(text); };
		if (m.do === 'hello') {
			from.who = String(m.who);
			// Of those who come to an empty room, the first brings the scene, and the others wait for it.
			if (!room.ready && room.first && room.first !== from) return void room.queue.push(from);
			if (!room.ready) room.first = from;
			state(room, from);
		} else if (m.do === 'set' && Array.isArray(m.doc)) {
			for (const e of m.doc) {
				if (!Array.isArray(e) || e.length !== 4 || typeof e[0] !== 'string' || typeof e[1] !== 'string' || !Number.isSafeInteger(e[2]) || typeof e[3] !== 'string') return from.end(1008);
				const old = room.doc.get(e[0]);
				if (!old || old[2] < e[2] || (old[2] === e[2] && old[3] < e[3])) room.doc.set(e[0], e);
			}
			(room.dirty = room.ready = true), (room.first = null);
			save(name, room);
			for (const c of room.queue.splice(0)) state(room, c);
			others();
		} else if (m.do === 'asset' && Array.isArray(m.asset)) {
			const [id] = m.asset;
			if (!NAME.test(id) || id === 'doc') return from.end(1008);
			room.assets.set(id, m.asset);
			room.saving = room.saving.then(() => write(path.join(kept, name, `${id}.json`), JSON.stringify(m.asset))).catch((e: Error) => console.error(`ather3d: room ${name} was not saved: ${e.message}`));
			others();
		} else if (m.do === 'here' || m.do === 'bye') others();
	};
	const leave = (name: string, room: Room, c: Client): void => {
		room.clients.delete(c), sockets.delete(c);
		const i = room.queue.indexOf(c);
		if (i >= 0) room.queue.splice(i, 1);
		if (room.first === c) {
			room.first = null;
			const next = room.queue.shift();
			if (next) (room.first = next), state(room, next);
		}
		for (const o of room.clients) if (c.who) o.send(JSON.stringify({ do: 'bye', who: c.who }));
		if (room.clients.size) return;
		room.ready = !!room.doc.size;
		save(name, room, 0);
		// Shapes and pictures that nothing has any more go when the last one leaves.
		const all = [...room.doc.values()].map((e) => e[1]).join();
		for (const id of room.assets.keys()) if (!all.includes(id)) room.assets.delete(id), (room.saving = room.saving.then(() => files.unlink(path.join(kept, name, `${id}.json`))).catch(() => {}));
	};

	const frame = (code: number, body: Uint8Array): Uint8Array => {
		const n = body.length, head = n < 126 ? 2 : n < 65536 ? 4 : 10, out = new Uint8Array(head + n), v = new DataView(out.buffer);
		(out[0] = 0x80 | code), (out[1] = n < 126 ? n : n < 65536 ? 126 : 127);
		if (head === 4) v.setUint16(2, n);
		else if (head === 10) v.setBigUint64(2, BigInt(n));
		out.set(body, head);
		return out;
	};
	/** Reads messages off a socket, and hands on whole ones. */
	const talk = (socket: Socket, name: string): ((b: Uint8Array) => void) => {
		let room: Room | null = null, asked = false, work = Promise.resolve();
		let chunks: Uint8Array[] = [], size = 0, parts: Uint8Array[] = [], alive = true, over = false;
		const c: Client = {
			who: '',
			// One that doesn't read would fill the memory.
			send: (text) => void (over || (socket.writableLength > limit * 2 ? c.end(1013) : socket.write(frame(1, new TextEncoder().encode(text))))),
			end(code = 1000) {
				if (over) return;
				over = true;
				socket.end(frame(8, new Uint8Array([code >> 8, code & 255])));
				setTimeout(() => socket.destroy(), 1000);
				gone();
			},
		};
		const beat = setInterval(() => (alive ? ((alive = false), socket.write(frame(9, new Uint8Array()))) : (socket.destroy(), gone())), 30000);
		let left = false;
		const late = setTimeout(() => room ?? c.end(4001), 10000);
		/** The key comes first: until then nothing is made, opened or told. */
		const take = async (text: string): Promise<void> => {
			if (over) return;
			if (room) return hear(name, room, c, text);
			const m = JSON.parse(text) as { do?: string; key?: string };
			if (m.do !== 'key' || !right(String(m.key ?? ''))) return c.end(4001);
			asked = true;
			const r = await roomOf(name);
			if (!over) (room = r), r.clients.add(c);
		};
		const gone = (): void => {
			if (left) return;
			(left = over = true), clearInterval(beat), clearTimeout(late);
			if (room) leave(name, room, c);
			else sockets.delete(c);
		};
		/** The first `n` bytes that wait, without taking them; `null`: not there yet. */
		const peek = (n: number): Uint8Array | null => {
			if (size < n) return null;
			if (chunks[0]!.length < n) {
				const all = new Uint8Array(size);
				let o = 0;
				for (const b of chunks) all.set(b, o), (o += b.length);
				chunks = [all];
			}
			return chunks[0]!;
		};
		sockets.add(c);
		socket.setTimeout(0);
		socket.on('error', gone), socket.on('close', gone), socket.on('end', () => (gone(), socket.destroy()));
		const read = (b: Uint8Array): void => {
			chunks.push(b), (size += b.length), (alive = true);
			while (!over) {
				const start = peek(2);
				if (!start) return;
				const short = start[1]! & 127, head = short < 126 ? 6 : short === 126 ? 8 : 14, h = peek(head);
				if (!h) return;
				const v = new DataView(h.buffer, h.byteOffset), n = short < 126 ? short : short === 126 ? v.getUint16(2) : Number(v.getBigUint64(2)), code = h[0]! & 15;
				// Clients' frames are masked, by the rules.
				if (!(h[1]! & 128) || h[0]! & 0x70) return c.end(1002);
				if (n + parts.reduce((s, p) => s + p.length, 0) > (asked ? limit : 4096)) return c.end(asked ? 1009 : 4001);
				const all = peek(head + n);
				if (!all) return;
				const body = all.slice(head, head + n), mask = all.slice(head - 4, head);
				for (let i = 0; i < n; i++) body[i]! ^= mask[i & 3]!;
				(chunks = [all.subarray(head + n)]), (size -= head + n);
				if (code === 8) return c.end();
				if (code === 9) socket.write(frame(10, body));
				else if (code < 3) {
					if (code ? parts.length : !parts.length) return c.end(1002);
					parts.push(body);
					if (!(h[0]! & 128)) {
						if (!body.length) return c.end(1002);
						continue;
					}
					const whole = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
					let o = 0;
					for (const p of parts) whole.set(p, o), (o += p.length);
					parts = [];
					work = work.then(() => take(new TextDecoder().decode(whole))).catch((e: Error) => {
						if (!room && asked) console.error(`ather3d: room ${name} can’t be opened: ${e.message}`), rooms.delete(name);
						c.end(1007);
					});
				} else if (code !== 10) return c.end(1002);
			}
		};
		socket.on('data', read);
		return read;
	};

	const answer = async (q: Request, r: Response): Promise<void> => {
		const at = decodeURIComponent(new URL(q.url, 'http://x').pathname), scene = /^\/scenes\/([^/]+)\.glb$/.exec(at)?.[1], ok = welcome(q), cors: Record<string, string> = q.headers.origin && (ok || scene) ? { 'access-control-allow-origin': q.headers.origin, vary: 'origin' } : {};
		const end = (code: number, b: Uint8Array | string = '', type = 'text/plain; charset=utf-8'): void => r.writeHead(code, { ...cors, 'content-type': type, 'x-content-type-options': 'nosniff' }).end(b);
		if (scene !== undefined && !NAME.test(scene)) return end(400, 'a name has letters, digits, - and _ only');
		if (q.method === 'OPTIONS') return void r.writeHead(ok ? 204 : 403, { ...cors, 'access-control-allow-methods': 'GET, PUT', 'access-control-allow-headers': 'authorization, content-type' }).end();
		if (q.method === 'PUT' && scene) {
			if (!ok || !right((q.headers.authorization ?? '').replace(/^Bearer /, ''))) return end(403, 'the key is wrong');
			const parts: Uint8Array[] = [];
			let size = 0;
			for await (const b of q) if ((size += b.length) > limit) return end(413, 'too large');
			else parts.push(b);
			const all = new Uint8Array(size);
			let o = 0;
			for (const p of parts) all.set(p, o), (o += p.length);
			if (new TextDecoder().decode(all.subarray(0, 4)) !== 'glTF') return end(400, 'not a .glb file');
			await write(path.join(scenes, `${scene}.glb`), all);
			return end(201, at);
		}
		if (q.method !== 'GET' && q.method !== 'HEAD') return end(405);
		const root = site && path.resolve(site), file = scene ? path.join(scenes, `${scene}.glb`) : root && path.resolve(root, `.${at.endsWith('/') ? `${at}index.html` : at}`);
		// Nothing outside of the folder, and nothing hidden.
		if (!file || (!scene && (!file.startsWith(root + path.sep) || file.startsWith(path.resolve(folder) + path.sep) || /[\\/]\./.test(file.slice(root!.length))))) return end(404, 'not found');
		try {
			const b = await files.readFile(file);
			end(200, q.method === 'HEAD' ? '' : b, TYPES[file.slice(file.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream');
		} catch {
			end(404, 'not found');
		}
	};
	const server = http.createServer((q, r) => void answer(q, r).catch(() => r.writeHead(400).end()));
	server.on('upgrade', (q: Request, socket: Socket, first: Uint8Array) => {
		const name = /^\/rooms\/([\w-]{1,64})$/.exec(q.url.split('?')[0]!)?.[1], id = q.headers['sec-websocket-key'];
		socket.on('error', () => {});
		if (!name || !id || !welcome(q)) return socket.end(`HTTP/1.1 ${name ? 403 : 404} No\r\nconnection: close\r\n\r\n`);
		socket.write(`HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: ${crypto.createHash('sha1').update(id + GUID).digest('base64')}\r\n\r\n`);
		const read = talk(socket, name);
		if (first.length) read(first);
	});
	await new Promise<void>((ready, failed) => (server.on('error', failed as never), server.listen(port, host, ready)));
	return {
		port: server.address().port,
		async close() {
			for (const c of sockets) c.end(1001);
			await new Promise<void>((done) => (server.close(done), server.closeAllConnections()));
			for (const [name, r] of rooms) {
				const room = await r;
				clearTimeout(room.timer);
				await room.saving;
				if (room.dirty) await write(path.join(kept, name, 'doc.json'), JSON.stringify([...room.doc.values()]));
				room.dirty = false;
			}
		},
	};
}
