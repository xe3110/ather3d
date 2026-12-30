// BVH: motion capture, as a skeleton of nodes and the clip that moves it.
import type { AnimationClip } from '../animation/index.ts';
import { SceneNode } from '../core/index.ts';
import { createMat4, multiplyMat4, type Mat4, type Vec3 } from '../math/index.ts';
import type { Model } from './load.ts';
import { bake, clipOf, turnAxis } from './pose.ts';

/** Reads a BVH file: its bones, named as in the file, and its motion. Bones draw nothing by themselves: play the clip on a character's of the same names, or look at them through `createSkeletonHelper()`. */
export function parseBVH(file: Uint8Array | string): { root: SceneNode; animations: AnimationClip[] } {
	const words = (typeof file === 'string' ? file : new TextDecoder().decode(file)).trim().split(/\s+/), root = new SceneNode(), open = [root];
	const bones: { node: SceneNode; offset: Vec3; channels: string[]; first: number }[] = [];
	let i = 0, width = 0, node = root;
	if (!/^HIERARCHY$/i.test(words[0]!)) throw new Error('ather3d: not a BVH file');
	for (; i < words.length && !/^MOTION$/i.test(words[i]!); i++) {
		const word = words[i]!.toUpperCase(), bone = bones.at(-1)!;
		if (word === 'ROOT' || word === 'JOINT' || word === 'END') {
			const name = words[++i]!;
			node = new SceneNode({ name: word === 'END' ? `${open.at(-1)!.name} end` : name });
			open.at(-1)!.add(node);
			bones.push({ node, offset: [0, 0, 0], channels: [], first: width });
		} else if (word === '{') open.push(node);
		else if (word === '}') open.pop();
		else if (word === 'OFFSET') node.setPosition(...(bone.offset = [+words[++i]!, +words[++i]!, +words[++i]!]));
		else if (word === 'CHANNELS') for (let n = +words[++i]!; n-- > 0; width++) bone.channels.push(words[++i]!.toLowerCase());
	}
	const count = +words[i + 2]!, step = +words[i + 5]!, data = words.slice(i + 6), times = Float32Array.from({ length: count || 0 }, (_, f) => f * step);
	const tracks = bones.flatMap(({ node: target, offset, channels, first }) => channels.length ? bake(target, times.map((_, f) => f), (f) => {
		let m: Mat4 = createMat4();
		const p = [...offset];
		channels.forEach((channel, k) => {
			const x = +data[f * width + first + k]!, axis = channel.charCodeAt(0) - 120;
			if (channel.endsWith('position')) p[axis] = x;
			else m = multiplyMat4(createMat4(), m, turnAxis(axis, x));
		});
		m.set(p, 12);
		return m;
	}).map((track) => ({ ...track, times: track.times.map((f) => f * step) })) : []);
	return { root, animations: clipOf('motion', tracks) };
}

/** BVH motion, for `loadModel()`. */
export const bvh = (file: Uint8Array): Model => ({ ...parseBVH(file), meshes: [] });
