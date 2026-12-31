// Joining and cutting solids in the editor.
import type { MeshAttachment, SceneNode } from '../core/index.ts';
import { uploadGeometry } from '../renderer/index.ts';
import { commonSolid, cutSolid, joinSolids } from '../solids/index.ts';
import type { EditorTool } from './editor.ts';

/** Adds "Join", "Cut" and "Common" to the editor, for two meshes or more (Shift-click picks the next). */
export const solidTool = (): EditorTool => ({ scene, renderer, history, picked, editor, tell, own, h }) => {
	const solids = (): SceneNode[] => picked().filter((n) => n.attachment?.kind === 'mesh' && !n.attachment.instances);
	const buttons = ([['Join', joinSolids, 'Make one of the selected meshes'], ['Cut', cutSolid, 'Cut the others out of the first one selected'], ['Common', commonSolid, 'Keep what the selected meshes share']] as const).map(([name, act, title]) => h('button', { type: 'button', textContent: name, title, disabled: true, onclick: () => {
		const [first, ...others] = solids() as [SceneNode, ...SceneNode[]];
		try {
			const made = act(first, ...others);
			if (!made.indices.length) return tell('Nothing would be left');
			const was = first.attachment as MeshAttachment, geometry = uploadGeometry(scene, renderer, name, made);
			// The old shape may be all that keeps itself alive.
			was.geometry.retain();
			own(geometry), own(was.geometry);
			history.group(name.toLowerCase(), () => {
				history.run({ label: name, redo: () => void first.attach({ ...was, geometry }), undo: () => void first.attach(was) });
				others.forEach((n) => editor.remove(n));
			});
			editor.selected = null;
			editor.selected = first;
		} catch (e) {
			tell((e as Error).message);
		}
	} }));
	return { buttons, select: () => buttons.forEach((b) => (b.disabled = solids().length < 2)) };
};
