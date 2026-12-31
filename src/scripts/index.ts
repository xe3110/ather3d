// Scripts: what nodes do once a scene runs. Which node has which, with what values, is kept in its `extras`, so a saved
// .glb runs the same way in the finished app as in the editor (`playTool()` in ather3d/editor), which the app needn't load.
import type { SceneGraph, SceneNode } from '../core/index.ts';

export type ScriptValue = number | boolean | string;
export interface Script {
	/** Values to set in the editor, with their defaults: numbers, true or false, or text. */
	readonly values?: Readonly<Record<string, ScriptValue>>;
	/** Called once for each node that has it. What it returns is called every frame with the seconds since the last. */
	start(node: SceneNode, values: Readonly<Record<string, never>>, scene: SceneGraph): ((dt: number, seconds: number) => void) | void;
}
export type Scripts = Readonly<Record<string, Script>>;
/** One script of a node, in `node.extras.scripts`. */
export interface ScriptUse { readonly name: string; readonly values: Record<string, ScriptValue> }

/** The scripts of a node. @internal */
export const usesOf = (n: SceneNode): ScriptUse[] => (n.extras?.scripts as ScriptUse[] | undefined) ?? [];

/** Starts the scripts of all of the scene's nodes. Call what it returns once a frame. */
export function runScripts(scene: SceneGraph, scripts: Scripts): (dt: number) => void {
	const all: ((dt: number, seconds: number) => void)[] = [];
	const visit = (n: SceneNode): void => {
		for (const { name, values } of usesOf(n)) {
			const script = scripts[name], each = script?.start(n, { ...script.values, ...values } as never, scene);
			if (!script) console.warn(`ather3d: ${n.name} has a script “${name}”, which isn’t there`);
			if (each) all.push(each);
		}
		[...n.children].forEach(visit);
	};
	visit(scene.root);
	let seconds = 0;
	return (dt) => {
		seconds += dt;
		for (const each of all) each(dt, seconds);
	};
}
