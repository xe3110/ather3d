// True/false and text properties as animation targets: values that can't be in between, so the mixer doesn't
// average them (the action with the most weight sets them, as Three.js blends its bool and string tracks).
import type { PropertyBindingTarget, PropertyKeyframeTrack } from './index.ts';

/** Keys of `T` whose value is a boolean (optional ones included). */
export type BooleanKeys<T> = { [K in keyof T]-?: NonNullable<T[K]> extends boolean ? K : never }[keyof T] & string;
/** Keys of `T` whose value is a string (optional ones included). */
export type StringKeys<T> = { [K in keyof T]-?: NonNullable<T[K]> extends string ? K : never }[keyof T] & string;

/**
 * A target for any true/false property `owner[key]` (`node.visible`, a mesh's `castShadow`, your own flags). Its
 * tracks hold 1 for true and 0 for false, a key a value, and play as steps; see `PropertyBindingTarget.discrete`.
 */
export function booleanProperty<T extends object, K extends BooleanKeys<T>>(owner: T, property: K): PropertyBindingTarget {
	const rec = owner as Record<string, boolean>;
	return {
		owner,
		property,
		stride: 1,
		discrete: true,
		read: (out) => void (out[0] = rec[property] ? 1 : 0),
		write: (v) => void (rec[property] = v[0]! >= 0.5),
	};
}

/** A target for a text property. Its tracks hold indices into `strings`; `textTrack()` writes them for you. */
export interface TextBindingTarget extends PropertyBindingTarget {
	/** Every text this property has been given so far, by index. */
	readonly strings: readonly string[];
	/** The index of `text`, added to `strings` if it is new. */
	index(text: string): number;
}

// One table per owner and property, so that every target and track for the same property agree on the indices.
const tables = new WeakMap<object, Map<string, { strings: string[]; ids: Map<string, number> }>>();

/**
 * A target for any text property `owner[key]` (a node's `name`, a label, a state). Its tracks hold indices into a
 * table of the texts (`textTrack()` makes one from texts), and play as steps; see `PropertyBindingTarget.discrete`.
 */
export function textProperty<T extends object, K extends StringKeys<T>>(owner: T, property: K): TextBindingTarget {
	const rec = owner as Record<string, string | undefined>;
	let byProp = tables.get(owner);
	if (!byProp) tables.set(owner, (byProp = new Map()));
	let table = byProp.get(property);
	if (!table) byProp.set(property, (table = { strings: [], ids: new Map() }));
	const { strings, ids } = table;
	const index = (text: string): number => {
		let i = ids.get(text);
		if (i === undefined) {
			i = strings.push(text) - 1;
			ids.set(text, i);
		}
		return i;
	};
	return {
		owner,
		property,
		stride: 1,
		discrete: true,
		strings,
		index,
		read: (out) => void (out[0] = index(rec[property] ?? '')),
		write: (v) => {
			const text = strings[Math.round(v[0]!)];
			if (text !== undefined) rec[property] = text;
		},
	};
}

/** A track that sets `target`'s text to `texts[i]` at `times[i]`, each until the next. */
export function textTrack(target: TextBindingTarget, times: ArrayLike<number>, texts: readonly string[]): PropertyKeyframeTrack {
	return { target, path: 'property', times: Float32Array.from(times), values: Float32Array.from(texts, (t) => target.index(t)), interpolation: 'STEP' };
}
