// The planes Unicode keeps for right-to-left scripts, but the digits that run the other way in them.
const RTL = /^[\u0590-\u065F\u066A-\u06EF\u06FA-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFE\u{10800}-\u{10D2F}\u{10D40}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u, PAIRS = '()[]{}<>«»';

/** @internal A line's letters, each with the marks on it, and how deep each lies in words of the other way: right-to-left at odd levels. */
export const levelsOf = (line: string): [chars: string[], levels: number[]] => {
	const chars = line.match(/\P{M}\p{M}*|\p{M}+/gu) ?? [], way = chars.map((c): number | undefined => (RTL.test(c) ? 1 : /\p{N}/u.test(c) ? 2 : /\p{L}/u.test(c) ? 0 : undefined));
	const base = +(way.find((k) => k === 0 || k === 1) === 1);
	// Points and spaces between two of a kind go with them, a number's own inside it; others go with the line.
	const levels = way.map((k, i) => {
		if (k === 1) return 1;
		const before = way.slice(0, i).findLast((v) => v !== undefined), after = way.slice(i + 1).find((v) => v !== undefined);
		const strong = way.slice(0, i).findLast((v) => v === 0 || v === 1) ?? base;
		if (k === 0) return base * 2;
		if (k === 2) return strong ? 2 : base * 2;
		if (before === 2 && after === 2 && /[.,:/]/.test(chars[i]!) && way[i - 1] === 2 && way[i + 1] === 2) return strong ? 2 : base * 2;
		const [l, r] = [before, after].map((v) => (v === undefined ? base : v === 2 ? strong : v));
		return l === r ? (l ? 1 : base * 2) : base;
	});
	return [chars, levels];
};
/** @internal What a character looks like at a level: brackets turn round. */
export const mirrored = (char: string, level: number): string => (level === 1 && PAIRS.includes(char) ? PAIRS[PAIRS.indexOf(char) ^ 1]! : char);
/** @internal The order things of these levels stand in from left to right. */
export const leftToRight = (levels: readonly number[]): number[] => {
	const order = levels.map((_, i) => i);
	for (let level = 2; level > 0; level--) for (let i = 0; i < order.length; i++) {
		let j = i;
		while (j < order.length && levels[order[j]!]! >= level) j++;
		if (j > i) order.splice(i, j - i, ...order.slice(i, j).reverse()), (i = j);
	}
	return order;
};

/**
 * A line's characters from left to right, as they are read on a page: right-to-left words turned round, with the numbers
 * and the left-to-right words among them kept. For `createTextGeometry()`, which sets characters in the order they come.
 * `shaperOf()` does this itself.
 */
export const visualOrder = (text: string): string => text.split('\n').map((line) => {
	const [chars, levels] = levelsOf(line);
	return leftToRight(levels).map((i) => mirrored(chars[i]!, levels[i]!)).join('');
}).join('\n');
