// Pictures on materials, picked from files.
import type { MaterialData, MeshAttachment, ResourceHandle, TextureData } from '../core/index.ts';
import { uploadTexture } from '../renderer/index.ts';
import type { EditorTool } from './editor.ts';

const MAPS = [['Color map', 'baseColorTexture', true], ['Normal map', 'normalTexture', false], ['Metal/rough map', 'metallicRoughnessTexture', false], ['Glow map', 'emissiveTexture', true]] as const;

/** Adds pictures to the materials in the editor: pick a file, or none. */
export const textureTool = (): EditorTool => ({ scene, renderer, history, inspect, tell, own, h }) => {
	/** What each texture was made from, to show it. */
	const pictures = new WeakMap<object, string>();
	return {
		rows(n) {
			const a = n.attachment;
			if (a?.kind !== 'mesh') return [];
			const material = (): MaterialData => (n.attachment as MeshAttachment).material.value;
			return [h('h3', {}, 'Pictures'), ...MAPS.filter(([, key]) => key !== 'normalTexture' || material().shading !== 'unlit').map(([label, key, color]) => {
				const now = material()[key], m = material(), put = (t: ResourceHandle<TextureData> | undefined): void => {
					const was = m[key], set = (v: typeof t) => (): void => {
						if (v) Object.assign(m, { [key]: v });
						else delete (m as { -readonly [K in keyof MaterialData]?: MaterialData[K] })[key];
						inspect();
					};
					history.run({ label: label.toLowerCase(), redo: set(t), undo: set(was) });
				};
				const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
					const f = file.files?.[0];
					if (f) try {
						const bitmap = await createImageBitmap(f, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), scale = Math.min(1, 4096 / Math.max(bitmap.width, bitmap.height)), width = Math.max(1, Math.round(bitmap.width * scale)), height = Math.max(1, Math.round(bitmap.height * scale)), canvas = h('canvas', { width, height }), ctx = canvas.getContext('2d')!;
						ctx.drawImage(bitmap, 0, 0, width, height);
						const t = uploadTexture(scene, renderer, f.name, { width, height, format: color ? 'rgba8unorm-srgb' : 'rgba8unorm', data: new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer), wrapS: 'repeat', wrapT: 'repeat', generateMipmaps: true });
						const small = h('canvas', { width: 52, height: 52 });
						small.getContext('2d')!.drawImage(bitmap, 0, 0, 52, 52);
						pictures.set(t, `url(${small.toDataURL()})`);
						own(t), put(t);
					} catch {
						tell(`${f.name} is no picture this browser reads`);
					}
				} }), pick = h('button', { type: 'button', className: 'pic', title: now ? 'Change' : 'Pick a picture', 'aria-label': `${now ? 'Change' : 'Pick'} the ${label.toLowerCase()}`, textContent: now ? (pictures.has(now) ? '' : '▦') : '＋', onclick: () => file.click() });
				if (now) pick.style.backgroundImage = pictures.get(now) ?? '';
				return h('label', { onclick: (e: Event) => e.target !== file && e.preventDefault() }, label, h('div', {}, pick, file, ...(now ? [h('button', { type: 'button', textContent: 'None', 'aria-label': `Remove the ${label.toLowerCase()}`, onclick: () => put(undefined) })] : [])));
			})];
		},
	};
};
