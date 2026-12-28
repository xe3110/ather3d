// What a camera's sensor does to the picture, for the demos that stand in a photographed place: hair, grass and edges finer
// than a pixel come out smooth, at any distance. Loaded on demand (examples/stage.ts).
import { PostProcessor, taaPass } from '../src/postprocessing/index.ts';
import type { SceneGraph, SceneNode } from '../src/core/index.ts';
import type { Renderer } from '../src/renderer/index.ts';

/** Returns what draws a frame. The materials tone map themselves, as the photo is shown as it is; so no `hdr`. */
export function createFinish(renderer: Renderer, canvas: HTMLCanvasElement): { render(scene: SceneGraph, camera: SceneNode, aspect: number): void; dispose(): void } {
	const post = new PostProcessor(renderer, { width: canvas.width || 1, height: canvas.height || 1, hdr: false }).addPass(taaPass({ blend: 0.12 }));
	return {
		render(scene, camera, aspect) {
			post.resize(canvas.width || 1, canvas.height || 1);
			post.render(scene, camera, aspect);
		},
		dispose: () => post.dispose(),
	};
}
