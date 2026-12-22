import {
	Frustum,
	computeAABBFromPositions,
	createMat4,
	invertMat4,
	lookAtMat4,
	multiplyMat4,
	orthoZeroToOne,
	perspectiveZeroToOne,
	instancedBoundsAABB,
	transformAABB,
	type AABB,
} from '../math/index.ts';
import type {
	DirectionalLightAttachment,
	GeometryData,
	MaterialData,
	MeshAttachment,
	ResourceHandle,
	SceneGraph,
	SceneNode,
} from '../core/index.ts';
import type { GPUPipelineRef, GPUTextureRef, GraphicsBackend } from '../hal/index.ts';
import { compileToGLSL300, compileToWGSL, createStandardPBRMaterial } from '../shading/index.ts';

const DISPOSE_SYMBOL: typeof Symbol.dispose =
	typeof Symbol.dispose === 'symbol' ? Symbol.dispose : (Symbol.for('Symbol.dispose') as typeof Symbol.dispose);

export interface FrameStats {
	readonly visitedNodes: number;
	readonly culledNodes: number;
	readonly shadowDrawCalls: number;
	readonly drawCalls: number;
	readonly triangles: number;
	readonly gpuBytes: number;
}

export interface RendererOptions {
	readonly backend: GraphicsBackend;
	readonly shadowMapSize?: number;
}

export class Renderer implements Disposable {
	readonly backend: GraphicsBackend;
	private _shadowMap: GPUTextureRef | null = null;
	private _shadowPipeline: GPUPipelineRef | null = null;
	private _mainPipeline: GPUPipelineRef | null = null;
	private _disposed = false;
	private readonly _shadowMapSize: number;

	private readonly _proj = createMat4();
	private readonly _view = createMat4();
	private readonly _viewProj = createMat4();
	private readonly _lightProj = createMat4();
	private readonly _lightView = createMat4();
	private readonly _lightVP = createMat4();
	private readonly _frustum = new Frustum();
	private readonly _worldAABB: AABB = { min: [0, 0, 0], max: [0, 0, 0] };

	constructor(options: RendererOptions) {
		this.backend = options.backend;
		this._shadowMapSize = options.shadowMapSize ?? 1024;
	}

	async init(): Promise<void> {
		await this.backend.init();
		const mat = createStandardPBRMaterial({ label: 'StandardPBR', receiveShadows: true });
		const glsl = compileToGLSL300(mat);
		const shaderId = this.backend.createShader({
			label: 'StandardPBR',
			wgsl: compileToWGSL(mat),
			glslVertex: glsl.vertex,
			glslFragment: glsl.fragment,
		});
		this._shadowMap = this.backend.createTexture({
			label: 'DirectionalShadowMap',
			width: this._shadowMapSize,
			height: this._shadowMapSize,
			format: 'depth32float',
			usage: 'shadow-map',
		});
		this._shadowPipeline = this.backend.createPipeline({
			label: 'ShadowDepthPipeline',
			shaderId,
			cullMode: 'front',
			depthWrite: true,
			shadowPass: true,
		});
		this._mainPipeline = this.backend.createPipeline({
			label: 'StandardPBRPipeline',
			shaderId,
			cullMode: 'back',
			depthWrite: true,
			shadowPass: false,
		});
	}

	render(scene: SceneGraph, cameraNode: SceneNode, aspect: number): FrameStats {
		const visitedNodes = scene.update();
		const cam = cameraNode.attachment;
		if (cam?.kind !== 'camera') {
			throw new Error('ather3d: cameraNode must have a camera attachment');
		}

		perspectiveZeroToOne(this._proj, cam.fovRad, aspect, cam.near, cam.far, cam.reverseZ);
		invertMat4(this._view, cameraNode.worldMatrix);
		multiplyMat4(this._viewProj, this._proj, this._view);
		this._frustum.setFromViewProjection(this._viewProj, cam.reverseZ);

		const meshes: Array<{ node: SceneNode; attachment: MeshAttachment }> = [];
		let shadowLight: DirectionalLightAttachment | null = null;
		const collect = (n: SceneNode): void => {
			if (!n.visible) return;
			if (n.attachment?.kind === 'mesh') {
				meshes.push({ node: n, attachment: n.attachment });
			} else if (n.attachment?.kind === 'directional-light' && n.attachment.castShadow) {
				shadowLight = n.attachment;
			}
			for (let i = 0; i < n.children.length; i++) collect(n.children[i]!);
		};
		collect(scene.root);

		let shadowDrawCalls = 0;
		if (shadowLight !== null && this._shadowPipeline !== null) {
			orthoZeroToOne(this._lightProj, -10, 10, -10, 10, 0.1, 50);
			lookAtMat4(this._lightView, [5, 10, 5], [0, 0, 0], [0, 1, 0]);
			multiplyMat4(this._lightVP, this._lightProj, this._lightView);

			this.backend.beginPass({ label: 'DirectionalShadowPass', kind: 'shadow', clearColor: [1, 1, 1, 1] });
			this.backend.bindPipeline(this._shadowPipeline);
			for (let i = 0; i < meshes.length; i++) {
				const entry = meshes[i]!;
				if (!entry.attachment.castShadow) continue;
				const idxCount = entry.attachment.geometry.value.indices.length;
				this.backend.drawIndexed(idxCount, instanceCountOf(entry.attachment));
				shadowDrawCalls += 1;
			}
			this.backend.endPass();
		}

		let culledNodes = 0;
		let drawCalls = 0;
		let triangles = 0;
		this.backend.beginPass({ label: 'MainPBRPass', kind: 'main', clearColor: [0.06, 0.08, 0.11, 1] });
		if (this._mainPipeline !== null) this.backend.bindPipeline(this._mainPipeline);
		for (let i = 0; i < meshes.length; i++) {
			const entry = meshes[i]!;
			const geom = entry.attachment.geometry.value;
			const instances = entry.attachment.instances;
			const instanceCount = instanceCountOf(entry.attachment);
			if (instanceCount === 0) continue;
			if (instances) instancedBoundsAABB(this._worldAABB, geom.bounds, entry.node.worldMatrix, instances);
			else transformAABB(this._worldAABB, geom.bounds, entry.node.worldMatrix);
			if (!this._frustum.intersectsAABB(this._worldAABB)) {
				culledNodes += 1;
				continue;
			}
			this.backend.drawIndexed(geom.indices.length, instanceCount);
			drawCalls += 1;
			triangles += (geom.indices.length / 3) * instanceCount;
		}
		this.backend.endPass();

		return {
			visitedNodes,
			culledNodes,
			shadowDrawCalls,
			drawCalls,
			triangles,
			gpuBytes: this.backend.allocatedBytes + scene.registry.allocatedBytes,
		};
	}

	dispose(): void {
		if (this._disposed) return;
		this._disposed = true;
		if (this._shadowMap) this.backend.destroyTexture(this._shadowMap);
		if (this._shadowPipeline) this.backend.destroyPipeline(this._shadowPipeline);
		if (this._mainPipeline) this.backend.destroyPipeline(this._mainPipeline);
		this._shadowMap = null;
		this._shadowPipeline = null;
		this._mainPipeline = null;
		this.backend.dispose();
	}

	[DISPOSE_SYMBOL](): void {
		this.dispose();
	}
}

/** Number of instances a mesh attachment draws (1 when not instanced). */
export function instanceCountOf(attachment: MeshAttachment): number {
	return attachment.instances ? Math.floor(attachment.instances.length / 16) : 1;
}

export function createBoxGeometry(size = 1): GeometryData {
	const h = size * 0.5;
	const positions = new Float32Array([
		-h, -h,  h,  h, -h,  h,  h,  h,  h, -h,  h,  h, // +Z
		 h, -h, -h, -h, -h, -h, -h,  h, -h,  h,  h, -h, // -Z
		-h,  h,  h,  h,  h,  h,  h,  h, -h, -h,  h, -h, // +Y
		-h, -h, -h,  h, -h, -h,  h, -h,  h, -h, -h,  h, // -Y
		 h, -h,  h,  h, -h, -h,  h,  h, -h,  h,  h,  h, // +X
		-h, -h, -h, -h, -h,  h, -h,  h,  h, -h,  h, -h, // -X
	]);
	const normals = new Float32Array([
		 0,  0,  1,  0,  0,  1,  0,  0,  1,  0,  0,  1,
		 0,  0, -1,  0,  0, -1,  0,  0, -1,  0,  0, -1,
		 0,  1,  0,  0,  1,  0,  0,  1,  0,  0,  1,  0,
		 0, -1,  0,  0, -1,  0,  0, -1,  0,  0, -1,  0,
		 1,  0,  0,  1,  0,  0,  1,  0,  0,  1,  0,  0,
		-1,  0,  0, -1,  0,  0, -1,  0,  0, -1,  0,  0,
	]);
	const indices = new Uint16Array([
		0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11,
		12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23,
	]);
	return { positions, normals, indices, bounds: computeAABBFromPositions(positions) };
}

export function createSphereGeometry(radius = 1, widthSegs = 24, heightSegs = 16): GeometryData {
	const vertCount = (widthSegs + 1) * (heightSegs + 1);
	const positions = new Float32Array(vertCount * 3);
	const normals = new Float32Array(vertCount * 3);
	const indices = new Uint32Array(widthSegs * heightSegs * 6);

	let v = 0;
	for (let iy = 0; iy <= heightSegs; iy++) {
		const theta = (iy / heightSegs) * Math.PI;
		const sinT = Math.sin(theta);
		const cosT = Math.cos(theta);
		for (let ix = 0; ix <= widthSegs; ix++) {
			const phi = (ix / widthSegs) * Math.PI * 2;
			const nx = -Math.cos(phi) * sinT;
			const ny = cosT;
			const nz = Math.sin(phi) * sinT;
			normals[v * 3] = nx; normals[v * 3 + 1] = ny; normals[v * 3 + 2] = nz;
			positions[v * 3] = nx * radius; positions[v * 3 + 1] = ny * radius; positions[v * 3 + 2] = nz * radius;
			v++;
		}
	}

	let idx = 0;
	for (let iy = 0; iy < heightSegs; iy++) {
		for (let ix = 0; ix < widthSegs; ix++) {
			const a = iy * (widthSegs + 1) + ix;
			const b = a + widthSegs + 1;
			indices[idx++] = a; indices[idx++] = b; indices[idx++] = a + 1;
			indices[idx++] = b; indices[idx++] = b + 1; indices[idx++] = a + 1;
		}
	}

	return { positions, normals, indices, bounds: computeAABBFromPositions(positions) };
}

export function uploadGeometry(
	scene: SceneGraph,
	renderer: Renderer,
	label: string,
	geometry: GeometryData,
): ResourceHandle<GeometryData> {
	const vBuf = renderer.backend.createBuffer({
		label: `${label}:vertices`,
		byteLength: geometry.positions.byteLength + geometry.normals.byteLength,
		usage: 'vertex',
	});
	const iBuf = renderer.backend.createBuffer({
		label: `${label}:indices`,
		byteLength: geometry.indices.byteLength,
		usage: 'index',
	});
	return scene.registry.create(label, geometry, vBuf.descriptor.byteLength + iBuf.descriptor.byteLength, () => {
		renderer.backend.destroyBuffer(vBuf);
		renderer.backend.destroyBuffer(iBuf);
	});
}

export function registerMaterial(
	scene: SceneGraph,
	label: string,
	material: MaterialData,
): ResourceHandle<MaterialData> {
	return scene.registry.create(label, material, 64, () => {});
}
