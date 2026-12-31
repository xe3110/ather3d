import type { Fit } from './fit.ts';
import { SHAPES, type BakeParams, type BodySpec, type GeometryPrimitive, type InstanceSpec, type JointSpec, type LightSnapshot, type MaterialT, type QuatT, type Vec3T, type ViewSpec } from './protocol.ts';

/** Engine-agnostic description of a scene, in traversal order, used to emit paste-ready TypeScript. */
export interface CodegenResource {
	readonly key: string;
	readonly label: string;
	readonly kind: 'geometry' | 'material';
	/** `null` → provided by the application (referenced, never re-created). */
	readonly creation:
		| GeometryPrimitive
		| { readonly material: MaterialT }
		| null;
	/** Fields of the app's own material that were changed. */
	readonly changes?: Readonly<Record<string, unknown>>;
}

/** What is not nodes: physics, how the scene is drawn, and baked light. */
export interface CodegenExtras {
	readonly bodies: readonly { readonly node: string; readonly spec: BodySpec; readonly fit: Fit; readonly geometry: string | null }[];
	readonly joints: readonly (JointSpec & { readonly id: string })[];
	/** Whether the scene needs a physics world of its own; otherwise the app has one. */
	readonly ownPhysics: boolean;
	readonly view: ViewSpec;
	readonly bake: BakeParams | null;
}

export type CodegenAttachment =
	| {
			readonly kind: 'mesh';
			readonly geometry: string;
			readonly material: string;
			readonly castShadow: boolean;
			readonly receiveShadow: boolean;
			readonly instances: { readonly specs: readonly InstanceSpec[] } | { readonly matrices: Float32Array } | null;
	  }
	| LightSnapshot
	| { readonly kind: 'camera'; readonly fovRad: number; readonly near: number; readonly far: number; readonly reverseZ: boolean; readonly ortho?: { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number; readonly zoom?: number } | { readonly halfHeight: number } };

export interface CodegenNode {
	readonly key: string;
	readonly name: string;
	/** `null` → child of the scene root. */
	readonly parent: string | null;
	readonly position: Vec3T;
	readonly quaternion: QuatT;
	readonly scale: Vec3T;
	readonly visible: boolean;
	readonly layerMask: bigint;
	readonly attachment: CodegenAttachment | null;
	readonly extras?: Readonly<Record<string, unknown>>;
}

const RESERVED = new Set(
	'break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static implements interface package private protected public await scene renderer'.split(' '),
);

export function fmt(n: number): string {
	if (!Number.isFinite(n)) return String(n);
	const r = Number(n.toPrecision(6));
	return Object.is(r, -0) ? '0' : String(r);
}

/** Plain data as code: numbers rounded, keys unquoted where they can be. */
function literal(v: unknown): string {
	if (typeof v === 'number') return fmt(v);
	if (typeof v === 'string') return str(v);
	if (Array.isArray(v)) return `[${v.map(literal).join(', ')}]`;
	if (typeof v === 'object' && v !== null) {
		const all = Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : str(k)}: ${literal(x)}`);
		return all.length ? `{ ${all.join(', ')} }` : '{}';
	}
	return String(v);
}
const vec = (v: readonly number[]): string => `[${v.map(fmt).join(', ')}]`;

/** Object-literal fields for a light attachment, in declaration order, skipping unset options. */
function lightFields(a: LightSnapshot): string {
	const parts: string[] = [];
	for (const [k, v] of Object.entries(a)) {
		if (v === undefined) continue;
		if (k === 'kind') parts.push(`kind: '${String(v)}'`);
		else if (Array.isArray(v)) parts.push(`${k}: ${vec(v as number[])}`);
		else if (typeof v === 'number') parts.push(`${k}: ${fmt(v)}`);
		else if (typeof v === 'boolean') parts.push(`${k}: ${v}`);
		else if (typeof v === 'object' && v !== null) {
			const inner = Object.entries(v as Record<string, number>).filter(([, x]) => x !== undefined).map(([ik, x]) => `${ik}: ${fmt(x)}`);
			parts.push(`${k}: { ${inner.join(', ')} }`);
		}
	}
	return parts.join(', ');
}
const str = (s: string): string => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\u2028|\u2029/g, ' ')}'`;

function identifier(raw: string, fallback: string, used: Set<string>): string {
	const words = raw.replace(/[^A-Za-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
	let base = words.map((w, i) => (i === 0 ? w.charAt(0).toLowerCase() + w.slice(1) : w.charAt(0).toUpperCase() + w.slice(1))).join('');
	if (!base) base = fallback;
	if (/^\d/.test(base) || RESERVED.has(base)) base = `_${base}`;
	let name = base;
	for (let i = 2; used.has(name); i++) name = `${base}${i}`;
	used.add(name);
	return name;
}

function instancesCode(inst: NonNullable<Extract<CodegenAttachment, { kind: 'mesh' }>['instances']>, indent: string): string {
	if ('matrices' in inst) {
		const rows: string[] = [];
		for (let o = 0; o < inst.matrices.length; o += 16) rows.push(`${indent}\t${Array.from(inst.matrices.subarray(o, o + 16), fmt).join(', ')},`);
		return `new Float32Array([\n${rows.join('\n')}\n${indent}])`;
	}
	if (inst.specs.every((s) => s.quaternion === undefined && s.scale === undefined)) {
		const rows: string[] = [];
		for (let i = 0; i < inst.specs.length; i += 5) {
			rows.push(`${indent}\t${inst.specs.slice(i, i + 5).map((s) => vec(s.position)).join(', ')},`);
		}
		return `composeInstanceMatrices(\n${indent}\t([\n${rows.map((r) => `\t${r}`).join('\n')}\n${indent}\t] satisfies Vec3[]).map((position) => ({ position })),\n${indent})`;
	}
	const rows = inst.specs.map((s) => {
		const parts = [`position: ${vec(s.position)}`];
		if (s.quaternion) parts.push(`quaternion: ${vec(s.quaternion)}`);
		if (s.scale) parts.push(`scale: ${vec(s.scale)}`);
		return `${indent}\t{ ${parts.join(', ')} },`;
	});
	return `composeInstanceMatrices([\n${rows.join('\n')}\n${indent}])`;
}

/** Emits deterministic, idiomatic `ather3d` scene-construction TypeScript. */
export function generateSceneCode(resources: readonly CodegenResource[], nodes: readonly CodegenNode[], more?: CodegenExtras): string {
	const used = new Set<string>(more?.bodies.length || more?.joints.length || more?.bake || more?.view.liveLight ? ['physics', 'liveLight', 'bake'] : []);
	const others = new Map<string, Set<string>>(), from = (module: string, ...names: string[]): void => names.forEach((n) => (others.get(module) ?? others.set(module, new Set()).get(module)!).add(n));
	const models = new Set<string>();
	let placed = false;
	const vars = new Map<string, string>();
	const imports = new Set<string>();
	const lines: string[] = [];

	const appProvided: string[] = [];
	for (const r of resources) {
		const v = identifier(r.label, r.kind === 'geometry' ? 'geometry' : 'material', used);
		vars.set(r.key, v);
		if (r.creation === null) {
			appProvided.push(`${v} (${r.label})`);
			if (r.changes) lines.push(`Object.assign(${v}.value, ${literal(r.changes)});`);
		} else if ('primitive' in r.creation) {
			imports.add('uploadGeometry');
			if (r.creation.primitive === 'box') {
				imports.add('createBoxGeometry');
				lines.push(`const ${v} = uploadGeometry(scene, renderer, ${str(r.label)}, createBoxGeometry(${fmt(r.creation.size ?? 1)}));`);
			} else {
				const c = r.creation;
				let make: string;
				if (c.primitive === 'sphere') {
					imports.add('createSphereGeometry');
					make = `createSphereGeometry(${fmt(c.radius ?? 1)}, ${c.widthSegments ?? 24}, ${c.heightSegments ?? 16})`;
				} else if ('of' in c) {
					const name = { join: 'joinSolids', cut: 'cutSolid', common: 'commonSolid' }[c.primitive];
					from('solids', name);
					make = `${name}(${c.of
						.map((p) => {
							if (typeof p === 'string') return `${vars.get(p)}.value`;
							const { geometry, ...at } = p as { geometry: string };
							placed = true;
							return `placed(${vars.get(geometry)}, ${literal(at)})`;
						})
						.join(', ')})`;
				} else if (c.primitive === 'lathe') {
					from('shapes', 'createLatheGeometry');
					make = `createLatheGeometry(${[c.points, c.segments, c.arc].map((x) => literal(x)).join(', ').replace(/(, undefined)+$/, '')})`;
				} else if (c.primitive === 'tube') {
					from('shapes', 'createTubeGeometry');
					make = `createTubeGeometry(${[c.path, c.radius, c.radialSegments, c.closed].map((x) => literal(x)).join(', ').replace(/(, undefined)+$/, '')})`;
				} else if (c.primitive === 'extrude') {
					from('shapes', 'createExtrudeGeometry');
					if (c.bevel) from('shapes', 'bevelEdges');
					make = `createExtrudeGeometry(${literal(c.outline)}, { depth: ${fmt(c.depth ?? 1)}${c.holes ? `, holes: ${literal(c.holes)}` : ''}${c.bevel ? `, bevel: bevelEdges(${fmt(c.bevel)})` : ''} })`;
				} else {
					const name = `create${c.primitive[0]!.toUpperCase()}${c.primitive.slice(1)}Geometry`, own = c as unknown as Record<string, unknown>, args = Object.entries(SHAPES[c.primitive]);
					from('shapes', name);
					// Up to the last that is no default.
					while (args.length && (own[args[args.length - 1]![0]] ?? args[args.length - 1]![1]) === args[args.length - 1]![1]) args.pop();
					make = `${name}(${args.map(([k, d]) => literal(own[k] ?? d)).join(', ')})`;
				}
				lines.push(`const ${v} = uploadGeometry(scene, renderer, ${str(r.label)}, ${make});`);
			}
		} else {
			imports.add('registerMaterial');
			const m = (r.creation as { material: MaterialT }).material;
			lines.push(
				`const ${v} = registerMaterial(scene, ${str(r.label)}, { baseColor: ${vec(m.baseColor)}, metallic: ${fmt(m.metallic)}, roughness: ${fmt(m.roughness)}, castsShadow: ${m.castsShadow}${Object.entries(m)
					.filter(([k]) => !['baseColor', 'metallic', 'roughness', 'castsShadow'].includes(k))
					.map(([k, x]) => `, ${k}: ${literal(x)}`)
					.join('')} });`,
			);
			if (m.shading && m.shading !== 'pbr') models.add(`${m.shading}Shading`);
		}
	}
	if (lines.length) lines.push('');

	for (const n of nodes) {
		const k = n.attachment?.kind;
		const v = identifier(n.name, k === 'camera' ? 'camera' : k === undefined || k === 'mesh' ? 'node' : 'light', used);
		vars.set(n.key, v);
		imports.add('SceneNode');
		const props: string[] = [];
		if (n.name) props.push(`name: ${str(n.name)}`);
		if (n.position.some((c) => c !== 0)) props.push(`position: ${vec(n.position)}`);
		if (n.quaternion[0] !== 0 || n.quaternion[1] !== 0 || n.quaternion[2] !== 0 || n.quaternion[3] !== 1) props.push(`quaternion: ${vec(n.quaternion)}`);
		if (n.scale.some((c) => c !== 1)) props.push(`scale: ${vec(n.scale)}`);
		if (!n.visible) props.push('visible: false');
		if (n.layerMask !== 1n) props.push(`layerMask: 0x${n.layerMask.toString(16)}n`);
		const a = n.attachment;
		if (a?.kind === 'mesh') {
			const head = `kind: 'mesh', geometry: ${vars.get(a.geometry) ?? 'undefined /* unknown geometry */'}, material: ${vars.get(a.material) ?? 'undefined /* unknown material */'}, castShadow: ${a.castShadow}, receiveShadow: ${a.receiveShadow}`;
			if (a.instances) {
				if ('specs' in a.instances) {
					imports.add('composeInstanceMatrices');
					if (a.instances.specs.every((sp) => sp.quaternion === undefined && sp.scale === undefined)) imports.add('type Vec3');
				}
				props.push(`attachment: {\n\t\t${head.split(', ').join(',\n\t\t')},\n\t\tinstances: ${instancesCode(a.instances, '\t\t')},\n\t}`);
			} else {
				props.push(`attachment: { ${head} }`);
			}
		} else if (a && a.kind !== 'camera') {
			if (a.kind === 'rect-area-light') {
				imports.add('useRectAreaLights');
				if (a.castShadow) imports.add('useRectAreaLightShadows');
			}
			props.push(`attachment: { ${lightFields(a)} }`);
		} else if (a?.kind === 'camera') {
			props.push(`attachment: { kind: 'camera', fovRad: ${fmt(a.fovRad)}, near: ${fmt(a.near)}, far: ${fmt(a.far)}, reverseZ: ${a.reverseZ}${a.ortho ? `, ortho: { ${Object.entries(a.ortho).map(([k, v]) => `${k}: ${fmt(v as number)}`).join(', ')} }` : ''} }`);
		}
		lines.push(props.length ? `const ${v} = new SceneNode({\n${props.map((p) => `\t${p},`).join('\n')}\n});` : `const ${v} = new SceneNode();`);
		if (n.extras) lines.push(`${v}.extras = ${literal(n.extras)};`);
		lines.push(`${n.parent === null ? 'scene' : (vars.get(n.parent) ?? 'scene')}.add(${v});`);
	}

	for (const r of resources) if (r.changes?.['shading'] && r.changes['shading'] !== 'pbr') models.add(`${String(r.changes['shading'])}Shading`);
	if (more?.bodies.length || more?.joints.length) {
		lines.push('');
		if (more.ownPhysics) {
			from('physics', 'createPhysics');
			lines.push('// Call physics.update(seconds) once a frame.', 'const physics = createPhysics();');
		} else appProvided.push('physics (the app’s)');
		const names = new Map<string, string>(), joined = new Set(more.joints.flatMap((j) => [j.a, j.b]));
		for (const { node, spec, fit, geometry } of more.bodies) {
			const { shape: _s, size: _z, ...rest } = spec, [x, y, z] = fit.size, wide = fmt(Math.max(x, z) / 2), scaled = fit.scale.some((v) => Math.abs(v - 1) > 1e-6), own = `${vars.get(geometry ?? '')}.value`;
			let shape: string;
			if (fit.shape === 'hull') shape = `hull(${own}.positions${scaled ? `.map((v, i) => v * ${vec(fit.scale)}[i % 3]!)` : ''})`;
			else if (fit.shape === 'mesh') shape = scaled ? `mesh(${own}, new Float32Array([${[fit.scale[0], 0, 0, 0, 0, fit.scale[1], 0, 0, 0, 0, fit.scale[2], 0, 0, 0, 0, 1].map(fmt).join(', ')}]) as Mat4)` : `mesh(${own})`;
			else shape = fit.shape === 'ball' ? `ball(${fmt(Math.max(x, y, z) / 2)})` : fit.shape === 'box' ? `box(${vec(fit.size)})` : `${fit.shape}(${wide}, ${fmt(y)})`;
			if (fit.shape === 'mesh' && scaled) from('math', 'type Mat4');
			from('physics', fit.shape);
			if (!['hull', 'mesh'].includes(fit.shape) && fit.center.some((v) => Math.abs(v) > 1e-6)) {
				from('physics', 'compound');
				shape = `compound([[${shape}, ${vec(fit.center)}]])`;
			}
			const v = vars.get(node)!, add = `physics.add(${v}, { shape: ${shape}${Object.keys(rest).length ? `, ${literal(rest).slice(2, -2)}` : ''} });`;
			if (joined.has(node)) {
				const name = identifier(`${v} body`, 'body', used);
				names.set(node, name);
				lines.push(`const ${name} = ${add}`);
			} else lines.push(add);
		}
		for (const { id: _id, a, b, ...rest } of more.joints) {
			const body = (id: string): string => names.get(id) ?? `physics.bodies.find((b) => b.node === ${vars.get(id)})!`;
			lines.push(`physics.join(${body(a)}, ${b ? body(b) : 'null'}${Object.keys(rest).length ? `, ${literal(rest)}` : ''});`);
		}
	}
	if (more?.view.transparency === 'any-order') from('renderer', 'useOIT'), lines.push('', 'useOIT();');
	if (more?.view.occlusion) from('renderer', 'useOcclusionCulling'), lines.push('', `useOcclusionCulling(${typeof more.view.occlusion === 'object' ? literal(more.view.occlusion) : ''});`);
	if (more?.view.liveLight) {
		from('bake', 'createLiveLight');
		lines.push('', '// Call liveLight.update() once a frame, before rendering.', `const liveLight = createLiveLight(scene, renderer, ${literal(more.view.liveLight)});`);
	}
	if (more?.bake) {
		const { probes, maxSeconds: _m, texels = 4, samples = 32, bounces = 2, size = 1024, ...rest } = more.bake;
		from('bake', 'bakeLight');
		lines.push('', `${probes ? 'const bake = ' : ''}await bakeLight(scene, renderer, ${literal({ texels, samples, bounces, size, ...rest })});`);
		if (probes) lines.push(`bake.probes(${vec(probes.min)}, ${vec(probes.max)}, ${fmt(probes.spacing)});`);
	}
	if (models.size) {
		from('shading', 'useShadingModel', ...models);
		lines.unshift(...[...models].sort().map((m) => `useShadingModel(${m});`));
	}
	if (placed) {
		from('core', 'type GeometryData', 'type ResourceHandle', 'type SceneNodeOptions');
		imports.add('SceneNode');
		lines.unshift('/** A solid, put in its place among others. */', "const placed = (geometry: ResourceHandle<GeometryData>, at: SceneNodeOptions) => Object.assign(new SceneNode(at), { attachment: { kind: 'mesh', geometry } }) as unknown as SceneNode;");
	}

	const list = (names: Iterable<string>): string => [...names].sort((x, y) => x.replace('type ', '').localeCompare(y.replace('type ', ''))).join(', ');
	const header = [
		'// Scene as code — generated by @ather3d/devtools-bridge (deterministic; safe to diff).',
		`import { ${list(imports)} } from 'ather3d';`,
		...[...others].sort(([x], [y]) => x.localeCompare(y)).map(([m, names]) => `import { ${list(names)} } from 'ather3d/${m}';`),
	];
	if (appProvided.length) header.push(`// App-provided resources (not re-created here): ${appProvided.join(', ')}`);
	// Rect area lights draw once their code has loaded: await this to see them in the first frame.
	if (imports.has('useRectAreaLightShadows')) lines.unshift('void useRectAreaLightShadows();');
	if (imports.has('useRectAreaLights')) lines.unshift('void useRectAreaLights();');
	return [...header, '', ...lines].join('\n').replace(/\n+$/, '') + '\n';
}

/** Minimal line-based unified diff (LCS) with 3 lines of context. */
export function unifiedDiff(before: string, after: string, fromName = 'a/scene.before.ts', toName = 'b/scene.after.ts'): string {
	if (before === after) return '';
	const a = before.split('\n');
	const b = after.split('\n');
	type Op = { t: ' ' | '-' | '+'; line: string; ai: number; bi: number };
	let ops: Op[] = [];
	const n = a.length;
	const m = b.length;
	if (n * m > 4_000_000) {
		ops = [...a.map((line, i) => ({ t: '-' as const, line, ai: i, bi: 0 })), ...b.map((line, i) => ({ t: '+' as const, line, ai: n, bi: i }))];
	} else {
		const w = m + 1;
		const lcs = new Uint32Array((n + 1) * w);
		for (let i = n - 1; i >= 0; i--) {
			for (let j = m - 1; j >= 0; j--) {
				lcs[i * w + j] = a[i] === b[j] ? lcs[(i + 1) * w + j + 1]! + 1 : Math.max(lcs[(i + 1) * w + j]!, lcs[i * w + j + 1]!);
			}
		}
		let i = 0;
		let j = 0;
		while (i < n || j < m) {
			if (i < n && j < m && a[i] === b[j]) {
				ops.push({ t: ' ', line: a[i]!, ai: i, bi: j });
				i++;
				j++;
			} else if (i < n && (j === m || lcs[(i + 1) * w + j]! >= lcs[i * w + j + 1]!)) {
				ops.push({ t: '-', line: a[i]!, ai: i, bi: j });
				i++;
			} else {
				ops.push({ t: '+', line: b[j]!, ai: i, bi: j });
				j++;
			}
		}
	}

	const out = [`--- ${fromName}`, `+++ ${toName}`];
	const CONTEXT = 3;
	let k = 0;
	while (k < ops.length) {
		while (k < ops.length && ops[k]!.t === ' ') k++;
		if (k >= ops.length) break;
		const start = Math.max(0, k - CONTEXT);
		let end = k;
		let lastChange = k;
		while (end < ops.length) {
			if (ops[end]!.t !== ' ') lastChange = end;
			else if (end - lastChange > CONTEXT * 2) break;
			end++;
		}
		end = Math.min(ops.length, lastChange + CONTEXT + 1);
		const hunk = ops.slice(start, end);
		const aStart = hunk[0]!.ai;
		const bStart = hunk[0]!.bi;
		const aLen = hunk.filter((o) => o.t !== '+').length;
		const bLen = hunk.filter((o) => o.t !== '-').length;
		out.push(`@@ -${aLen ? aStart + 1 : aStart},${aLen} +${bLen ? bStart + 1 : bStart},${bLen} @@`);
		for (const o of hunk) out.push(`${o.t}${o.line}`);
		k = end;
	}
	return out.join('\n') + '\n';
}
