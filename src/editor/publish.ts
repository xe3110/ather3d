// Puts the scene online, on a server that runs `serveRooms()` (ather3d/host).
import type { EditorTool } from './editor.ts';

/** Adds "Publish": the scene goes to `server` as `/scenes/<name>.glb`. `page`: where people see it, given its address (default: the file itself). */
export const publishTool = (server: string, { key = '', page }: { readonly key?: string; readonly page?: (scene: string) => string } = {}): EditorTool => ({ editor, tell, h }) => {
	const name = h('input', { type: 'text', value: 'scene', size: 10, 'aria-label': 'Name to publish it under' }), link = h('a', { target: '_blank', rel: 'noopener', hidden: true, textContent: 'See it' });
	const go = h('button', { type: 'button', textContent: 'Publish', title: 'Put the scene online', onclick: async () => {
		go.disabled = true;
		try {
			const url = new URL(`/scenes/${encodeURIComponent(name.value.trim())}.glb`, server), r = await fetch(url, { method: 'PUT', headers: { authorization: `Bearer ${key}` }, body: (await editor.toGLB()) as Uint8Array<ArrayBuffer> });
			if (!r.ok) throw new Error((await r.text()) || r.statusText);
			(link.href = page?.(url.href) ?? url.href), (link.hidden = false);
			tell(`Published as ${name.value.trim()}`);
		} catch (e) {
			tell(`Not published: ${(e as Error).message}`);
		}
		go.disabled = false;
	} });
	return { buttons: [name, go, link] };
};
