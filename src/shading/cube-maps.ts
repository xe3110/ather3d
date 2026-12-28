// Cube textures in the built-in materials: what useCubeMaps() installs. A cube map of a color, of roughness and so on
// is looked up along the direction from the mesh's origin to each point, so the mesh needs no UVs and has no seams.
import { effects, type RenderEffect } from './index.ts';

/**
 * How the texture coordinates of the cube face `p` points at change along `d`: what a UV's derivative is to a 2D map.
 * Each pixel measures on its own face, so nothing shows where two meet.
 */
const CUBE_GRAD = (wgsl: boolean): string => {
	const code = `fn cubeGrad(p: vec3f, d: vec3f) -> vec2f {
  let a = abs(p);
  var s = vec3f(1.0, 0.0, 0.0);
  var t = vec3f(0.0, -1.0, 0.0);
  var n = vec3f(0.0, 0.0, 1.0);
  if (a.x >= a.y && a.x >= a.z) { s = vec3f(0.0, 0.0, -1.0); n = vec3f(1.0, 0.0, 0.0); }
  else if (a.y >= a.z) { t = vec3f(0.0, 0.0, 1.0); n = vec3f(0.0, 1.0, 0.0); }
  let side = sign(dot(n, p));
  if (n.y > 0.0) { t = t * side; } else { s = s * side; }
  let k = max(abs(dot(n, p)), 1e-9);
  return (vec2f(dot(s, d), dot(t, d)) - vec2f(dot(s, p), dot(t, p)) * dot(n, d) * side / k) / k;
}`;
	return wgsl ? code : code.replace('fn cubeGrad(p: vec3f, d: vec3f) -> vec2f', 'vec2 cubeGrad(vec3 p, vec3 d)').replace('let side', 'float side').replace('let k', 'float k').replace(/(let|var) /g, 'vec3 ').replace(/(vec\d)f/g, '$1');
};

/** Gives the lookups that need more than a direction theirs: tangents for normal and anisotropy maps, a matcap's normal. */
const along = (src: string, wgsl: boolean): string => {
	const [p, x, y] = wgsl ? ['in.pos', 'dpdx', 'dpdy'] : ['v_pos', 'dFdx', 'dFdy'];
	const world = wgsl ? 'in.worldPos' : 'v_worldPos';
	// A copy of perturbNormal() whose UV is a direction.
	const flat = /^(fn|vec3) perturbNormal\([\s\S]*?\n\}/m.exec(src)?.[0] ?? '';
	const cube = flat
		.replace('perturbNormal', 'perturbCube')
		.replace(wgsl ? 'uv: vec2f' : 'vec2 uv', wgsl ? 'uv: vec3f' : 'vec3 uv')
		.replace(`${x}(uv)`, `cubeGrad(uv, ${x}(uv))`)
		.replace(`${y}(uv)`, `cubeGrad(uv, ${y}(uv))`);
	const out = src
		.replace(new RegExp(`perturbNormal\\((\\w+), ${world}, ${p},`, 'g'), `perturbCube($1, ${world}, ${p},`)
		.replace(new RegExp(`(aduv\\d = )(${x}|${y})\\(${p}\\)`, 'g'), `$1cubeGrad(${p}, $2(${p}))`);
	if (out === src) return src;
	const head = `${CUBE_GRAD(wgsl)}\n${cube}\n`;
	return wgsl ? out + '\n' + head : out.replace('\nvoid main() {', `\n${head}void main() {`);
};

const cubeEffect: RenderEffect = {
	frame() {},
	draw: () => null,
	// A toon gradient is a ramp from dark to light, with no direction to look a cube up along.
	cubes: (slot) => slot !== 'gradient',
	post(src, wgsl, graph) {
		const cubes = graph.shadingModel === 'custom' ? [] : (graph.textures ?? []).filter((t) => t.cube).map((t) => t.slot);
		if (cubes.includes('matcap')) src = src.replace(/vec2f?\(mcUV\.x, 1\.0 - mcUV\.y\)/, 'Nc');
		return cubes.some((s) => s === 'normal' || s === 'clearcoatNormal' || s === 'anisotropy') ? along(src, wgsl) : src;
	},
};

/**
 * Lets built-in materials take cube textures (`TextureData.cube`) for any map but the toon model's gradient: a planet's
 * color and relief, a die's faces, light baked around an object. They are looked up from the mesh's origin outward
 * (each instance's own, when it is instanced), turning and scaling with the mesh, and cut out shadows as other maps do.
 * A tangent-space normal map's X and Y run along each face's rows and up its columns, as in a 2D one; a cube matcap is
 * looked up by the normal in camera space (+Z toward the camera), so it covers the whole sphere. Without this call only
 * `envMapTexture`, the scene's environment and background, and custom materials read cube textures. Call it once,
 * before the first `render()`.
 */
export function useCubeMaps(): void {
	if (!effects.includes(cubeEffect)) effects.push(cubeEffect);
}
