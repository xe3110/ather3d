import type { InstanceSpec, LightSnapshot, MaterialSpec, QuatT, Vec3T } from './protocol.ts';

/** Engine-agnostic description of a scene, in traversal order, used to emit paste-ready TypeScript. */
export interface CodegenResource {
	readonly key: string;
	readonly label: string;
	readonly kind: 'geometry' | 'material';
	/** `null` → provided by the application (referenced, never re-created). */
	readonly creation:
		| { readonly primitive: 'box'; readonly size: number }
		| { readonly primitive: 'sphere'; readonly radius: number; readonly widthSegments: number; readonly heightSegments: number }
		| { readonly material: Required<MaterialSpec> }
		| null;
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
}

const RESERVED = new Set(
	'break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static implements interface package private protected public await scene renderer'.split(' '),
);

export function fmt(n: number): string {
	if (!Number.isFinite(n)) return String(n);
	const r = Number(n.toPrecision(6));
	return Object.is(r, -0) ? '0' : String(r);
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
const str = (s: string): string => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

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
export function generateSceneCode(resources: readonly CodegenResource[], nodes: readonly CodegenNode[]): string {
	const used = new Set<string>();
	const vars = new Map<string, string>();
	const imports = new Set<string>();
	const lines: string[] = [];

	const appProvided: string[] = [];
	for (const r of resources) {
		const v = identifier(r.label, r.kind === 'geometry' ? 'geometry' : 'material', used);
		vars.set(r.key, v);
		if (r.creation === null) {
			appProvided.push(`${v} (${r.label})`);
		} else if ('primitive' in r.creation) {
			imports.add('uploadGeometry');
			if (r.creation.primitive === 'box') {
				imports.add('createBoxGeometry');
				lines.push(`const ${v} = uploadGeometry(scene, renderer, ${str(r.label)}, createBoxGeometry(${fmt(r.creation.size)}));`);
			} else {
				imports.add('createSphereGeometry');
				const c = r.creation;
				lines.push(`const ${v} = uploadGeometry(scene, renderer, ${str(r.label)}, createSphereGeometry(${fmt(c.radius)}, ${c.widthSegments}, ${c.heightSegments}));`);
			}
		} else {
			imports.add('registerMaterial');
			const m = r.creation.material;
			lines.push(
				`const ${v} = registerMaterial(scene, ${str(r.label)}, { baseColor: ${vec(m.baseColor)}, metallic: ${fmt(m.metallic)}, roughness: ${fmt(m.roughness)}, castsShadow: ${m.castsShadow} });`,
			);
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
		lines.push(`${n.parent === null ? 'scene' : (vars.get(n.parent) ?? 'scene')}.add(${v});`);
	}

	const header = [
		'// Scene as code — generated by @ather3d/devtools-bridge (deterministic; safe to diff).',
		`import { ${[...imports].sort((x, y) => x.replace('type ', '').localeCompare(y.replace('type ', ''))).join(', ')} } from 'ather3d';`,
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
