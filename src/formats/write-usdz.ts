// USDZ files: what iPhones, iPads and Macs show in the room (AR Quick Look), and Reality Composer opens.
import type { AnimationClip } from '../animation/index.ts';
import type { GeometryData, MaterialData, ResourceHandle, SceneNode, TextureData } from '../core/index.ts';
import { crc32 } from './png.ts';
import type { Rigged } from './write-usd-rig.ts';
import { instancesOf, pictureOf, roughnessOf, sayer, settle, shows, type ExportOptions } from './written.ts';

/** Files in a zip archive as USDZ wants them: not packed, and each starting at a multiple of 64 bytes. */
const zip = (files: ReadonlyMap<string, Uint8Array>): Uint8Array => {
	const parts: Uint8Array[] = [], index: Uint8Array[] = [];
	let at = 0;
	for (const [name, data] of files) {
		const id = new TextEncoder().encode(name), sum = crc32(data);
		const head = (start: number, sign: number, more: number): { bytes: Uint8Array; view: DataView } => {
			const bytes = new Uint8Array(start + id.length + more), view = new DataView(bytes.buffer), o = start > 30 ? 2 : 0;
			view.setUint32(0, sign, true);
			// The version that can read it, and a date: the first day of 1980, where zip files' time starts.
			[[4 + o, 20], [12 + o, 33], [26 + o, id.length], [28 + o, more]].forEach(([k, x]) => view.setUint16(k!, x!, true));
			[[14 + o, sum], [18 + o, data.length], [22 + o, data.length]].forEach(([k, x]) => view.setUint32(k!, x!, true));
			bytes.set(id, start);
			return { bytes, view };
		};
		// Room for an extra part, which takes 4 bytes itself.
		const more = 4 + ((64 - ((at + 34 + id.length) % 64)) % 64), local = head(30, 0x04034b50, more), entry = head(46, 0x02014b50, 0);
		local.view.setUint16(30 + id.length, 0x1986, true);
		local.view.setUint16(32 + id.length, more - 4, true);
		entry.view.setUint16(4, 20, true);
		entry.view.setUint32(42, at, true);
		parts.push(local.bytes, data);
		index.push(entry.bytes);
		at += local.bytes.length + data.length;
	}
	const end = new DataView(new ArrayBuffer(22)), size = index.reduce((n, b) => n + b.length, 0);
	end.setUint32(0, 0x06054b50, true);
	end.setUint16(8, files.size, true);
	end.setUint16(10, files.size, true);
	end.setUint32(12, size, true);
	end.setUint32(16, at, true);
	const out = new Uint8Array(at + size + 22);
	let o = 0;
	for (const part of [...parts, ...index, new Uint8Array(end.buffer)]) out.set(part, o), (o += part.length);
	return out;
};

/**
 * Writes `root` and what is under it as a USDZ file: meshes with their places, instances, vertex colors, materials,
 * pictures, skeletons and blend shapes, and an `animation`, which plays over and over where iPhones show it. One unit
 * is a meter. Link to it with `<a rel="ar">` around an `<img>`, and iPhones show it in the room.
 */
export async function exportUSDZ(root: SceneNode, options: ExportOptions & { /** A file has one timeline, so one clip. */ readonly animation?: AnimationClip } = {}): Promise<Uint8Array> {
	const warn = sayer(options), shapes = new Map<GeometryData, string>(), looks = new Map<MaterialData, string>(), pictures = new Map<TextureData, { file: string; data: Promise<Uint8Array> } | undefined>(), shapeText: string[] = [], lookText: string[] = [];
	const short = (x: number): string => `${+x.toPrecision(7)}`, tuple = (v: ArrayLike<number>): string => `(${Array.from(v, short).join(', ')})`;
	const tuples = (a: ArrayLike<number>, n: number, keep = n): string => Array.from({ length: a.length / n }, (_, i) => tuple(Array.from({ length: keep }, (__, k) => a[i * n + k]!))).join(', ');
	const matrix = (m: ArrayLike<number>): string => `matrix4d xformOp:transform = (${[0, 4, 8, 12].map((c) => tuple([m[c]!, m[c + 1]!, m[c + 2]!, m[c + 3]!])).join(', ')})\nuniform token[] xformOpOrder = ["xformOp:transform"]\n`;
	const shapeOf = (g: GeometryData): string => {
		if (!shapes.has(g)) {
			const id = `Shape${shapes.size}`, count = g.positions.length / 3;
			shapes.set(g, id);
			shapeText.push(`def Mesh "${id}"\n{\nuniform token subdivisionScheme = "none"\nint[] faceVertexCounts = [${new Array(Math.floor(g.indices.length / 3)).fill(3).join(', ')}]\nint[] faceVertexIndices = [${g.indices.join(', ')}]\nfloat3[] extent = [${tuple(g.bounds.min)}, ${tuple(g.bounds.max)}]\npoint3f[] points = [${tuples(g.positions, 3)}]\nnormal3f[] normals = [${tuples(g.normals, 3)}] (\ninterpolation = "vertex"\n)\n${
				([g.uvs, g.uvs1] as const).map((uv, k) => uv ? `texCoord2f[] primvars:st${k || ''} = [${Array.from({ length: count }, (_, i) => tuple([uv[i * 2]!, 1 - uv[i * 2 + 1]!])).join(', ')}] (\ninterpolation = "vertex"\n)\n` : '').join('')
			}${g.colors ? `color3f[] primvars:displayColor = [${tuples(g.colors, 4, 3)}] (\ninterpolation = "vertex"\n)\n` : ''}}`);
		}
		return shapes.get(g)!;
	};
	const lookOf = (m: MaterialData): string => {
		if (looks.has(m)) return looks.get(m)!;
		const id = `Look${looks.size}`, path = `/Looks/${id}`, inputs: string[] = [], shaders: string[] = [], unlit = m.shading === 'unlit';
		looks.set(m, id);
		const shader = (name: string, kind: string, out: string, lines: readonly string[]): void => void shaders.push(`def Shader "${name}"\n{\nuniform token info:id = "${kind}"\n${lines.join('\n')}\n${out}\n}`);
		/** Links an input to a channel of a picture; says whether there is one. */
		const picture = (slot: 'baseColorTexture', input: string, channel: string, scale: readonly number[] = [1, 1, 1, 1]): boolean => {
			const tex = (m[slot] as ResourceHandle<TextureData> | undefined)?.value;
			if (!tex) return false;
			if (!pictures.has(tex)) {
				const data = pictureOf(tex, slot, warn);
				pictures.set(tex, data && { file: `textures/${pictures.size}.png`, data });
			}
			const found = pictures.get(tex);
			if (!found) return false;
			const name = `${slot}_${input.split(':').pop()!}`, { offset: [x, y] = [0, 0], scale: [w, h] = [1, 1], rotation: a = 0, matrix: general, texCoord = 0 } = m.textureTransforms?.[(slot as string === 'metallicRoughnessTexture' ? 'mr' : slot.replace('Texture', '')) as 'baseColor'] ?? {}, normal = slot as string === 'normalTexture';
			if (general || texCoord > 1) warn(`${slot}: a transform given as a matrix, or a UV set past the second, can't be written`);
			const wrap = (how: string | undefined): string => (how === 'clamp-to-edge' ? 'clamp' : how === 'mirrored-repeat' ? 'mirror' : 'repeat');
			shader(`${name}_uv`, 'UsdPrimvarReader_float2', 'float2 outputs:result', [`string inputs:varname = "st${texCoord === 1 ? 1 : ''}"`]);
			shader(`${name}_place`, 'UsdTransform2d', 'float2 outputs:result', [`float2 inputs:in.connect = <${path}/${name}_uv.outputs:result>`, `float inputs:rotation = ${short((a * 180) / Math.PI)}`, `float2 inputs:scale = ${tuple([w, h])}`, `float2 inputs:translation = ${tuple([Math.sin(a) * h + x, 1 - Math.cos(a) * h - y])}`]);
			shader(name, 'UsdUVTexture', `${channel === 'rgb' ? 'float3' : 'float'} outputs:${channel}`, [
				`asset inputs:file = @${found.file}@`, `token inputs:sourceColorSpace = "${tex.format.endsWith('srgb') ? 'sRGB' : 'raw'}"`, `float2 inputs:st.connect = <${path}/${name}_place.outputs:result>`, `token inputs:wrapS = "${wrap(tex.wrapS)}"`, `token inputs:wrapT = "${wrap(tex.wrapT)}"`,
				// Normals run from -1 to 1 there.
				`float4 inputs:scale = ${tuple(normal ? [2, 2, 2, 1] : scale)}`, ...(normal ? ['float4 inputs:bias = (-1, -1, -1, 0)'] : []),
			]);
			inputs.push(`${input}.connect = <${path}/${name}.outputs:${channel}>`);
			return true;
		};
		const slot = (name: string): 'baseColorTexture' => name as 'baseColorTexture', [r, g, b, alpha] = m.baseColor ?? [1, 1, 1, 1], glow = m.emissiveFactor ?? (m.emissiveTexture ? [1, 1, 1] : [0, 0, 0]);
		// What light does nothing to glows in its own color.
		if (unlit ? !picture('baseColorTexture', 'color3f inputs:emissiveColor', 'rgb', [r, g, b, 1]) : !picture('baseColorTexture', 'color3f inputs:diffuseColor', 'rgb', [r, g, b, 1])) inputs.push(`color3f inputs:${unlit ? 'emissive' : 'diffuse'}Color = ${tuple([r, g, b])}`);
		if (unlit) inputs.push('color3f inputs:diffuseColor = (0, 0, 0)');
		else if (!picture(slot('emissiveTexture'), 'color3f inputs:emissiveColor', 'rgb', [...glow, 1])) inputs.push(`color3f inputs:emissiveColor = ${tuple(glow)}`);
		const rough = unlit ? 1 : roughnessOf(m), metal = m.metallic ?? 0;
		if (!picture(slot(m.roughnessTexture ? 'roughnessTexture' : 'metallicRoughnessTexture'), 'float inputs:roughness', 'g', [1, rough, 1, 1])) inputs.push(`float inputs:roughness = ${short(rough)}`);
		if (!picture(slot(m.metalnessTexture ? 'metalnessTexture' : 'metallicRoughnessTexture'), 'float inputs:metallic', 'b', [1, 1, metal, 1])) inputs.push(`float inputs:metallic = ${short(unlit ? 0 : metal)}`);
		picture(slot('normalTexture'), 'normal3f inputs:normal', 'rgb');
		picture(slot('occlusionTexture'), 'float inputs:occlusion', 'r');
		if (m.alphaMode === 'mask' || m.alphaMode === 'blend') {
			if (!(m.alphaTexture ? picture(slot('alphaTexture'), 'float inputs:opacity', 'g', [1, alpha, 1, 1]) : picture('baseColorTexture', 'float inputs:opacity', 'a', [1, 1, 1, alpha]))) inputs.push(`float inputs:opacity = ${short(alpha)}`);
			if (m.alphaMode === 'mask') inputs.push(`float inputs:opacityThreshold = ${short(m.alphaCutoff ?? 0.5)}`);
		}
		for (const missing of ['bumpTexture', 'displacementTexture', 'lightMapTexture'] as const) if (m[missing]) warn(`USDZ files have no ${missing}`);
		if (m.vertexColors) warn('vertex colors are written, but AR Quick Look shows the material\'s own');
		shader('Surface', 'UsdPreviewSurface', 'token outputs:surface', inputs);
		lookText.push(`def Material "${id}"\n{\ntoken outputs:surface.connect = <${path}/Surface.outputs:surface>\n${shaders.join('\n')}\n}`);
		return id;
	};
	settle(root);
	const names = (used: Set<string>, name: string): string => {
		const plain = name.replace(/\W/g, '_').replace(/^(?=\d|$)/, '_');
		let own = plain;
		for (let i = 1; used.has(own); i++) own = `${plain}_${i}`;
		used.add(own);
		return own;
	};
	const bends = (n: SceneNode): boolean => shows(n) && ((n.attachment?.kind === 'mesh' && (!!n.attachment.skin || !!n.attachment.morphWeights?.length)) || n.children.some(bends)), rigged: Rigged[] = [];
	const rig = options.animation || bends(root) ? (await import('./write-usd-rig.ts')).rigger(root, options.animation, { tuple, tuples, names }, warn) : undefined;
	const visit = (node: SceneNode, used: Set<string>, at: ArrayLike<number>): string => {
		if (!shows(node)) return '';
		const a = node.attachment, name = names(used, node.name || 'node'), inside = new Set<string>();
		let body = '';
		if (a?.kind === 'mesh') {
			const { topology = 'triangles' } = a.geometry.value, m = a.material.value;
			if (topology !== 'triangles') warn(`${topology} are left out of USDZ files`);
			else {
				const head = `(\nprepend references = </Shapes/${shapeOf(a.geometry.value)}>\nprepend apiSchemas = ["MaterialBindingAPI"]\n)\n`, look = `rel material:binding = </Looks/${lookOf(m)}>\n${m.doubleSided ? 'uniform bool doubleSided = 1\n' : ''}`, copies = instancesOf(a);
				if (a.skin || a.morphWeights?.length) {
					if (copies) warn('of the instances of a mesh with a skin or blend shapes, one is written');
					rigged.push({ node, mesh: a, head, body: look });
				} else for (const own of copies ?? [undefined]) body += `def Mesh "${names(inside, 'Mesh')}" ${head}{\n${look}${own ? matrix(own) : ''}}\n`;
			}
		} else if (a && a.kind !== 'camera') warn('lights are left out of USDZ files: the room has its own');
		for (const child of node.children) body += visit(child, inside, child.parent === node ? child.localMatrix : child.worldMatrix);
		if (node === root && rig) body += rig.rigs(rigged, inside, `/Root/${name}`);
		return `def Xform "${name}"\n{\n${rig?.place(node) ?? matrix(at)}${body}}\n`;
	};
	const body = visit(root, new Set(), root.parent ? root.worldMatrix : root.localMatrix);
	const text = `#usda 1.0\n(\ncustomLayerData = {\nstring creator = "ather3d"\n}\ndefaultPrim = "Root"\n${rig?.head ?? ''}metersPerUnit = 1\nupAxis = "Y"\n)\ndef Xform "Root"\n{\n${body}}\ndef Scope "Looks"\n{\n${lookText.join('\n')}\n}\nclass "Shapes"\n{\n${shapeText.join('\n')}\n}\n`;
	const files = new Map<string, Uint8Array>([['model.usda', new TextEncoder().encode(text)]]);
	for (const picture of pictures.values()) if (picture) files.set(picture.file, await picture.data);
	return zip(files);
}
