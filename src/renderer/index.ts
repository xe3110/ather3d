import {
	Frustum,
	computeAABBFromPositions,
	createMat4,
	instancedBoundsAABB,
	invertMat4,
	lookAtMat4,
	multiplyMat4,
	normalMatrixFromMat4,
	orthoZeroToOne,
	perspectiveZeroToOne,
	transformAABB,
	type AABB,
	type Vec3,
} from '../math/index.ts';
import type {
	DirectionalLightAttachment,
	GeometryData,
	MaterialData,
	MeshAttachment,
	ResourceHandle,
	SceneGraph,
	SceneNode,
	TextureData,
} from '../core/index.ts';
import type { GPUBufferRef, GPUPipelineRef, GPUTextureRef, GraphicsBackend } from '../hal/index.ts';
import {
	compileShadowToGLSL300,
	compileShadowToWGSL,
	compileToGLSL300,
	compileToWGSL,
	createStandardPBRMaterial,
} from '../shading/index.ts';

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
	readonly ambientIntensity?: number;
	readonly shadowBias?: number;
}

interface UploadedGeometry {
	readonly vertexBuffer: GPUBufferRef;
	readonly indexBuffer: GPUBufferRef;
	readonly indexFormat: 'uint16' | 'uint32';
}

const _uploadedGeometries = new WeakMap<GeometryData, UploadedGeometry>();
const _uploadedTextures = new WeakMap<TextureData, GPUTextureRef>();

function interleaveVertices(geometry: GeometryData): Float32Array {
	const vertCount = Math.floor(geometry.positions.length / 3);
	const out = new Float32Array(vertCount * 8);
	const pos = geometry.positions;
	const nrm = geometry.normals;
	const uvs = geometry.uvs;
	for (let i = 0; i < vertCount; i++) {
		const o = i * 8;
		const p = i * 3;
		out[o] = pos[p] ?? 0;
		out[o + 1] = pos[p + 1] ?? 0;
		out[o + 2] = pos[p + 2] ?? 0;
		out[o + 3] = nrm[p] ?? 0;
		out[o + 4] = nrm[p + 1] ?? 1;
		out[o + 5] = nrm[p + 2] ?? 0;
		if (uvs) {
			const u = i * 2;
			out[o + 6] = uvs[u] ?? 0;
			out[o + 7] = uvs[u + 1] ?? 0;
		}
	}
	return out;
}

export class Renderer implements Disposable {
	readonly backend: GraphicsBackend;
	private _shadowMap: GPUTextureRef | null = null;
	private _shadowPipeline: GPUPipelineRef | null = null;
	private readonly _pipelineCache = new Map<string, GPUPipelineRef>();
	private readonly _instanceBuffers = new Map<Float32Array, GPUBufferRef>();
	private _disposed = false;
	private readonly _shadowMapSize: number;
	private readonly _ambientIntensity: number;
	private readonly _shadowBias: number;

	private readonly _proj = createMat4();
	private readonly _view = createMat4();
	private readonly _viewProj = createMat4();
	private readonly _lightProj = createMat4();
	private readonly _lightView = createMat4();
	private readonly _lightVP = createMat4();
	private readonly _normalMat = createMat4();
	private readonly _frameUniforms = new Float32Array(44);
	private readonly _matUniforms = new Float32Array(12);
	private readonly _frustum = new Frustum();
	private readonly _worldAABB: AABB = { min: [0, 0, 0], max: [0, 0, 0] };

	constructor(options: RendererOptions) {
		this.backend = options.backend;
		this._shadowMapSize = options.shadowMapSize ?? 1024;
		this._ambientIntensity = options.ambientIntensity ?? 0.14;
		this._shadowBias = options.shadowBias ?? 0.0025;
	}

	get cachedPipelineCount(): number {
		return this._pipelineCache.size;
	}

	async init(): Promise<void> {
		await this.backend.init();
		const shadowGlsl = compileShadowToGLSL300();
		const shadowShaderId = this.backend.createShader({
			label: 'ShadowDepth',
			wgsl: compileShadowToWGSL(),
			glslVertex: shadowGlsl.vertex,
			glslFragment: shadowGlsl.fragment,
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
			shaderId: shadowShaderId,
			cullMode: 'front',
			depthWrite: true,
			shadowPass: true,
		});
		// Pre-warm default opaque PBR pipeline for fast first frame
		this._getOrCreatePipeline(
			{ baseColor: [1, 1, 1, 1], metallic: 0, roughness: 0.5, castsShadow: true },
			true,
			true,
		);
	}

	private _getOrCreatePipeline(mat: MaterialData, receiveShadows: boolean, reverseZ: boolean): GPUPipelineRef {
		const doubleSided = mat.doubleSided === true;
		const alphaMode = mat.alphaMode ?? 'opaque';
		const hasBaseTex = mat.baseColorTexture !== undefined;
		const hasMRTex = mat.metallicRoughnessTexture !== undefined;
		const key = `${doubleSided ? 'ds' : 'ccw'}|${alphaMode}|${hasBaseTex ? 'bt' : 'nb'}|${hasMRTex ? 'mr' : 'nm'}|${receiveShadows ? 'sh' : 'ns'}|${reverseZ ? 'rz' : 'sz'}`;

		const cached = this._pipelineCache.get(key);
		if (cached) return cached;

		const graph = createStandardPBRMaterial({
			label: `PBR:${key}`,
			receiveShadows,
			hasBaseColorTexture: hasBaseTex,
			hasMetallicRoughnessTexture: hasMRTex,
			alphaMode,
		});
		const glsl = compileToGLSL300(graph);
		const shaderId = this.backend.createShader({
			label: `PBR:${key}`,
			wgsl: compileToWGSL(graph),
			glslVertex: glsl.vertex,
			glslFragment: glsl.fragment,
		});
		const pipeline = this.backend.createPipeline({
			label: `PBRPipeline:${key}`,
			shaderId,
			cullMode: doubleSided ? 'none' : 'back',
			depthWrite: alphaMode !== 'blend',
			shadowPass: false,
			alphaBlend: alphaMode === 'blend',
			reverseZ,
			hasBaseColorTexture: hasBaseTex,
			hasMetallicRoughnessTexture: hasMRTex,
			receiveShadows,
		});
		this._pipelineCache.set(key, pipeline);
		return pipeline;
	}

	private _getOrCreateInstanceBuffer(instances: Float32Array): GPUBufferRef {
		let ref = this._instanceBuffers.get(instances);
		if (!ref) {
			ref = this.backend.createBuffer({
				label: 'ather3d:instances',
				byteLength: instances.byteLength,
				usage: 'vertex',
				initialData: instances,
			});
			this._instanceBuffers.set(instances, ref);
		}
		return ref;
	}

	render(scene: SceneGraph, cameraNode: SceneNode, aspect: number): FrameStats {
		const visitedNodes = scene.update();
		const cam = cameraNode.attachment;
		if (cam?.kind !== 'camera') {
			throw new Error('ather3d: cameraNode must have a camera attachment');
		}

		// WebGL2 uses standard [-1, 1] depth; WebGPU supports reverse-Z [1, 0] natively.
		const useReverseZ = cam.reverseZ && this.backend.kind !== 'webgl2';
		perspectiveZeroToOne(this._proj, cam.fovRad, aspect, cam.near, cam.far, useReverseZ);
		invertMat4(this._view, cameraNode.worldMatrix);
		multiplyMat4(this._viewProj, this._proj, this._view);
		this._frustum.setFromViewProjection(this._viewProj, useReverseZ);

		const meshes: Array<{ node: SceneNode; attachment: MeshAttachment }> = [];
		let dirLightNode: SceneNode | null = null;
		let dirLight: DirectionalLightAttachment | null = null;
		const collect = (n: SceneNode): void => {
			if (!n.visible) return;
			if (n.attachment?.kind === 'mesh') {
				meshes.push({ node: n, attachment: n.attachment });
			} else if (n.attachment?.kind === 'directional-light') {
				if (dirLight === null || (n.attachment.castShadow && !dirLight.castShadow)) {
					dirLightNode = n;
					dirLight = n.attachment;
				}
			}
			for (let i = 0; i < n.children.length; i++) collect(n.children[i]!);
		};
		collect(scene.root);

		// Derive directional light world position & direction from its SceneNode transform
		const lightPos: Vec3 = [5, 10, 5];
		if (dirLightNode !== null) {
			const m = (dirLightNode as SceneNode).worldMatrix;
			const lx = m[12]!, ly = m[13]!, lz = m[14]!;
			if (Math.hypot(lx, ly, lz) > 1e-4) {
				lightPos[0] = lx;
				lightPos[1] = ly;
				lightPos[2] = lz;
			}
		}
		const lLen = Math.hypot(lightPos[0], lightPos[1], lightPos[2]) || 1;
		const lightDirX = -lightPos[0] / lLen;
		const lightDirY = -lightPos[1] / lLen;
		const lightDirZ = -lightPos[2] / lLen;

		orthoZeroToOne(this._lightProj, -12, 12, -12, 12, 0.1, 60);
		lookAtMat4(this._lightView, lightPos, [0, 0, 0], [0, 1, 0]);
		multiplyMat4(this._lightVP, this._lightProj, this._lightView);

		const camWorld = cameraNode.worldMatrix;
		const fu = this._frameUniforms;
		fu.set(this._viewProj, 0);
		fu.set(this._lightVP, 16);
		fu[32] = lightDirX;
		fu[33] = lightDirY;
		fu[34] = lightDirZ;
		fu[35] = dirLight ? (dirLight as DirectionalLightAttachment).intensity : 1.0;
		fu[36] = dirLight ? (dirLight as DirectionalLightAttachment).color[0] : 1.0;
		fu[37] = dirLight ? (dirLight as DirectionalLightAttachment).color[1] : 1.0;
		fu[38] = dirLight ? (dirLight as DirectionalLightAttachment).color[2] : 1.0;
		fu[39] = this._ambientIntensity;
		fu[40] = camWorld[12]!;
		fu[41] = camWorld[13]!;
		fu[42] = camWorld[14]!;
		fu[43] = this._shadowBias;

		this.backend.setFrameUniforms(fu, this._shadowMap);

		let shadowDrawCalls = 0;
		const hasShadowLight = dirLight !== null && (dirLight as DirectionalLightAttachment).castShadow;
		if (hasShadowLight && this._shadowPipeline !== null) {
			this.backend.beginPass({
				label: 'DirectionalShadowPass',
				kind: 'shadow',
				clearColor: [1, 1, 1, 1],
				depthTexture: this._shadowMap,
			});
			this.backend.bindPipeline(this._shadowPipeline);
			for (let i = 0; i < meshes.length; i++) {
				const entry = meshes[i]!;
				if (!entry.attachment.castShadow) continue;
				const geom = entry.attachment.geometry.value;
				const instanceCount = instanceCountOf(entry.attachment);
				if (instanceCount === 0) continue;

				normalMatrixFromMat4(this._normalMat, entry.node.worldMatrix);
				this.backend.setObjectUniforms(entry.node.worldMatrix, this._normalMat);
				const uploaded = _uploadedGeometries.get(geom);
				if (uploaded) {
					const instBuf = entry.attachment.instances ? this._getOrCreateInstanceBuffer(entry.attachment.instances) : null;
					this.backend.bindGeometry(uploaded.vertexBuffer, uploaded.indexBuffer, uploaded.indexFormat, instBuf);
				}
				this.backend.drawIndexed(geom.indices.length, instanceCount);
				shadowDrawCalls += 1;
			}
			this.backend.endPass();
		}

		// Cull visible meshes and split into opaque (pipeline-sorted) vs transparent (back-to-front)
		interface DrawItem {
			readonly node: SceneNode;
			readonly attachment: MeshAttachment;
			readonly pipeline: GPUPipelineRef;
			readonly instanceCount: number;
			readonly viewDepth: number;
		}
		const opaqueList: DrawItem[] = [];
		const transparentList: DrawItem[] = [];
		let culledNodes = 0;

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
			const mat = entry.attachment.material.value;
			const receiveSh = entry.attachment.receiveShadow && mat.receiveShadows !== false && hasShadowLight;
			const pipeline = this._getOrCreatePipeline(mat, receiveSh, useReverseZ);
			const wx = entry.node.worldMatrix[12]!;
			const wy = entry.node.worldMatrix[13]!;
			const wz = entry.node.worldMatrix[14]!;
			// View-space Z (more negative = further away)
			const viewZ = this._view[2]! * wx + this._view[6]! * wy + this._view[10]! * wz + this._view[14]!;
			const item: DrawItem = { node: entry.node, attachment: entry.attachment, pipeline, instanceCount, viewDepth: viewZ };
			if (mat.alphaMode === 'blend') transparentList.push(item);
			else opaqueList.push(item);
		}

		// Minimize GPU pipeline switches for opaque; back-to-front for transparent
		opaqueList.sort((a, b) => a.pipeline.id - b.pipeline.id);
		transparentList.sort((a, b) => a.viewDepth - b.viewDepth);

		let drawCalls = 0;
		let triangles = 0;
		let lastPipelineId = -1;

		this.backend.beginPass({
			label: 'MainPBRPass',
			kind: 'main',
			clearColor: [0.06, 0.08, 0.11, 1],
			reverseZ: useReverseZ,
		});

		const drawList = (list: readonly DrawItem[]): void => {
			for (let i = 0; i < list.length; i++) {
				const item = list[i]!;
				if (item.pipeline.id !== lastPipelineId) {
					this.backend.bindPipeline(item.pipeline);
					lastPipelineId = item.pipeline.id;
				}
				const mat = item.attachment.material.value;
				const mu = this._matUniforms;
				mu[0] = mat.baseColor[0];
				mu[1] = mat.baseColor[1];
				mu[2] = mat.baseColor[2];
				mu[3] = mat.baseColor[3];
				mu[4] = mat.metallic;
				mu[5] = mat.roughness;
				mu[6] = 0;
				mu[7] = 0;
				mu[8] = mat.emissiveFactor?.[0] ?? 0;
				mu[9] = mat.emissiveFactor?.[1] ?? 0;
				mu[10] = mat.emissiveFactor?.[2] ?? 0;
				mu[11] = mat.alphaCutoff ?? 0.5;

				const baseTexRef = mat.baseColorTexture ? (_uploadedTextures.get(mat.baseColorTexture.value) ?? null) : null;
				const mrTexRef = mat.metallicRoughnessTexture ? (_uploadedTextures.get(mat.metallicRoughnessTexture.value) ?? null) : null;
				this.backend.setMaterialUniforms(mu, baseTexRef, mrTexRef);

				normalMatrixFromMat4(this._normalMat, item.node.worldMatrix);
				this.backend.setObjectUniforms(item.node.worldMatrix, this._normalMat);

				const geom = item.attachment.geometry.value;
				const uploaded = _uploadedGeometries.get(geom);
				if (uploaded) {
					const instBuf = item.attachment.instances ? this._getOrCreateInstanceBuffer(item.attachment.instances) : null;
					this.backend.bindGeometry(uploaded.vertexBuffer, uploaded.indexBuffer, uploaded.indexFormat, instBuf);
				}
				this.backend.drawIndexed(geom.indices.length, item.instanceCount);
				drawCalls += 1;
				triangles += (geom.indices.length / 3) * item.instanceCount;
			}
		};

		drawList(opaqueList);
		drawList(transparentList);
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
		for (const p of this._pipelineCache.values()) this.backend.destroyPipeline(p);
		for (const b of this._instanceBuffers.values()) this.backend.destroyBuffer(b);
		this._pipelineCache.clear();
		this._instanceBuffers.clear();
		this._shadowMap = null;
		this._shadowPipeline = null;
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
	const uvs = new Float32Array([
		0, 0, 1, 0, 1, 1, 0, 1,
		0, 0, 1, 0, 1, 1, 0, 1,
		0, 0, 1, 0, 1, 1, 0, 1,
		0, 0, 1, 0, 1, 1, 0, 1,
		0, 0, 1, 0, 1, 1, 0, 1,
		0, 0, 1, 0, 1, 1, 0, 1,
	]);
	const indices = new Uint16Array([
		0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11,
		12, 13, 14, 12, 14, 15, 16, 17, 18, 16, 18, 19, 20, 21, 22, 20, 22, 23,
	]);
	return { positions, normals, uvs, indices, bounds: computeAABBFromPositions(positions) };
}

export function createSphereGeometry(radius = 1, widthSegs = 24, heightSegs = 16): GeometryData {
	const vertCount = (widthSegs + 1) * (heightSegs + 1);
	const positions = new Float32Array(vertCount * 3);
	const normals = new Float32Array(vertCount * 3);
	const uvs = new Float32Array(vertCount * 2);
	const indices = new Uint32Array(widthSegs * heightSegs * 6);

	let v = 0;
	for (let iy = 0; iy <= heightSegs; iy++) {
		const vCoord = iy / heightSegs;
		const theta = vCoord * Math.PI;
		const sinT = Math.sin(theta);
		const cosT = Math.cos(theta);
		for (let ix = 0; ix <= widthSegs; ix++) {
			const uCoord = ix / widthSegs;
			const phi = uCoord * Math.PI * 2;
			const nx = -Math.cos(phi) * sinT;
			const ny = cosT;
			const nz = Math.sin(phi) * sinT;
			normals[v * 3] = nx; normals[v * 3 + 1] = ny; normals[v * 3 + 2] = nz;
			positions[v * 3] = nx * radius; positions[v * 3 + 1] = ny * radius; positions[v * 3 + 2] = nz * radius;
			uvs[v * 2] = uCoord; uvs[v * 2 + 1] = 1 - vCoord;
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

	return { positions, normals, uvs, indices, bounds: computeAABBFromPositions(positions) };
}

/** Creates a procedural RGBA checkerboard `TextureData` (useful for tests & demos). */
export function createCheckerTexture(
	size = 64,
	checks = 8,
	colorA: readonly [number, number, number, number] = [235, 240, 248, 255],
	colorB: readonly [number, number, number, number] = [52, 92, 168, 255],
): TextureData {
	const data = new Uint8Array(size * size * 4);
	const step = Math.max(1, Math.floor(size / checks));
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const c = ((Math.floor(x / step) + Math.floor(y / step)) & 1) === 0 ? colorA : colorB;
			const o = (y * size + x) * 4;
			data[o] = c[0];
			data[o + 1] = c[1];
			data[o + 2] = c[2];
			data[o + 3] = c[3];
		}
	}
	return {
		width: size,
		height: size,
		format: 'rgba8unorm-srgb',
		data,
		magFilter: 'linear',
		minFilter: 'linear',
		wrapS: 'repeat',
		wrapT: 'repeat',
		generateMipmaps: true,
	};
}

export function uploadGeometry(
	scene: SceneGraph,
	renderer: Renderer,
	label: string,
	geometry: GeometryData,
): ResourceHandle<GeometryData> {
	const interleaved = interleaveVertices(geometry);
	const vBuf = renderer.backend.createBuffer({
		label: `${label}:vertices`,
		byteLength: interleaved.byteLength,
		usage: 'vertex',
		initialData: interleaved,
	});
	const iBuf = renderer.backend.createBuffer({
		label: `${label}:indices`,
		byteLength: geometry.indices.byteLength,
		usage: 'index',
		initialData: geometry.indices,
	});
	const indexFormat: 'uint16' | 'uint32' = geometry.indices instanceof Uint32Array ? 'uint32' : 'uint16';
	_uploadedGeometries.set(geometry, { vertexBuffer: vBuf, indexBuffer: iBuf, indexFormat });

	return scene.registry.create(label, geometry, vBuf.descriptor.byteLength + iBuf.descriptor.byteLength, () => {
		_uploadedGeometries.delete(geometry);
		renderer.backend.destroyBuffer(vBuf);
		renderer.backend.destroyBuffer(iBuf);
	});
}

export function uploadTexture(
	scene: SceneGraph,
	renderer: Renderer,
	label: string,
	texture: TextureData,
): ResourceHandle<TextureData> {
	const gpuTex = renderer.backend.createTexture({
		label,
		width: texture.width,
		height: texture.height,
		format: texture.format,
		usage: 'sampled',
		initialData: texture.data,
		...(texture.magFilter !== undefined ? { magFilter: texture.magFilter } : {}),
		...(texture.minFilter !== undefined ? { minFilter: texture.minFilter } : {}),
		...(texture.wrapS !== undefined ? { wrapS: texture.wrapS } : {}),
		...(texture.wrapT !== undefined ? { wrapT: texture.wrapT } : {}),
		...(texture.generateMipmaps !== undefined ? { generateMipmaps: texture.generateMipmaps } : {}),
	});
	_uploadedTextures.set(texture, gpuTex);
	return scene.registry.create(label, texture, texture.data.byteLength, () => {
		_uploadedTextures.delete(texture);
		renderer.backend.destroyTexture(gpuTex);
	});
}

export function registerMaterial(
	scene: SceneGraph,
	label: string,
	material: MaterialData,
): ResourceHandle<MaterialData> {
	material.baseColorTexture?.retain();
	material.metallicRoughnessTexture?.retain();
	material.normalTexture?.retain();
	return scene.registry.create(label, material, 64, () => {
		material.baseColorTexture?.release();
		material.metallicRoughnessTexture?.release();
		material.normalTexture?.release();
	});
}
