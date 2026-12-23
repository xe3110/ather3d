import { MATERIAL_UNIFORMS, compileToGLSL300, compileToWGSL, type MaterialGraph, type ShaderDataType } from 'ather3d/shading';

export interface MaterialDiagnostic {
	readonly severity: 'error' | 'warning' | 'info';
	readonly path: string;
	readonly message: string;
}

export interface MaterialCompileResult {
	readonly ok: boolean;
	readonly diagnostics: readonly MaterialDiagnostic[];
	readonly uniforms: ReadonlyArray<{ readonly name: string; readonly type: ShaderDataType }>;
	readonly wgsl: string | null;
	readonly glsl: { readonly vertex: string; readonly fragment: string } | null;
}

const ARITY: Record<ShaderDataType, number> = { f32: 1, i32: 1, u32: 1, bool: 1, vec2f: 2, vec3f: 3, vec4f: 4, mat4x4f: 16 };
const EMITTABLE_CONST: ReadonlySet<string> = new Set(['f32', 'vec2f', 'vec3f', 'vec4f']);
const RESERVED = new Set(
	'fn let var const struct return if else loop for while break continue switch case default discard true false enable alias override uniform in out inout attribute varying precision highp mediump lowp void main mat vec texture sampler'.split(' '),
);

/**
 * Validates an untrusted JSON material graph against the `ather3d/shading` AST
 * contract, then emits WGSL (WebGPU) and GLSL 300 es (WebGL 2) with the engine's
 * own compiler. Driver-level compilation still happens on the device.
 */
export function compileMaterialGraph(input: unknown): MaterialCompileResult {
	const diagnostics: MaterialDiagnostic[] = [];
	const uniforms = new Map<string, ShaderDataType>();
	const err = (path: string, message: string): void => void diagnostics.push({ severity: 'error', path, message });
	const warn = (path: string, message: string, severity: 'warning' | 'info' = 'warning'): void => void diagnostics.push({ severity, path, message });
	let nodeCount = 0;

	const checkNode = (node: unknown, expected: ShaderDataType, path: string, depth: number): void => {
		if (++nodeCount > 10_000) return err(path, 'graph exceeds 10,000 nodes');
		if (depth > 64) return err(path, 'graph exceeds depth 64');
		if (typeof node !== 'object' || node === null || Array.isArray(node)) return err(path, 'expected a shader node object');
		const n = node as Record<string, unknown>;
		const type = n['type'];
		if (typeof type !== 'string' || !(type in ARITY)) return err(`${path}.type`, `unknown type ${JSON.stringify(type)}; expected one of ${Object.keys(ARITY).join(', ')}`);
		if (type !== expected) err(`${path}.type`, `type mismatch: expected ${expected}, got ${type}`);
		const t = type as ShaderDataType;
		const numbers = (v: unknown, p: string): void => {
			if (!Array.isArray(v)) return err(p, 'expected an array of numbers');
			if (v.length !== ARITY[t]) err(p, `${t} needs ${ARITY[t]} component(s), got ${v.length}`);
			v.forEach((c, i) => {
				if (typeof c !== 'number' || !Number.isFinite(c)) err(`${p}[${i}]`, 'must be a finite number');
			});
		};
		switch (n['op']) {
			case 'const':
				if (!EMITTABLE_CONST.has(t)) err(`${path}.type`, `const nodes of type ${t} cannot be emitted by the ather3d compiler`);
				numbers(n['value'], `${path}.value`);
				break;
			case 'uniform': {
				const name = n['name'];
				if (typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name)) err(`${path}.name`, 'uniform name must be an identifier (≤ 64 chars)');
				else if (RESERVED.has(name) || name.startsWith('__') || /^gl_/.test(name)) err(`${path}.name`, `"${name}" is reserved in WGSL/GLSL`);
				else if (!MATERIAL_UNIFORMS.has(name)) err(`${path}.name`, `"${name}" is not a MaterialUniforms field, so nothing would upload it; use one of ${[...MATERIAL_UNIFORMS.keys()].join(', ')}`);
				else if (MATERIAL_UNIFORMS.get(name) !== t) err(`${path}.type`, `uniform "${name}" must be ${MATERIAL_UNIFORMS.get(name)}, got ${t}`);
				else if (uniforms.has(name) && uniforms.get(name) !== t) err(`${path}.name`, `uniform "${name}" redeclared as ${t} (was ${uniforms.get(name)})`);
				else uniforms.set(name, t);
				numbers(n['defaultValue'], `${path}.defaultValue`);
				break;
			}
			case 'add':
			case 'sub':
			case 'mul':
				checkNode(n['left'], t, `${path}.left`, depth + 1);
				checkNode(n['right'], t, `${path}.right`, depth + 1);
				break;
			case 'clamp': {
				checkNode(n['value'], t, `${path}.value`, depth + 1);
				const min = n['min'];
				const max = n['max'];
				if (typeof min !== 'number' || !Number.isFinite(min) || typeof max !== 'number' || !Number.isFinite(max)) err(path, 'clamp min/max must be finite numbers');
				else if (min > max) err(path, `clamp min (${min}) > max (${max})`);
				break;
			}
			default:
				err(`${path}.op`, `unknown op ${JSON.stringify(n['op'])}; expected const | uniform | add | sub | mul | clamp`);
		}
	};

	const g = input as Record<string, unknown> | null;
	if (typeof g !== 'object' || g === null || Array.isArray(g)) {
		err('$', 'graph must be an object { label, baseColor, metallic, roughness, receiveShadows }');
	} else {
		if (typeof g['label'] !== 'string' || !g['label']) err('$.label', 'label must be a non-empty string');
		if (typeof g['receiveShadows'] !== 'boolean') err('$.receiveShadows', 'must be a boolean');
		checkNode(g['baseColor'], 'vec4f', '$.baseColor', 0);
		checkNode(g['metallic'], 'f32', '$.metallic', 0);
		checkNode(g['roughness'], 'f32', '$.roughness', 0);
		const r = g['roughness'] as Record<string, unknown> | undefined;
		if (r && r['op'] !== 'clamp') warn('$.roughness', 'roughness is not clamped; values below ~0.04 cause specular aliasing (wrap it in clamp(…, 0.04, 1))');
		const m = g['metallic'] as Record<string, unknown> | undefined;
		if (m && m['op'] !== 'clamp') warn('$.metallic', 'metallic is not clamped to [0, 1]');
		const bc = g['baseColor'] as { op?: string; value?: number[]; defaultValue?: number[] } | undefined;
		const color = bc?.op === 'const' ? bc.value : bc?.op === 'uniform' ? bc.defaultValue : undefined;
		if (Array.isArray(color)) {
			if (color.slice(0, 3).some((c) => c > 1 || c < 0)) warn('$.baseColor', 'baseColor outside linear [0, 1]: did you pass sRGB bytes? Convert to linear floats.');
			if (typeof color[3] === 'number' && color[3] < 1) warn('$.baseColor', 'alpha < 1: the StandardPBR pipeline renders opaque (no blending).', 'info');
		}
	}

	const ok = !diagnostics.some((d) => d.severity === 'error');
	let wgsl: string | null = null;
	let glsl: MaterialCompileResult['glsl'] = null;
	if (ok) {
		try {
			wgsl = compileToWGSL(input as MaterialGraph);
			glsl = compileToGLSL300(input as MaterialGraph);
		} catch (e) {
			err('$', `compiler error: ${(e as Error).message}`);
		}
	}
	return {
		ok: ok && wgsl !== null,
		diagnostics,
		uniforms: [...uniforms].map(([name, type]) => ({ name, type })),
		wgsl,
		glsl,
	};
}
