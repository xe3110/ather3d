// MDD: where each point of a mesh is at each moment, as LightWave, Maya and Blender bake simulations.
import type { AnimationClip } from '../animation/index.ts';
import type { GeometryData, SceneNode } from '../core/index.ts';

/** Gives `geometry` the moves of an MDD file made from it, as blend shapes. Its vertices find theirs by where the file has them first, so it doesn't matter that a renderer splits some. `clipFor()` is the animation, for the node that has the mesh (with `morphWeights` as long as `morphTargets`). */
export function applyMDD(geometry: GeometryData, file: ArrayBuffer | Uint8Array): { geometry: GeometryData; clipFor(target: SceneNode): AnimationClip } {
	const bytes = file instanceof Uint8Array ? file : new Uint8Array(file), v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), frames = v.getInt32(0), points = v.getInt32(4), start = 8 + frames * 4, { positions } = geometry, count = positions.length / 3;
	if (frames < 1 || points < 1 || bytes.length < start + frames * points * 12) throw new Error('ather3d: not an MDD file, or one cut short');
	const at = (frame: number, point: number, k: number): number => v.getFloat32(start + (frame * points + point) * 12 + k * 4);
	const same = count === points, own = Array.from({ length: count }, (_, i) => {
		if (same) return i;
		let best = 0, least = Infinity;
		for (let p = 0; p < points && least > 0; p++) { const d = (at(0, p, 0) - positions[i * 3]!) ** 2 + (at(0, p, 1) - positions[i * 3 + 1]!) ** 2 + (at(0, p, 2) - positions[i * 3 + 2]!) ** 2; if (d < least) (least = d), (best = p); }
		return best;
	});
	const morphTargets = Array.from({ length: frames }, (_, f) => ({ name: `frame ${f}`, positions: Float32Array.from(positions, (x, i) => at(f, own[Math.floor(i / 3)]!, i % 3) - x) })), times = Float32Array.from({ length: frames }, (_, f) => v.getFloat32(8 + f * 4));
	return { geometry: { ...geometry, morphTargets }, clipFor: (target) => ({ name: 'mdd', duration: times.at(-1)!, tracks: [{ target, path: 'weights', interpolation: 'LINEAR', times, values: Float32Array.from({ length: frames * frames }, (_, i) => +(Math.floor(i / frames) === i % frames)) }] }) };
}
