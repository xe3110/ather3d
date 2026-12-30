export type Triple = readonly [number, number, number];

/**
 * Cuts a polygon, given by its corners' positions, into triangles: ears off one by one, so that hollow ones come out right.
 * Corners at the same place don't stand in each other's way, so an outline may run along itself to reach a hole.
 */
export function triangulate(p: readonly Triple[]): number[] {
	const out: number[] = [], left = p.map((_, i) => i);
	if (p.length > 3) {
		// The polygon's normal (Newell's method) says which corners point outward.
		const n = [0, 0, 0];
		p.forEach((a, i) => {
			const b = p[(i + 1) % p.length]!;
			for (let k = 0; k < 3; k++) n[k]! += (a[(k + 1) % 3]! - b[(k + 1) % 3]!) * (a[(k + 2) % 3]! + b[(k + 2) % 3]!);
		});
		const turn = (a: Triple, b: Triple, c: Triple): number => {
			const [x, y, z] = a, bx = b[0] - x, by = b[1] - y, bz = b[2] - z, cx = c[0] - x, cy = c[1] - y, cz = c[2] - z;
			return n[0]! * (by * cz - bz * cy) + n[1]! * (bz * cx - bx * cz) + n[2]! * (bx * cy - by * cx);
		};
		for (let i = 0, tries = 0; left.length > 3 && tries < left.length; ) {
			const at = (k: number): number => left[(i + k) % left.length]!;
			const [a, b, c] = [p[at(0)]!, p[at(1)]!, p[at(2)]!];
			const corner = (q: Triple): boolean => [a, b, c].some((o) => o[0] === q[0] && o[1] === q[1] && o[2] === q[2]);
			const ear = turn(a, b, c) > 0 && left.every((_, k) => k < 3 || corner(p[at(k)]!) || !(turn(a, b, p[at(k)]!) >= 0 && turn(b, c, p[at(k)]!) >= 0 && turn(c, a, p[at(k)]!) >= 0));
			if (ear) out.push(at(0), at(1), at(2)), left.splice((i + 1) % left.length, 1), (tries = 0);
			else i++, tries++;
			i %= left.length;
		}
	}
	// The last triangle, or a fan of whatever has no ears (a polygon that crosses itself).
	for (let k = 2; k < left.length; k++) out.push(left[0]!, left[k - 1]!, left[k]!);
	return out;
}
