// Undo and redo, by commands that say how to do a thing and how to take it back.
/** @internal */
export interface Command {
	readonly label: string;
	readonly redo: () => void;
	readonly undo: () => void;
	/** Commands in a row with the same key are one: a slider's many steps. */
	readonly key?: string | undefined;
}
/** @internal */
export interface History {
	readonly done: Command[];
	readonly undone: Command[];
	/** Does it (unless `did`: it is done already), and remembers it. */
	run(c: Command, did?: boolean): void;
	/** All that `act` runs as one step. */
	group(label: string, act: () => void): void;
	undo(): void;
	redo(): void;
	/** Ends a row of commands with one key. */
	rest(): void;
}
/** @internal */
export function createHistory(changed: () => void, most = 200): History {
	const done: Command[] = [], undone: Command[] = [];
	let open = false, bag: Command[] | null = null;
	const history: History = {
		done,
		undone,
		run(c, did = false) {
			if (!did) c.redo();
			if (bag) return void bag.push(c);
			const last = done.at(-1);
			if (open && c.key && last?.key === c.key) done[done.length - 1] = { ...c, undo: last.undo };
			else done.push(c);
			open = true;
			undone.length = 0;
			if (done.length > most) done.shift();
			changed();
		},
		group(label, act) {
			const all: Command[] = (bag = []);
			try {
				act();
			} finally {
				bag = null;
			}
			if (all.length) history.run({ label, redo: () => all.forEach((c) => c.redo()), undo: () => all.toReversed().forEach((c) => c.undo()) }, true);
		},
		undo() {
			const c = done.pop();
			if (!c) return;
			c.undo();
			undone.push(c);
			open = false;
			changed();
		},
		redo() {
			const c = undone.pop();
			if (!c) return;
			c.redo();
			done.push(c);
			open = false;
			changed();
		},
		rest() {
			open = false;
		},
	};
	return history;
}
