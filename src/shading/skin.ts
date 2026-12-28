import { pbrShading, type ShadingModelDef } from './index.ts';

/** Rewrites the PBR model's light sum; everything else, environment light and highlights included, stays as it is. */
const soften = (body: string, wgsl: boolean): string => {
	const [v3, vec, num] = wgsl ? ['vec3f', 'let', 'let'] : ['vec3', 'vec3', 'float'], sw = `(${wgsl ? 'mat.' : ''}u_sheenColor${body.includes('mrSample') ? ' * mrSample.r' : ''})`;
	return body
		// Light from all around, too, bounces about in it and comes out warmer.
		.replace(/ \+ ibl( \+ emissive)/, ` + ibl * (1.0 + ${sw})$1`)
		.replace(
		/ {4}direct .*ndl;/,
		// Red goes farthest in skin: it wraps around the form, evens out the normal map, and bleeds into the edges of shadows.
		// Past the edge of light a shadow map only says that the skin shades itself, which the wrapping stands in for.
		`    ${vec} sw = ${sw};
    ${num} sg = dot(Ng, L);
    ${vec} st = clamp((mix(${v3}(dot(N, L)), ${v3}(sg), sw) + sw) / (1.0 + sw), ${v3}(0.0), ${v3}(1.0));
    ${vec} sh = mix(pow(${v3}(clamp(atten / max(ls.w, 0.000001), 0.0, 1.0)), 1.0 / (1.0 + 2.0 * sw)), ${v3}(1.0), sw * (1.0 - smoothstep(-0.1, 0.35, sg)));
    direct ${wgsl ? '= direct +' : '+='} kD * albedo.rgb / 3.14159265 * lightColor * ls.w * pow(st, 1.0 + sw) * sh + spec * radiance * ndl;`,
	);
};

/**
 * Skin: PBR with direct light that spreads under the surface before it leaves, by `scatterColor` per color channel. With a
 * metallic-roughness texture, its red channel says how much of the surface is skin (1) or something else, such as hair or cloth (0).
 */
export const skinShading: ShadingModelDef = {
	name: 'skin',
	lit: true,
	metallicRoughness: true,
	pack: (p, u) => u.set(p.scatterColor ?? [0.28, 0.1, 0.06], 16),
	wgsl: (graph, shadows) => soften(pbrShading.wgsl(graph, shadows), true),
	glsl: (graph, shadows) => soften(pbrShading.glsl(graph, shadows), false),
};
