// What each importThreeScene call made from what, so importThreeAnimations can bind Three.js tracks to it.
import type { MaterialData, ResourceHandle, SceneNode } from '../core/index.ts';
import type { ThreeMaterialLike, ThreeObject3DLike, ThreeTextureLike, ThreeTextureState } from './index.ts';

export interface ImportRecord {
	readonly threeRoot: ThreeObject3DLike;
	readonly nodes: Map<ThreeObject3DLike, SceneNode>;
	readonly materials: Map<ThreeMaterialLike, ResourceHandle<MaterialData>>;
	/** Each imported texture and the material slots that use it. */
	readonly textures: ReadonlyMap<ThreeTextureLike, readonly unknown[]>;
	/** Redoes the UV transform of every slot that uses `tex`, from `state`. */
	retexture(tex: ThreeTextureLike, state: ThreeTextureState): void;
}

/** Imported root node → its import. */
export const imports = new WeakMap<SceneNode, ImportRecord>();
