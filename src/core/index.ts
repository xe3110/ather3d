import {
	composeTRS,
	createMat4,
	multiplyMat4,
	type AABB,
	type Mat4,
	type Quat,
	type Vec3,
} from '../math/index.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

const ASYNC_DISPOSE_SYMBOL: typeof Symbol.asyncDispose =
	typeof Symbol.asyncDispose === 'symbol'
		? Symbol.asyncDispose
		: (Symbol.for('Symbol.asyncDispose') as typeof Symbol.asyncDispose);

export interface ResourceBudgetEvent {
	readonly allocatedBytes: number;
	readonly budgetBytes: number;
	readonly label: string;
}

export interface ResourceRegistryOptions {
	readonly budgetBytes?: number;
	readonly onBudgetExceeded?: (event: ResourceBudgetEvent) => void;
	readonly onLeakWarning?: (label: string, byteLength: number) => void;
}

/**
 * Deterministic, reference-counted GPU/CPU resource handle implementing TC39
 * Explicit Resource Management (`using` / `Symbol.dispose`).
 */
export interface ResourceHandle<T> extends Disposable, AsyncDisposable {
	readonly id: number;
	readonly label: string;
	readonly byteLength: number;
	readonly refCount: number;
	readonly isDisposed: boolean;
	readonly value: T;
	retain(): ResourceHandle<T>;
	release(): void;
}

interface HandleRecord {
	readonly label: string;
	readonly byteLength: number;
	disposed: boolean;
}

export class ResourceRegistry {
	private _nextId = 1;
	private _allocatedBytes = 0;
	private readonly _budgetBytes: number;
	private readonly _liveHandles = new Set<number>();
	private readonly _onBudgetExceeded: ((event: ResourceBudgetEvent) => void) | undefined;
	private readonly _onLeakWarning: ((label: string, byteLength: number) => void) | undefined;
	private readonly _finalizer: FinalizationRegistry<HandleRecord> | null;

	constructor(options: ResourceRegistryOptions = {}) {
		this._budgetBytes = options.budgetBytes ?? Number.POSITIVE_INFINITY;
		this._onBudgetExceeded = options.onBudgetExceeded;
		this._onLeakWarning = options.onLeakWarning;
		this._finalizer =
			typeof FinalizationRegistry === 'function' && options.onLeakWarning
				? new FinalizationRegistry<HandleRecord>((record) => {
						if (!record.disposed && this._onLeakWarning) {
							this._onLeakWarning(record.label, record.byteLength);
						}
					})
				: null;
	}

	get allocatedBytes(): number {
		return this._allocatedBytes;
	}

	get liveCount(): number {
		return this._liveHandles.size;
	}

	create<T>(label: string, value: T, byteLength: number, destroy: (val: T) => void): ResourceHandle<T> {
		const id = this._nextId++;
		const record: HandleRecord = { label, byteLength, disposed: false };
		let refCount = 1;
		let disposed = false;

		this._allocatedBytes += byteLength;
		this._liveHandles.add(id);
		if (this._allocatedBytes > this._budgetBytes && this._onBudgetExceeded) {
			this._onBudgetExceeded({
				allocatedBytes: this._allocatedBytes,
				budgetBytes: this._budgetBytes,
				label,
			});
		}

		const release = (): void => {
			if (disposed) return;
			refCount -= 1;
			if (refCount <= 0) {
				disposed = true;
				record.disposed = true;
				this._allocatedBytes = Math.max(0, this._allocatedBytes - byteLength);
				this._liveHandles.delete(id);
				this._finalizer?.unregister(record);
				destroy(value);
			}
		};

		const handle: ResourceHandle<T> = {
			id,
			label,
			byteLength,
			get refCount(): number {
				return refCount;
			},
			get isDisposed(): boolean {
				return disposed;
			},
			get value(): T {
				if (disposed) {
					throw new Error(`ather3d: attempted to access disposed ResourceHandle "${label}" (id=${id})`);
				}
				return value;
			},
			retain(): ResourceHandle<T> {
				if (disposed) {
					throw new Error(`ather3d: attempted to retain disposed ResourceHandle "${label}" (id=${id})`);
				}
				refCount += 1;
				return handle;
			},
			release,
			[DISPOSE_SYMBOL](): void {
				release();
			},
			async [ASYNC_DISPOSE_SYMBOL](): Promise<void> {
				release();
			},
		};

		this._finalizer?.register(handle, record, record);
		return handle;
	}
}

export type TextureFilter = 'nearest' | 'linear';
export type TextureWrap = 'repeat' | 'clamp-to-edge' | 'mirrored-repeat';

export interface TextureData {
	readonly width: number;
	readonly height: number;
	readonly format: 'rgba8unorm' | 'rgba8unorm-srgb' | 'rgba16float';
	readonly data: Uint8Array | Uint16Array | Float32Array;
	readonly magFilter?: TextureFilter;
	readonly minFilter?: TextureFilter;
	readonly wrapS?: TextureWrap;
	readonly wrapT?: TextureWrap;
	readonly generateMipmaps?: boolean;
}

export interface GeometryData {
	readonly positions: Float32Array;
	readonly normals: Float32Array;
	readonly uvs?: Float32Array;
	readonly indices: Uint16Array | Uint32Array;
	readonly bounds: AABB;
}

export interface MaterialData {
	readonly baseColor: [number, number, number, number];
	readonly metallic: number;
	readonly roughness: number;
	readonly castsShadow: boolean;
	readonly baseColorTexture?: ResourceHandle<TextureData>;
	readonly metallicRoughnessTexture?: ResourceHandle<TextureData>;
	readonly normalTexture?: ResourceHandle<TextureData>;
	readonly emissiveFactor?: [number, number, number];
	readonly doubleSided?: boolean;
	readonly alphaMode?: 'opaque' | 'mask' | 'blend';
	readonly alphaCutoff?: number;
	readonly receiveShadows?: boolean;
}

export interface MeshAttachment {
	readonly kind: 'mesh';
	readonly geometry: ResourceHandle<GeometryData>;
	readonly material: ResourceHandle<MaterialData>;
	readonly castShadow: boolean;
	readonly receiveShadow: boolean;
	/**
	 * Optional GPU instancing: column-major node-local `mat4` per instance (16 floats each).
	 * One draw call renders every instance (`drawIndexed(indexCount, instanceCount)`).
	 */
	readonly instances?: Float32Array;
}

export interface DirectionalLightAttachment {
	readonly kind: 'directional-light';
	readonly color: Vec3;
	readonly intensity: number;
	readonly castShadow: boolean;
}

export interface CameraAttachment {
	readonly kind: 'camera';
	readonly fovRad: number;
	readonly near: number;
	readonly far: number;
	readonly reverseZ: boolean;
}

export type NodeAttachment = MeshAttachment | DirectionalLightAttachment | CameraAttachment;

export interface SceneNodeOptions {
	readonly name?: string;
	readonly layerMask?: bigint;
	readonly visible?: boolean;
	readonly position?: Vec3;
	readonly quaternion?: Quat;
	readonly scale?: Vec3;
	readonly attachment?: NodeAttachment;
}

/**
 * Dirty-epoch hierarchical scene node with 64-bit `bigint` layer masks and
 * automatic ref-count release on `Symbol.dispose`.
 */
export class SceneNode implements Disposable {
	readonly name: string;
	readonly children: SceneNode[] = [];
	readonly localMatrix: Mat4 = createMat4();
	readonly worldMatrix: Mat4 = createMat4();

	parent: SceneNode | null = null;
	layerMask: bigint;
	visible: boolean;
	attachment: NodeAttachment | null = null;

	private _position: Vec3;
	private _quaternion: Quat;
	private _scale: Vec3;
	private _localDirty = true;
	private _worldDirty = true;
	private _dirtySubtree = true;
	private _worldEpoch = 0;
	private _disposed = false;

	constructor(options: SceneNodeOptions = {}) {
		this.name = options.name ?? '';
		this.layerMask = options.layerMask ?? 1n;
		this.visible = options.visible ?? true;
		this._position = options.position ? [...options.position] : [0, 0, 0];
		this._quaternion = options.quaternion ? [...options.quaternion] : [0, 0, 0, 1];
		this._scale = options.scale ? [...options.scale] : [1, 1, 1];
		if (options.attachment) {
			this.attach(options.attachment);
		}
		this._bubbleDirty();
	}

	get position(): readonly [number, number, number] {
		return this._position;
	}

	get quaternion(): readonly [number, number, number, number] {
		return this._quaternion;
	}

	get scale(): readonly [number, number, number] {
		return this._scale;
	}

	get worldEpoch(): number {
		return this._worldEpoch;
	}

	get isDirtySubtree(): boolean {
		return this._dirtySubtree;
	}

	setPosition(x: number, y: number, z: number): this {
		this._position[0] = x;
		this._position[1] = y;
		this._position[2] = z;
		this._markDirty();
		return this;
	}

	setQuaternion(x: number, y: number, z: number, w: number): this {
		this._quaternion[0] = x;
		this._quaternion[1] = y;
		this._quaternion[2] = z;
		this._quaternion[3] = w;
		this._markDirty();
		return this;
	}

	setScale(x: number, y: number, z: number): this {
		this._scale[0] = x;
		this._scale[1] = y;
		this._scale[2] = z;
		this._markDirty();
		return this;
	}

	attach(attachment: NodeAttachment): this {
		this._releaseAttachment();
		if (attachment.kind === 'mesh') {
			attachment.geometry.retain();
			attachment.material.retain();
		}
		this.attachment = attachment;
		return this;
	}

	add(child: SceneNode): this {
		if (child === this) {
			throw new Error('ather3d: cannot add SceneNode as a child of itself');
		}
		if (child.parent !== null) {
			child.parent.remove(child);
		}
		child.parent = this;
		this.children.push(child);
		child._worldDirty = true;
		child._dirtySubtree = true;
		this._bubbleDirty();
		return this;
	}

	remove(child: SceneNode): boolean {
		const idx = this.children.indexOf(child);
		if (idx === -1) return false;
		this.children.splice(idx, 1);
		child.parent = null;
		return true;
	}

	private _markDirty(): void {
		this._localDirty = true;
		this._worldDirty = true;
		this._bubbleDirty();
	}

	private _bubbleDirty(): void {
		let cur: SceneNode | null = this;
		while (cur !== null && !cur._dirtySubtree) {
			cur._dirtySubtree = true;
			cur = cur.parent;
		}
		if (cur === this) {
			this._dirtySubtree = true;
		}
	}

	/**
	 * Visits **only** dirty chains in O(dirty nodes), skipping clean subtrees in O(1).
	 * Returns the exact number of nodes visited (useful for diagnostics & tests).
	 */
	updateWorldMatrices(forceParentDirty = false): number {
		if (!this._dirtySubtree && !forceParentDirty) {
			return 0;
		}

		let visited = 1;
		if (this._localDirty) {
			composeTRS(this.localMatrix, this._position, this._quaternion, this._scale);
			this._localDirty = false;
			this._worldDirty = true;
		}

		const propagated = this._worldDirty || forceParentDirty;
		if (propagated) {
			if (this.parent === null) {
				this.worldMatrix.set(this.localMatrix);
			} else {
				multiplyMat4(this.worldMatrix, this.parent.worldMatrix, this.localMatrix);
			}
			this._worldDirty = false;
			this._worldEpoch += 1;
		}

		this._dirtySubtree = false;
		const children = this.children;
		for (let i = 0; i < children.length; i++) {
			visited += children[i]!.updateWorldMatrices(propagated);
		}
		return visited;
	}

	private _releaseAttachment(): void {
		if (this.attachment?.kind === 'mesh') {
			this.attachment.geometry.release();
			this.attachment.material.release();
		}
		this.attachment = null;
	}

	dispose(): void {
		if (this._disposed) return;
		this._disposed = true;
		for (let i = this.children.length - 1; i >= 0; i--) {
			this.children[i]!.dispose();
		}
		this.children.length = 0;
		this.parent?.remove(this);
		this._releaseAttachment();
	}

	[DISPOSE_SYMBOL](): void {
		this.dispose();
	}
}

export class SceneGraph implements Disposable {
	readonly root = new SceneNode({ name: 'root' });
	readonly registry: ResourceRegistry;

	constructor(registry: ResourceRegistry = new ResourceRegistry()) {
		this.registry = registry;
	}

	add(node: SceneNode): this {
		this.root.add(node);
		return this;
	}

	update(): number {
		return this.root.updateWorldMatrices(false);
	}

	dispose(): void {
		this.root.dispose();
	}

	[DISPOSE_SYMBOL](): void {
		this.dispose();
	}
}
