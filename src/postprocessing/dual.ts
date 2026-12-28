// What the passes' shaders are built from. They are written once, in the GLSL that `toWGSL()` (../shading/dual.ts) translates.

/** @internal A quad that shows its texture as it is. */
export const COPY = { key: 'copy', code: 'vec4 run(vec2 uv) {\n  return tex0(uv);\n}' } as const;

/** @internal The names of texture `k`: the first two are what shader bodies call them. */
export const nameOf = (wgsl: boolean, k: number): string => (wgsl ? '' : 'u_') + (['baseColor', 'mr'][k] ?? `t${k}`) + 'Tex';

/** @internal What a pass's shader can use: `params`, and `tex0(uv)` to `tex<n - 1>(uv)` for its `n` textures. `floats`: how many come before `params`. */
export function declarations(wgsl: boolean, n: number, floats: number, size: number): string {
	let s = wgsl
		? `struct PostParams { named: array<vec4f, ${floats / 4}>, params: array<vec4f, ${size}> }
@group(1) @binding(0) var<uniform> mat: PostParams;
`
		: `precision highp float;
precision highp sampler2D;
out vec4 fragColor;
uniform vec4 u_uvTransforms[${size}];
#define params u_uvTransforms
`;
	for (let k = 0; k < n; k++) {
		const t = nameOf(wgsl, k), sampler = t.replace('Tex', 'Sampler');
		s += wgsl
			? `@group(1) @binding(${1 + k * 2}) var ${t}: texture_2d<f32>;
@group(1) @binding(${2 + k * 2}) var ${sampler}: sampler;
fn tex${k}(uv: vec2f) -> vec4f { return textureSampleLevel(${t}, ${sampler}, uv, 0.0); }
`
			: `uniform sampler2D ${t};
vec4 tex${k}(vec2 uv) { return textureLod(${t}, uv, 0.0); }
`;
	}
	return s;
}
