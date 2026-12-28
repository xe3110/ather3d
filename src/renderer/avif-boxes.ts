// Reading the boxes AVIF files are made of, for ./avif.ts and ./avif-track.ts.

/** A box: its type, and where its content starts and ends. */
export type Box = [type: string, start: number, end: number];

export const fail = (why = 'the AVIF image is damaged'): never => {
	throw new Error(`ather3d: ${why}`);
};

export const find = (list: Box[], type: string): Box | undefined => list.find((x) => x[0] === type);

export type BoxReader = ReturnType<typeof boxReader>;
export function boxReader(b: Uint8Array) {
	/** The big-endian number of `n` bytes at `p`. */
	const u = (p: number, n: number): number => {
		let v = 0;
		for (let i = 0; i < n; i++) v = v * 256 + (b[p + i] ?? 0);
		return v;
	};
	const text = (p: number, n = 4): string => String.fromCharCode(...b.subarray(p, p + n));
	const boxes = (p: number, end: number): Box[] => {
		const list: Box[] = [];
		while (p + 8 <= end) {
			const size = u(p, 4), long = size === 1 ? 8 : 0, to = size ? p + (long ? u(p + 8, 8) : size) : end;
			if (to < p + 8 + long || to > end) break;
			list.push([text(p + 4), p + 8 + long, to]);
			p = to;
		}
		return list;
	};
	return { u, text, boxes };
}
