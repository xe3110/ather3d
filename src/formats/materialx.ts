// MaterialX files (.mtlx): materials alone, for meshes of the app's own.
import { SceneNode } from '../core/index.ts';
import type { ModelMaterial, ModelReader } from './load.ts';
import type { GraphNode } from './mtlx.ts';
import { childrenOf, parseXML, type Xml } from './xml.ts';

/** MaterialX, for `loadModel()`: what it loads has `materials` by name, and no meshes. Give `physical: physicalMaterial` for coats, glass, velvet and thin films. */
export const materialx: ModelReader = async (file, { warn }) => {
	const { isSurface, surfaceOf } = await import('./mtlx.ts'), top = childrenOf(parseXML(new TextDecoder().decode(file)), 'materialx')[0];
	if (!top) throw new Error('ather3d: this is not a MaterialX file');
	const named = (within: Xml, name: string | undefined): Xml | undefined => within.children.find((c) => c.attrs['name'] === name && c.tag !== 'input');
	const nodes = new Map<Xml, GraphNode>(), spaceOf = (x: Xml, within: Xml): string | undefined => x.attrs['colorspace'] ?? within.attrs['colorspace'] ?? top.attrs['colorspace'];
	const nodeOf = (x: Xml, within: Xml): GraphNode => {
		let node = nodes.get(x);
		if (!node) nodes.set(x, (node = {
			kind: x.tag,
			input(name) {
				const colorspace = name.split(':')[1], own = childrenOf(x, 'input').find((i) => i.attrs['name'] === name.split(':')[0]);
				return colorspace ? own && spaceOf(own, within) : own ? valueOf(own, within) : name === 'geomprop' || name === 'file' ? x.attrs[name] : undefined;
			},
		}));
		return node;
	};
	const valueOf = (x: Xml, within: Xml, depth = 0): ReturnType<GraphNode['input']> => {
		const { value, type = '', nodename, nodegraph, output, interfacename } = x.attrs;
		if (depth > 16) return undefined;
		if (interfacename) { const to = childrenOf(within, 'input').find((i) => i.attrs['name'] === interfacename); if (to) return valueOf(to, top, depth + 1); }
		if (nodegraph || (output && !nodename)) {
			const graph = nodegraph ? named(top, nodegraph) : within, outs = childrenOf(graph, 'output'), to = outs.find((o) => o.attrs['name'] === output) ?? outs[0];
			return graph && to && valueOf(to, graph, depth + 1);
		}
		const to = nodename ? named(within, nodename) ?? named(top, nodename) : undefined;
		if (to) return { node: nodeOf(to, within.children.includes(to) ? within : top), out: output ?? 'out' };
		if (value === undefined) return undefined;
		return /^(filename|string|geomname)$/.test(type) ? (type === 'filename' ? (within.attrs['fileprefix'] ?? top.attrs['fileprefix'] ?? '') : '') + value : type === 'boolean' ? value === 'true' : value.split(',').map(Number);
	};
	const materials = childrenOf(top, 'surfacematerial').flatMap((m): ModelMaterial[] => {
		const from = childrenOf(m, 'input').find((i) => i.attrs['name'] === 'surfaceshader'), shader = from && valueOf(from, top);
		if (shader && typeof shader === 'object' && 'node' in shader && isSurface(shader.node.kind)) return [surfaceOf(m.attrs['name'] ?? '', shader.node, warn)];
		warn(`the material ${m.attrs['name']} is of a kind that can't be read`);
		return [];
	});
	return { root: new SceneNode(), meshes: [], materials };
};
