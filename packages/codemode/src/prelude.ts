import type {
	AssetsApi,
	AtherApi,
	AuditApi,
	Body,
	Bounds,
	CodeModeGlobals,
	ConsoleApi,
	DuplicateGroup,
	Estimate,
	Instance,
	LightInfo,
	LightInit,
	NodeInit,
	NodeRef,
	Quat,
	ResourceInfo,
	RGBA,
	RayHit,
	SceneApi,
	Shape,
	Simulated,
	Solid,
	Vec3,
} from './sdk-types.ts';
import type { AttachmentSpec, GeometryPrimitive, LightSnapshot, MaterialT, Mutation, PoseT, QueryResult, SceneQuery, SceneSnapshot, SimulateResult, SlimSnapshot, SolidPart } from '@ather3d/devtools-bridge/protocol';

/**
 * Installs the CodeMode globals INSIDE the sandbox realm. This function is
 * serialised with `Function.prototype.toString()` and evaluated in a fresh `vm`
 * context, so it must be fully self-contained: no imports or outer bindings at
 * runtime (type-only imports are erased). It works on a shadow copy of the scene
 * and records protocol `Mutation`s; the host applies them (or not, for dry runs).
 */
export function installCodeModeRuntime(g: Record<string, unknown>, snapshotJson: string, version: string): void {
	type MeshA = {
		kind: 'mesh';
		geometry: string;
		material: string;
		castShadow: boolean;
		receiveShadow: boolean;
		instanceCount: number | null;
		/** Known only for instances created/updated by this script. */
		instances: Instance[] | null;
	};
	type Att =
		| MeshA
		| LightSnapshot
		| { kind: 'camera'; fovDeg: number; near: number; far: number; reverseZ: boolean };
	type N = { id: string; name: string; parent: string | null; children: string[]; position: Vec3; quaternion: Quat; scale: Vec3; visible: boolean; att: Att | null; body: Body | null; extras: Record<string, unknown>; box?: Bounds | undefined };
	type R = { id: string; kind: 'geometry' | 'material'; label: string; byteLength: number; triangles?: number; material?: MaterialT; bounds?: Bounds | null };

	const snap = JSON.parse(snapshotJson) as SceneSnapshot | SlimSnapshot;
	const nodes = new Map<string, N>();
	const resources = new Map<string, R>();
	const mutations: Mutation[] = [];
	const logs: Array<{ level: 'log' | 'warn' | 'error'; message: string }> = [];
	let nodeSeq = snap.nextNodeSeq;
	let resSeq = snap.nextResourceSeq;

	const fail = (msg: string): never => {
		throw new Error(msg);
	};
	const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
	const num = (v: unknown, what: string): number => (typeof v === 'number' && Number.isFinite(v) ? v : fail(`${what} must be a finite number`));
	const tuple = <T extends number[]>(v: unknown, len: number, what: string): T => {
		if (!Array.isArray(v) || v.length !== len) fail(`${what} must be an array of ${len} numbers`);
		(v as unknown[]).forEach((c, i) => num(c, `${what}[${i}]`));
		return [...(v as number[])] as T;
	};

	for (const r of snap.resources) {
		if (r.disposed) continue;
		const rec: R = { id: r.id, kind: r.kind, label: r.label, byteLength: r.byteLength };
		if (r.triangles !== undefined) rec.triangles = r.triangles;
		if (r.material) rec.material = r.material;
		if (r.bounds) rec.bounds = r.bounds;
		resources.set(r.id, rec);
	}
	// Only what differs from the defaults was sent.
	for (const n of snap.nodes as SlimSnapshot['nodes']) {
		const a = n.attachment ?? null;
		let att: Att | null = null;
		if (a?.kind === 'mesh') att = { kind: 'mesh', geometry: a.geometry, material: a.material, castShadow: a.castShadow, receiveShadow: a.receiveShadow, instanceCount: a.instanceCount, instances: null };
		else if (a) att = a;
		const parent = n.parent ?? null;
		nodes.set(n.id, {
			id: n.id, name: n.name ?? '', parent, children: [], position: n.position ?? [0, 0, 0], quaternion: n.quaternion ?? [0, 0, 0, 1], scale: n.scale ?? [1, 1, 1], visible: n.visible ?? true, att,
			body: n.body ? (n.body as Body) : null, extras: (n.extras as Record<string, unknown> | undefined) ?? {}, box: n.bounds,
		});
		// Parents come first.
		if (parent !== null) nodes.get(parent)!.children.push(n.id);
	}
	const joints = new Set((snap.joints ?? []).map((j) => j.id));
	let jointSeq = 1;
	const rootId = snap.rootId;

	const attached = (n: N): boolean => {
		let cur: N | undefined = n;
		for (let guard = 0; cur && guard < 100000; guard++) {
			if (cur.id === rootId) return true;
			cur = cur.parent === null ? undefined : nodes.get(cur.parent);
		}
		return false;
	};
	const LIGHT_KIND = { 'directional-light': 'directional', 'point-light': 'point', 'spot-light': 'spot', 'rect-area-light': 'rect', 'ambient-light': 'ambient', 'hemisphere-light': 'hemisphere', 'light-probe': 'probe', 'reflection-probe': 'reflection' } as const;
	// A probe's first coefficient for uniform radiance 1: 2√π.
	const SH_UNIFORM = 2 * Math.sqrt(Math.PI);
	const lightInfo = (a: LightSnapshot): LightInfo => {
		const color = a.kind === 'hemisphere-light' ? a.skyColor : a.kind === 'light-probe' ? [0, 1, 2].map((c) => (a.sh[c] ?? 0) / SH_UNIFORM) : a.kind === 'reflection-probe' ? [1, 1, 1] : a.color;
		const o: LightInfo = { kind: LIGHT_KIND[a.kind], color: [...color] as Vec3, intensity: a.intensity, castShadow: 'castShadow' in a && a.castShadow };
		if (a.kind === 'light-probe') {
			o.sh = [...a.sh];
			if (a.radius !== undefined) o.radius = a.radius;
		}
		if (a.kind === 'reflection-probe') {
			o.size = [...a.size] as Vec3;
			if (a.blend !== undefined) o.blend = a.blend;
			if (a.live) o.live = true;
		}
		if (a.kind === 'hemisphere-light') o.groundColor = [...a.groundColor] as Vec3;
		if (a.kind === 'rect-area-light') (o.width = a.width), (o.height = a.height);
		if ('target' in a && a.target) o.target = [...a.target] as Vec3;
		const r = a as { range?: number; decay?: number; angle?: number; penumbra?: number };
		if (r.range !== undefined) o.range = r.range;
		if (r.decay !== undefined) o.decay = r.decay;
		if (r.angle !== undefined) o.angle = r.angle;
		if (r.penumbra !== undefined) o.penumbra = r.penumbra;
		return o;
	};
	const buildLight = (l: LightInit, cur: Att | null): LightSnapshot => {
		const curLight = cur !== null && cur.kind !== 'mesh' && cur.kind !== 'camera' ? cur : null;
		const base = curLight ? lightInfo(curLight) : null;
		const kind = l.kind ?? base?.kind ?? 'directional';
		const same = base?.kind === kind ? base : null;
		const color = l.color ? tuple<Vec3>(l.color, 3, 'light.color') : (same?.color ?? [1, 1, 1]);
		const intensity = num(l.intensity ?? same?.intensity ?? 1, 'light.intensity');
		const castShadow = Boolean(l.castShadow ?? same?.castShadow ?? false);
		const target = l.target ? tuple<Vec3>(l.target, 3, 'light.target') : same?.target;
		const opt = (k: 'range' | 'decay' | 'angle' | 'penumbra'): { [K in typeof k]?: number } => {
			const v = l[k] ?? same?.[k];
			return v === undefined ? {} : { [k]: num(v, `light.${k}`) };
		};
		// Keep shadow settings made outside the script when the kind does not change.
		const shadow = same && curLight && 'shadow' in curLight && curLight.shadow ? { shadow: clone(curLight.shadow) } : {};
		switch (kind) {
			case 'directional':
				return { kind: 'directional-light', color, intensity, castShadow, ...(target ? { target } : {}), ...shadow };
			case 'point':
				return { kind: 'point-light', color, intensity, ...opt('range'), ...opt('decay') };
			case 'spot':
				return { kind: 'spot-light', color, intensity, castShadow, ...(target ? { target } : {}), ...opt('angle'), ...opt('penumbra'), ...opt('range'), ...opt('decay'), ...shadow };
			case 'rect':
				return {
					kind: 'rect-area-light',
					color,
					intensity,
					width: num(l.width ?? same?.width ?? 10, 'light.width'),
					height: num(l.height ?? same?.height ?? 10, 'light.height'),
					...(target ? { target } : {}),
					...(castShadow ? { castShadow } : {}),
					...shadow,
				};
			case 'ambient':
				return { kind: 'ambient-light', color, intensity };
			case 'hemisphere':
				return { kind: 'hemisphere-light', skyColor: color, groundColor: l.groundColor ? tuple<Vec3>(l.groundColor, 3, 'light.groundColor') : (same?.groundColor ?? [1, 1, 1]), intensity };
			case 'probe': {
				const sh = l.sh ? tuple<number[]>(l.sh, 27, 'light.sh') : !l.color && same?.sh ? same.sh : [...color.map((c) => c * SH_UNIFORM), ...new Array<number>(24).fill(0)];
				const radius = l.radius ?? same?.radius;
				return { kind: 'light-probe', sh, intensity, ...(radius !== undefined ? { radius: num(radius, 'light.radius') } : {}) };
			}
			case 'reflection': {
				const size = l.size ? tuple<Vec3>(l.size, 3, 'light.size') : same?.size;
				if (!size) return fail('light.size is required for a reflection probe');
				const blend = l.blend ?? same?.blend;
				const live = l.live ?? same?.live;
				return { kind: 'reflection-probe', size, intensity, ...(blend !== undefined ? { blend: num(blend, 'light.blend') } : {}), ...(live ? { live: true } : {}) };
			}
			default:
				return fail(`light.kind must be one of directional | point | spot | rect | ambient | hemisphere | probe | reflection (got ${JSON.stringify(kind)})`);
		}
	};
	/** A geometry's box as its mesh lies in the world now. */
	const worldBox = (n: N): Bounds | null => {
		const local = n.att?.kind !== 'mesh' ? null : n.att.instanceCount === null ? resources.get(n.att.geometry)?.bounds : n.box;
		if (!local) return null;
		let at = [0, 1, 2].map((k) => (local.min[k]! + local.max[k]!) / 2), half: number[][] = [0, 1, 2].map((k) => [0, 1, 2].map((i) => (i === k ? (local.max[k]! - local.min[k]!) / 2 : 0)));
		const turn = ([x, y, z, w]: Quat, [a, b, c]: number[]): number[] => {
			const t = [2 * (y * c! - z * b!), 2 * (z * a! - x * c!), 2 * (x * b! - y * a!)] as Vec3;
			return [a! + w * t[0] + y * t[2] - z * t[1], b! + w * t[1] + z * t[0] - x * t[2], c! + w * t[2] + x * t[1] - y * t[0]];
		};
		for (let cur: N | undefined = n; cur; cur = cur.parent === null ? undefined : nodes.get(cur.parent)) {
			const { position: p, quaternion: q, scale: s } = cur, go = (v: number[]): number[] => turn(q, v.map((x, k) => x * s[k]!));
			at = go(at).map((x, k) => x + p[k]!);
			half = half.map(go);
		}
		const r = [0, 1, 2].map((k) => half.reduce((t, h) => t + Math.abs(h[k]!), 0));
		return { min: at.map((v, k) => v - r[k]!) as Vec3, max: at.map((v, k) => v + r[k]!) as Vec3 };
	};
	const ref = (n: N): NodeRef => {
		const a = n.att;
		return Object.freeze({
			id: n.id,
			name: n.name,
			kind: a === null ? 'group' : a.kind === 'mesh' ? (a.instanceCount !== null ? 'instanced-mesh' : 'mesh') : a.kind === 'camera' ? 'camera' : 'light',
			parent: n.parent,
			children: Object.freeze([...n.children]),
			position: [...n.position] as Vec3,
			quaternion: [...n.quaternion] as Quat,
			scale: [...n.scale] as Vec3,
			visible: n.visible,
			mesh: a?.kind === 'mesh' ? { geometry: a.geometry, material: a.material, castShadow: a.castShadow, receiveShadow: a.receiveShadow, instanceCount: a.instanceCount, triangles: (resources.get(a.geometry)?.triangles ?? 0) * (a.instanceCount ?? 1) } : null,
			light: a !== null && a.kind !== 'mesh' && a.kind !== 'camera' ? lightInfo(a) : null,
			camera: a?.kind === 'camera' ? { fovDeg: a.fovDeg, near: a.near, far: a.far } : null,
			body: n.body && clone(n.body),
			extras: clone(n.extras),
			get bounds() {
				return worldBox(n);
			},
		}) as NodeRef;
	};
	const idOf = (node: string | NodeRef): string => (typeof node === 'string' ? node : node && typeof node.id === 'string' ? node.id : fail('expected a node id or NodeRef'));
	const live = (node: string | NodeRef, what: string): N => {
		const id = idOf(node);
		const n = nodes.get(id);
		if (!n || !attached(n)) fail(`${what}: unknown or removed node "${id}"`);
		return n!;
	};
	const geometryId = (id: unknown): string => (typeof id === 'string' && resources.get(id)?.kind === 'geometry' ? id : fail(`unknown geometry id "${String(id)}" (use assets.box()/sphere()/shape() or assets.list('geometry'))`));
	const materialId = (id: unknown): string => (typeof id === 'string' && resources.get(id)?.kind === 'material' ? id : fail(`unknown material id "${String(id)}" (use assets.pbr() or assets.list('material'))`));
	const instancesOf = (list: unknown): Instance[] => {
		if (!Array.isArray(list)) fail('mesh.instances must be an array');
		if ((list as unknown[]).length > 1_000_000) fail('mesh.instances: at most 1,000,000 instances');
		return (list as Instance[]).map((s, i) => {
			const out: Instance = { position: tuple<Vec3>(s?.position, 3, `instances[${i}].position`) };
			if (s.quaternion !== undefined) out.quaternion = tuple<Quat>(s.quaternion, 4, `instances[${i}].quaternion`);
			if (s.scale !== undefined) out.scale = tuple<Vec3>(s.scale, 3, `instances[${i}].scale`);
			return out;
		});
	};
	const toSpec = (a: Att | null): AttachmentSpec | null => {
		if (a === null) return null;
		if (a.kind === 'mesh') {
			if (a.instanceCount !== null && a.instances === null) fail('updating an instanced mesh created outside this script requires mesh.instances');
			return { kind: 'mesh', geometry: a.geometry, material: a.material, castShadow: a.castShadow, receiveShadow: a.receiveShadow, ...(a.instances ? { instances: clone(a.instances) } : {}) };
		}
		if (a.kind === 'camera') return { kind: 'camera', fovDeg: a.fovDeg, near: a.near, far: a.far, reverseZ: a.reverseZ };
		return clone(a);
	};
	/** Bounds and triangles of a simple shape, for estimates. */
	const sizeUp = (g: GeometryPrimitive): { triangles: number; bounds: Bounds | null } => {
		const box = (x: number, y: number, z: number): Bounds => ({ min: [-x, -y, -z], max: [x, y, z] });
		const around = (points: readonly (readonly number[])[], by: number): Bounds => ({ min: [0, 1, 2].map((k) => Math.min(...points.map((p) => p[k] ?? 0)) - by) as Vec3, max: [0, 1, 2].map((k) => Math.max(...points.map((p) => p[k] ?? 0)) + by) as Vec3 });
		switch (g.primitive) {
			case 'box': { const h = (g.size ?? 1) / 2; return { triangles: 12, bounds: box(h, h, h) }; }
			case 'sphere': { const r = g.radius ?? 1; return { triangles: (g.widthSegments ?? 24) * (g.heightSegments ?? 16) * 2, bounds: box(r, r, r) }; }
			case 'plane': return { triangles: (g.widthSegments ?? 1) * (g.heightSegments ?? 1) * 2, bounds: box((g.width ?? 1) / 2, (g.height ?? 1) / 2, 0) };
			case 'disc': { const r = g.radius ?? 1; return { triangles: (g.segments ?? 48) * (g.innerRadius ? 2 : 1), bounds: box(r, r, 0) }; }
			case 'cylinder': { const r = Math.max(g.radiusTop ?? 1, g.radiusBottom ?? 1); return { triangles: (g.radialSegments ?? 32) * ((g.heightSegments ?? 1) * 2 + (g.openEnded ? 0 : 2)), bounds: box(r, (g.height ?? 1) / 2, r) }; }
			case 'cone': { const r = g.radius ?? 1; return { triangles: (g.radialSegments ?? 32) * ((g.heightSegments ?? 1) * 2 - (g.openEnded ? 1 : 0)), bounds: box(r, (g.height ?? 1) / 2, r) }; }
			case 'torus': { const t = g.tube ?? 0.4, r = (g.radius ?? 1) + t; return { triangles: (g.radialSegments ?? 16) * (g.tubularSegments ?? 64) * 2, bounds: box(r, r, t) }; }
			case 'capsule': { const r = g.radius ?? 0.5; return { triangles: (g.radialSegments ?? 32) * (g.capSegments ?? 8) * 4, bounds: box(r, (g.height ?? 1) / 2 + r, r) }; }
			case 'lathe': { const r = Math.max(...g.points.map((p) => Math.abs(p[0]))), y = g.points.map((p) => p[1]); return { triangles: (g.segments ?? 48) * (g.points.length - 1) * 2, bounds: { min: [-r, Math.min(...y), -r], max: [r, Math.max(...y), r] } }; }
			case 'tube': return { triangles: g.path.length * (g.radialSegments ?? 12) * 2, bounds: around(g.path, g.radius ?? 0.1) };
			case 'extrude': { const b = around(g.outline, 0), n = g.outline.length + (g.holes ?? []).reduce((t, h) => t + h.length, 0); b.max[2] = g.depth ?? 1; return { triangles: n * 4, bounds: b }; }
			default: return { triangles: 0, bounds: null };
		}
	};
	const plain = (v: unknown, what: string): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? clone(v as Record<string, unknown>) : fail(`${what} must be an object of plain data`));
	const oneKind = (o: { mesh?: unknown; light?: unknown; camera?: unknown }, what: string): void => {
		if ([o.mesh, o.light, o.camera].filter((x) => x !== undefined && x !== null).length > 1) fail(`${what}: set at most one of mesh / light / camera`);
	};
	const buildMesh = (m: Partial<NodeInit['mesh'] & object>, base: MeshA | null): MeshA => {
		const instances = m.instances !== undefined ? instancesOf(m.instances) : base?.instances ?? null;
		return {
			kind: 'mesh',
			geometry: geometryId(m.geometry ?? base?.geometry),
			material: materialId(m.material ?? base?.material),
			castShadow: m.castShadow ?? base?.castShadow ?? true,
			receiveShadow: m.receiveShadow ?? base?.receiveShadow ?? true,
			instanceCount: instances ? instances.length : m.instances === undefined ? base?.instanceCount ?? null : null,
			instances,
		};
	};
	const reparent = (n: N, parentId: string): void => {
		const parent = live(parentId, 'parent');
		for (let cur: N | undefined = parent; cur; cur = cur.parent === null ? undefined : nodes.get(cur.parent)) if (cur === n) fail('cannot parent a node under itself or its descendant');
		const old = n.parent === null ? undefined : nodes.get(n.parent);
		if (old) old.children = old.children.filter((c) => c !== n.id);
		parent.children.push(n.id);
		n.parent = parent.id;
	};

	// Questions wait here until the script has nothing left to do; then all are sent at once.
	let waiting: { query: SceneQuery; done: (r: QueryResult) => void }[] = [];
	const asked: Array<typeof waiting> = [];
	const ask = async (query: SceneQuery): Promise<unknown> => {
		const r = await new Promise<QueryResult>((done) => waiting.push({ query, done }));
		return 'error' in r ? fail(r.error) : r;
	};
	const pose = (poses: readonly PoseT[]): void => {
		for (const { id, position, quaternion } of poses) {
			const n = nodes.get(id);
			if (!n) continue;
			const moved = n.position.some((v, k) => v !== position[k]);
			n.position = [...position];
			n.quaternion = [...quaternion];
			mutations.push({ op: 'update_node', id, patch: { ...(moved ? { position } : {}), quaternion } });
		}
	};
	for (const [name, value] of Object.entries({
		__codemode_asks: (): string => {
			if (!waiting.length) return '';
			asked.push(waiting);
			waiting = [];
			return JSON.stringify({ mutations, queries: asked[asked.length - 1]!.map((w) => w.query) });
		},
		__codemode_answer: (answers: string): void => {
			const all = JSON.parse(answers) as QueryResult[];
			asked.pop()!.forEach((w, i) => w.done(all[i] ?? { error: 'no answer' }));
		},
	})) Object.defineProperty(g, name, { value, writable: false, configurable: false, enumerable: false });

	const scene: SceneApi = {
		get root() {
			return ref(nodes.get(rootId)!);
		},
		get(id) {
			const n = nodes.get(String(id));
			return n && attached(n) ? ref(n) : undefined;
		},
		find(name) {
			const out: NodeRef[] = [];
			for (const n of nodes.values()) if (attached(n) && (typeof name === 'string' ? n.name === name : name.test(n.name))) out.push(ref(n));
			return out;
		},
		nodes() {
			const out: NodeRef[] = [];
			const rec = (id: string): void => {
				const n = nodes.get(id);
				if (!n) return;
				out.push(ref(n));
				n.children.forEach(rec);
			};
			rec(rootId);
			return out;
		},
		create(init) {
			if (!init || typeof init !== 'object') fail('scene.create: expected a NodeInit object');
			oneKind(init, 'scene.create');
			const parent = live(init.parent === undefined ? rootId : idOf(init.parent), 'scene.create parent');
			const id = `n${nodeSeq++}`;
			let att: Att | null = null;
			if (init.mesh) att = buildMesh(init.mesh, null);
			else if (init.light) att = buildLight(init.light, null);
			else if (init.camera) att = { kind: 'camera', fovDeg: num(init.camera.fovDeg ?? 55, 'camera.fovDeg'), near: num(init.camera.near ?? 0.1, 'camera.near'), far: num(init.camera.far ?? 1000, 'camera.far'), reverseZ: true };
			const n: N = {
				id,
				name: String(init.name ?? ''),
				parent: parent.id,
				children: [],
				position: init.position ? tuple<Vec3>(init.position, 3, 'position') : [0, 0, 0],
				quaternion: init.quaternion ? tuple<Quat>(init.quaternion, 4, 'quaternion') : [0, 0, 0, 1],
				scale: init.scale ? tuple<Vec3>(init.scale, 3, 'scale') : [1, 1, 1],
				visible: init.visible ?? true,
				att,
				body: init.body ? (plain(init.body, 'body') as Body) : null,
				extras: init.extras ? plain(init.extras, 'extras') : {},
			};
			nodes.set(id, n);
			parent.children.push(id);
			const spec: Record<string, unknown> = { name: n.name, parent: parent.id };
			if (init.position) spec['position'] = n.position;
			if (init.quaternion) spec['quaternion'] = n.quaternion;
			if (init.scale) spec['scale'] = n.scale;
			if (init.visible !== undefined) spec['visible'] = n.visible;
			const a = toSpec(att);
			if (a) spec['attachment'] = a;
			if (n.body) spec['body'] = clone(n.body);
			if (init.extras) spec['extras'] = clone(n.extras);
			mutations.push({ op: 'create_node', id, spec } as Mutation);
			return ref(n);
		},
		update(node, patch) {
			const n = live(node, 'scene.update');
			if (!patch || typeof patch !== 'object') fail('scene.update: expected a NodeUpdate object');
			oneKind(patch, 'scene.update');
			const out: Record<string, unknown> = {};
			if (patch.position) out['position'] = n.position = tuple<Vec3>(patch.position, 3, 'position');
			if (patch.quaternion) out['quaternion'] = n.quaternion = tuple<Quat>(patch.quaternion, 4, 'quaternion');
			if (patch.scale) out['scale'] = n.scale = tuple<Vec3>(patch.scale, 3, 'scale');
			if (patch.visible !== undefined) out['visible'] = n.visible = Boolean(patch.visible);
			if (patch.parent !== undefined) {
				if (n.id === rootId) fail('scene.update: the root cannot be re-parented');
				reparent(n, idOf(patch.parent));
				out['parent'] = n.parent;
			}
			if (patch.body !== undefined) out['body'] = clone((n.body = patch.body === null ? null : (plain(patch.body, 'body') as Body)));
			if (patch.extras !== undefined) {
				const more = plain(patch.extras, 'extras');
				out['extras'] = more;
				n.extras = Object.fromEntries(Object.entries({ ...n.extras, ...more }).filter(([, v]) => v !== null));
			}
			let next: Att | null | undefined;
			const cur = n.att;
			if (patch.mesh === null) next = null;
			else if (patch.mesh) next = buildMesh(patch.mesh, cur?.kind === 'mesh' ? cur : null);
			else if (patch.light) next = buildLight(patch.light, cur);
			else if (patch.camera) {
				const b = cur?.kind === 'camera' ? cur : { fovDeg: 55, near: 0.1, far: 1000, reverseZ: true };
				next = { kind: 'camera', fovDeg: num(patch.camera.fovDeg ?? b.fovDeg, 'camera.fovDeg'), near: num(patch.camera.near ?? b.near, 'camera.near'), far: num(patch.camera.far ?? b.far, 'camera.far'), reverseZ: b.reverseZ };
			}
			if (next !== undefined) {
				if (n.id === rootId) fail('scene.update: the root cannot have an attachment');
				out['attachment'] = toSpec(next);
				n.att = next;
			}
			if (Object.keys(out).length) mutations.push({ op: 'update_node', id: n.id, patch: out } as Mutation);
			return ref(n);
		},
		remove(node) {
			const n = live(node, 'scene.remove');
			if (n.id === rootId) fail('scene.remove: the root cannot be removed');
			const parent = nodes.get(n.parent!)!;
			parent.children = parent.children.filter((c) => c !== n.id);
			n.parent = null;
			mutations.push({ op: 'delete_node', id: n.id });
		},
		join(a, b, joint = {}) {
			const [x, y] = [a, b].map((v) => (v === null ? null : live(v, 'scene.join'))) as [N, N | null];
			for (const n of [x, y]) if (n && !n.body) fail(`scene.join: "${n.name || n.id}" is not a body: give it one first`);
			while (joints.has(`j${jointSeq}`)) jointSeq++;
			const id = `j${jointSeq++}`;
			joints.add(id);
			mutations.push({ op: 'create_joint', id, joint: { ...plain(joint, 'joint'), a: x.id, b: y && y.id } });
			return id;
		},
		unjoin(id) {
			if (!joints.delete(id)) fail(`scene.unjoin: unknown joint "${String(id)}"`);
			mutations.push({ op: 'delete_joint', id });
		},
		view(patch) {
			mutations.push({ op: 'update_view', patch: plain(patch, 'view') });
		},
		async ray(origin, direction, maxDistance) {
			return (await ask({ kind: 'ray', origin: tuple<Vec3>(origin, 3, 'origin'), direction: tuple<Vec3>(direction, 3, 'direction'), ...(maxDistance !== undefined ? { maxDistance } : {}) })) as RayHit;
		},
		async path(from, to, walker = {}) {
			const { found, points } = (await ask({ kind: 'path', from: tuple<Vec3>(from, 3, 'from'), to: tuple<Vec3>(to, 3, 'to'), ...walker })) as { found: boolean; points: Vec3[] };
			return found ? points : null;
		},
		async simulate({ push, ...options } = {}) {
			const { poses, touches, seconds, atRest } = (await ask({ kind: 'simulate', ...options, ...(push ? { push: push.map((p) => ({ ...p, node: live(p.node, 'push').id })) } : {}) })) as SimulateResult;
			pose(poses);
			return { seconds, atRest, moved: poses.map((p) => p.id), touches: touches as Simulated['touches'] };
		},
		async reach(node, target, options = {}) {
			const { poses, off } = (await ask({ kind: 'reach', node: live(node, 'scene.reach').id, target: tuple<Vec3>(target, 3, 'target'), ...options })) as { poses: PoseT[]; off: number };
			pose(poses);
			return off;
		},
		async aim(node, target, options = {}) {
			pose(((await ask({ kind: 'aim', node: live(node, 'scene.aim').id, target: tuple<Vec3>(target, 3, 'target'), ...options })) as { poses: PoseT[] }).poses);
		},
	};

	const info = (r: R): ResourceInfo => Object.freeze(clone(r)) as ResourceInfo;
	const made = new Map<string, string>();
	const newResource = (r: Omit<R, 'id'>, mutation: (id: string) => Mutation): string => {
		const id = `dv${resSeq}`, m = mutation(id);
		// The same shape is made once. Not so materials, which may be changed later, and solids, which hang on where nodes are.
		const key = m.op === 'create_geometry' && !('of' in m.geometry) ? JSON.stringify([r.label, m.geometry]) : '', had = made.get(key);
		if (had) return had;
		if (key) made.set(key, id);
		resSeq++;
		resources.set(id, { ...r, id });
		mutations.push(m);
		return id;
	};
	const combine = (primitive: 'join' | 'cut' | 'common', first: Solid, others: Solid[], label = `${primitive}-solid`): string => {
		if (!Array.isArray(others) || !others.length) fail(`assets.${primitive}: give at least one other solid`);
		const of = [first, ...others].map((s): SolidPart => {
			if (typeof s === 'string') return geometryId(s);
			if ('geometry' in s) return { ...clone(s), geometry: geometryId(s.geometry) };
			const n = live(s, `assets.${primitive}`);
			return n.att?.kind === 'mesh' ? { node: n.id } : fail(`assets.${primitive}: "${n.name || n.id}" has no mesh`);
		});
		const parts = of.map((p) => resources.get(typeof p === 'string' ? p : 'geometry' in p ? p.geometry : (nodes.get(p.node)!.att as MeshA).geometry)!);
		const triangles = parts.reduce((t, p) => t + (p.triangles ?? 0), 0);
		// What is cut stays within the first; what is joined is known once it is made.
		return newResource({ kind: 'geometry', label, byteLength: triangles * 60, triangles, bounds: primitive === 'join' ? null : (parts[0]!.bounds ?? null) }, (id) => ({ op: 'create_geometry', id, label, geometry: { primitive, of } }));
	};
	const assets: AssetsApi = {
		shape(shape: Shape, label) {
			const g = plain(shape, 'shape') as unknown as GeometryPrimitive, l = label ?? String(g.primitive);
			if ('of' in g) fail('use assets.join(), cut() or common() for solids');
			let size: ReturnType<typeof sizeUp>;
			try {
				size = sizeUp(g);
			} catch {
				return fail(`assets.shape: ${l} lacks its points`);
			}
			if (!size.bounds) fail(`assets.shape: unknown primitive "${l}"`);
			return newResource({ kind: 'geometry', label: l, byteLength: size.triangles * 30, ...size }, (id) => ({ op: 'create_geometry', id, label: l, geometry: g }));
		},
		join: (first, others, label) => combine('join', first, others, label),
		cut: (first, others, label) => combine('cut', first, others, label),
		common: (first, others, label) => combine('common', first, others, label),
		list(kind) {
			return [...resources.values()].filter((r) => kind === undefined || r.kind === kind).map(info);
		},
		find(label) {
			for (const r of resources.values()) if (r.label === label) return info(r);
			return undefined;
		},
		box(size = 1, label) {
			if (!(num(size, 'box size') > 0)) fail('box size must be > 0');
			const l = label ?? `Box${size}`;
			return newResource({ kind: 'geometry', label: l, byteLength: 24 * 24 + 36 * 2, ...sizeUp({ primitive: 'box', size }) }, (id) => ({ op: 'create_geometry', id, label: l, geometry: { primitive: 'box', size } }));
		},
		sphere(radius = 1, w = 24, h = 16, label) {
			if (!(num(radius, 'radius') > 0) || w < 3 || h < 2) fail('sphere: radius > 0, widthSegments ≥ 3, heightSegments ≥ 2');
			const l = label ?? `Sphere${radius}`;
			const verts = (w + 1) * (h + 1);
			return newResource({ kind: 'geometry', label: l, byteLength: verts * 24 + w * h * 6 * 4, ...sizeUp({ primitive: 'sphere', radius, widthSegments: w, heightSegments: h }) }, (id) => ({ op: 'create_geometry', id, label: l, geometry: { primitive: 'sphere', radius, widthSegments: w, heightSegments: h } }));
		},
		pbr(params = {}) {
			const { label: _label, ...more } = params;
			const material: MaterialT = {
				...clone(more),
				baseColor: params.baseColor ? tuple<RGBA>(params.baseColor, 4, 'baseColor') : ([1, 1, 1, 1] as RGBA),
				metallic: num(params.metallic ?? 0.2, 'metallic'),
				roughness: num(params.roughness ?? 0.45, 'roughness'),
				castsShadow: params.castsShadow ?? true,
			};
			const l = params.label ?? 'PBRMaterial';
			return newResource({ kind: 'material', label: l, byteLength: 64, material }, (id) => ({ op: 'create_material', id, label: l, material: clone(material) }));
		},
		updateMaterial(id, patch) {
			const r = resources.get(materialId(id))!;
			const next = { ...r.material!, ...clone(patch) } as MaterialT & { baseColor: RGBA };
			next.baseColor = tuple<RGBA>(next.baseColor, 4, 'baseColor');
			r.material = next;
			mutations.push({ op: 'update_material', id, patch: clone(patch) });
		},
	};

	const estimateOf = (all: Map<string, N>): Estimate => {
		const e: Estimate = { meshes: 0, drawCalls: 0, shadowDrawCalls: 0, triangles: 0, resourceBytes: 0, instanceBytes: 0 };
		const used = new Set<string>();
		let shadowLight = false;
		let casters = 0;
		const rec = (id: string, visible: boolean): void => {
			const n = all.get(id);
			if (!n) return;
			const v = visible && n.visible;
			const a = n.att;
			if (a?.kind === 'mesh') {
				e.meshes++;
				used.add(a.geometry);
				used.add(a.material);
				const count = a.instanceCount ?? 1;
				if (v && count > 0) {
					e.drawCalls++;
					e.triangles += (resources.get(a.geometry)?.triangles ?? 0) * count;
					if (a.castShadow) casters++;
				}
				if (a.instanceCount !== null) e.instanceBytes += a.instanceCount * 64;
			} else if ((a?.kind === 'directional-light' || a?.kind === 'spot-light' || a?.kind === 'rect-area-light') && v && a.castShadow) shadowLight = true;
			n.children.forEach((c) => rec(c, v));
		};
		rec(rootId, true);
		if (shadowLight) e.shadowDrawCalls = casters;
		for (const id of used) e.resourceBytes += resources.get(id)?.byteLength ?? 0;
		return e;
	};
	const baseline = estimateOf(nodes);

	const audit: AuditApi = {
		estimate: () => estimateOf(nodes),
		baseline: () => clone(baseline),
		duplicates(threshold = 2) {
			const groups = new Map<string, string[]>();
			for (const n of nodes.values()) {
				if (!attached(n) || n.att?.kind !== 'mesh' || n.att.instanceCount !== null) continue;
				const k = `${n.att.geometry}|${n.att.material}`;
				groups.set(k, [...(groups.get(k) ?? []), n.id]);
			}
			const out: DuplicateGroup[] = [];
			for (const [k, ids] of groups) {
				if (ids.length < threshold) continue;
				const [geometry, material] = k.split('|') as [string, string];
				out.push({ geometry, material, nodes: ids });
			}
			return out;
		},
		mutationCount: () => mutations.length,
	};

	const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
	const round = (x: number): number => Math.round(x * 1e6) / 1e6;
	const ather: AtherApi = {
		version,
		deg: (d) => (num(d, 'degrees') * Math.PI) / 180,
		quatFromAxisAngle(axis, rad) {
			const [x, y, z] = tuple<Vec3>(axis, 3, 'axis');
			const len = Math.hypot(x, y, z) || 1;
			const s = Math.sin(num(rad, 'radians') / 2) / len;
			return [x * s, y * s, z * s, Math.cos(rad / 2)];
		},
		quatFromEuler(x, y, z) {
			const c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2);
			const s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2);
			return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3];
		},
		grid(countX, countZ, spacing, y = 0) {
			const nx = Math.floor(num(countX, 'countX'));
			const nz = Math.floor(num(countZ, 'countZ'));
			if (nx < 0 || nz < 0 || nx * nz > 1_000_000) fail('grid: 0 ≤ countX·countZ ≤ 1,000,000');
			const out: Vec3[] = [];
			for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) out.push([round((i - (nx - 1) / 2) * spacing), y, round((j - (nz - 1) / 2) * spacing)]);
			return out;
		},
		color(hex, alpha = 1) {
			const v = typeof hex === 'number' ? hex : parseInt(String(hex).replace(/^#/, ''), 16);
			if (!Number.isInteger(v) || v < 0 || v > 0xffffff) fail(`color: invalid hex ${String(hex)}`);
			return [round(srgbToLinear(((v >> 16) & 255) / 255)), round(srgbToLinear(((v >> 8) & 255) / 255)), round(srgbToLinear((v & 255) / 255)), alpha];
		},
	};

	const fmtArg = (a: unknown): string => {
		if (typeof a === 'string') return a;
		try {
			return JSON.stringify(a, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v)) ?? String(a);
		} catch {
			return String(a);
		}
	};
	const push = (level: 'log' | 'warn' | 'error') => (...args: unknown[]) => {
		if (logs.length < 200) logs.push({ level, message: args.map(fmtArg).join(' ').slice(0, 2000) });
	};
	const consoleApi: ConsoleApi = { log: push('log'), warn: push('warn'), error: push('error') };

	const globals: CodeModeGlobals = { scene, assets, audit, ather, console: consoleApi };
	for (const [k, v] of Object.entries(globals)) Object.defineProperty(g, k, { value: Object.freeze(v), writable: false, configurable: false, enumerable: false });

	const locate = (stack: string): { line?: number; column?: number } => {
		const m = /codemode\.ts:(\d+):(\d+)/.exec(stack);
		return m ? { line: Number(m[1]), column: Number(m[2]) } : {};
	};
	const hintFor = (e: { name?: string; message?: string }): string | undefined => {
		const msg = String(e.message ?? '');
		if (e.name === 'ReferenceError') return 'Only scene, assets, audit, ather and console exist in CodeMode (no fs, fetch, process, require or timers).';
		if (/is not a function/.test(msg)) return 'Check the method name against the CodeMode SDK (.d.ts stub).';
		if (/unknown (geometry|material) id/.test(msg)) return 'Resource ids come from assets.box()/sphere()/shape()/pbr() or assets.list().';
		if (/Code generation from strings/.test(msg)) return 'eval / new Function are disabled in the sandbox.';
		return undefined;
	};

	Object.defineProperty(g, '__codemode_finish', {
		writable: false,
		configurable: false,
		enumerable: false,
		value: (state: { done: boolean; ok?: boolean; value?: unknown; error?: unknown } | undefined): string => {
			const errors: Array<Record<string, unknown>> = [];
			let result: unknown = null;
			if (!state || !state.done) {
				errors.push({ kind: 'runtime', message: 'Script did not settle: it awaited something that never resolves (only scene.ray, path, simulate, reach and aim wait for the scene).' });
			} else if (!state.ok) {
				const e = state.error as { name?: string; message?: string; stack?: string } | null;
				const isObj = typeof e === 'object' && e !== null;
				const err: Record<string, unknown> = { kind: 'runtime', message: isObj ? `${e.name ?? 'Error'}: ${e.message ?? ''}` : `Thrown non-error: ${fmtArg(e)}`, ...(isObj ? locate(String(e.stack ?? '')) : {}) };
				const hint = isObj ? hintFor(e) : undefined;
				if (hint) err['hint'] = hint;
				errors.push(err);
			} else {
				try {
					const text = JSON.stringify(state.value === undefined ? null : state.value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
					if (text.length > 1_000_000) errors.push({ kind: 'result', message: `Return value is ${text.length} bytes of JSON (limit 1,000,000).` });
					else result = JSON.parse(text);
				} catch (err) {
					errors.push({ kind: 'result', message: `Return value is not JSON-serialisable: ${(err as Error).message}` });
				}
			}
			return JSON.stringify({ ok: errors.length === 0, result, errors, logs, mutations, estimate: { before: baseline, after: estimateOf(nodes) } });
		},
	});
}
