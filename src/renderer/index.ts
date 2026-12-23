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
	PointLightAttachment,
	SpotLightAttachment,
	GeometryData,
	MaterialData,
	MeshAttachment,
	ResourceHandle,
	SceneGraph,
	SceneNode,
	TextureData,
} from '../core/index.ts';
import type { deformGeometry } from '../animation/index.ts';
import type { GPUBufferRef, GPUPipelineRef, GPUTextureRef, GraphicsBackend } from '../hal/index.ts';
import {
	compileShadowToGLSL300,
	compileShadowToWGSL,
	compileToGLSL300,
	compileToWGSL,
	createStandardPBRMaterial,
	FRAME_LAYOUT,
	getShadingModel,
	MAX_LIGHTS,
	MAX_SHADOW_TILES,
	type CustomShaderSpec,
	type MaterialGraph,
} from '../shading/index.ts';

type DirectLight = DirectionalLightAttachment | PointLightAttachment | SpotLightAttachment;
const ZERO3: Vec3 = [0, 0, 0];

const POINT_SHADOW_FACES: ReadonlyArray<{ readonly dir: Vec3; readonly up: Vec3 }> = [
	{ dir: [1, 0, 0], up: [0, 1, 0] },
	{ dir: [-1, 0, 0], up: [0, 1, 0] },
	{ dir: [0, 1, 0], up: [0, 0, -1] },
	{ dir: [0, -1, 0], up: [0, 0, 1] },
	{ dir: [0, 0, 1], up: [0, 1, 0] },
	{ dir: [0, 0, -1], up: [0, 1, 0] },
];

/** Shadow-map filtering, named after the matching Three.js shadow map types. */
export type ShadowType = 'basic' | 'pcf' | 'pcf-soft';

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
	/** Ambient light used when the scene has no ambient or hemisphere lights (default `0.14`). */
	readonly ambientIntensity?: number;
	/** Default depth bias for directional-light shadows (default `0.0025`). */
	readonly shadowBias?: number;
	/** Shadow filtering: `basic` (1 tap), `pcf` (3×3, default) or `pcf-soft` (5×5). Can be changed later via `renderer.shadowType`. */
	readonly shadowType?: ShadowType;
}

interface UploadedGeometry {
	readonly vertexBuffer: GPUBufferRef;
	readonly indexBuffer: GPUBufferRef;
	readonly indexFormat: 'uint16' | 'uint32';
}

interface DeformedBufferEntry {
	readonly geometry: GeometryData;
	readonly vertexBuffer: GPUBufferRef;
	readonly positions: Float32Array;
	readonly normals: Float32Array;
	readonly interleaved: Float32Array;
	jointMatrices: Float32Array;
	bounds: AABB;
	/** Last frame this mesh was drawn; entries not drawn in the current frame are freed. */
	frame: number;
}

/** Morph + skinning deformer. Registered by `useMeshDeformation()` in `ather3d/animation`, so apps without animation don't bundle it. */
let _meshDeformer: typeof deformGeometry | null = null;
let _warnedNoDeformer = false;

/** @internal Called by `useMeshDeformation()` in `ather3d/animation`. */
export function registerMeshDeformer(deformer: typeof deformGeometry): void {
	_meshDeformer = deformer;
}

const _uploadedGeometries = new WeakMap<GeometryData, UploadedGeometry>();
const _uploadedTextures = new WeakMap<TextureData, GPUTextureRef>();

function packInterleaved(
	positions: Float32Array,
	normals: Float32Array,
	uvs: Float32Array | undefined,
	out: Float32Array,
): Float32Array {
	const vertCount = Math.floor(positions.length / 3);
	for (let i = 0; i < vertCount; i++) {
		const o = i * 8;
		const p = i * 3;
		out[o] = positions[p] ?? 0;
		out[o + 1] = positions[p + 1] ?? 0;
		out[o + 2] = positions[p + 2] ?? 0;
		out[o + 3] = normals[p] ?? 0;
		out[o + 4] = normals[p + 1] ?? 1;
		out[o + 5] = normals[p + 2] ?? 0;
		if (uvs) {
			const u = i * 2;
			out[o + 6] = uvs[u] ?? 0;
			out[o + 7] = uvs[u + 1] ?? 0;
		}
	}
	return out;
}

function interleaveVertices(geometry: GeometryData): Float32Array {
	const vertCount = Math.floor(geometry.positions.length / 3);
	return packInterleaved(geometry.positions, geometry.normals, geometry.uvs, new Float32Array(vertCount * 8));
}

export class Renderer implements Disposable {
	readonly backend: GraphicsBackend;
	/** Shadow filtering used from the next frame on. */
	shadowType: ShadowType;
	private _shadowMap: GPUTextureRef | null = null;
	private _shadowPipeline: GPUPipelineRef | null = null;
	private readonly _pipelineCache = new Map<string, GPUPipelineRef>();
	private readonly _instanceBuffers = new Map<Float32Array, GPUBufferRef>();
	private readonly _deformedBuffers = new Map<SceneNode, DeformedBufferEntry>();
	private _frameNumber = 0;
	private _disposed = false;
	private readonly _shadowMapSize: number;
	private _shadowAtlasCols = 1;
	private _shadowAtlasRows = 1;
	private _shadowAtlasW: number;
	private _shadowAtlasH: number;
	private _shadowTileSize: number;
	private readonly _ambientIntensity: number;
	private readonly _shadowBias: number;

	private readonly _proj = createMat4();
	private readonly _view = createMat4();
	private readonly _viewProj = createMat4();
	private readonly _lightProj = createMat4();
	private readonly _lightView = createMat4();
	private readonly _lightVP = createMat4();
	private readonly _normalMat = createMat4();
	private readonly _frameUniforms = new Float32Array(FRAME_LAYOUT.size);
	private readonly _matUniforms = new Float32Array(32);
	private readonly _customKeyBySpec = new WeakMap<CustomShaderSpec, string>();
	private readonly _customIdBySource = new Map<string, number>();
	private readonly _frustum = new Frustum();
	private readonly _worldAABB: AABB = { min: [0, 0, 0], max: [0, 0, 0] };

	constructor(options: RendererOptions) {
		this.backend = options.backend;
		this._shadowMapSize = options.shadowMapSize ?? 1024;
		this._shadowAtlasW = this._shadowMapSize;
		this._shadowAtlasH = this._shadowMapSize;
		this._shadowTileSize = this._shadowMapSize;
		this._ambientIntensity = options.ambientIntensity ?? 0.14;
		this._shadowBias = options.shadowBias ?? 0.0025;
		this.shadowType = options.shadowType ?? 'pcf';
	}

	private _ensureShadowAtlas(neededTiles: number): void {
		if (neededTiles <= 1 || this._shadowAtlasCols > 1) return;
		const tile = Math.max(256, Math.floor(this._shadowMapSize / 2));
		const cols = 4;
		const rows = 2;
		const w = tile * cols;
		const h = tile * rows;
		if (this._shadowMap) this.backend.destroyTexture(this._shadowMap);
		this._shadowMap = this.backend.createTexture({
			label: 'ShadowAtlas',
			width: w,
			height: h,
			format: 'depth32float',
			usage: 'shadow-map',
		});
		this._shadowAtlasCols = cols;
		this._shadowAtlasRows = rows;
		this._shadowTileSize = tile;
		this._shadowAtlasW = w;
		this._shadowAtlasH = h;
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

	private _effectiveAlphaMode(mat: MaterialData): 'opaque' | 'mask' | 'blend' {
		if (mat.alphaMode !== undefined) return mat.alphaMode;
		if ((mat.shading ?? 'pbr') === 'physical' && (mat.transmission ?? 0) > 0) return 'blend';
		return 'opaque';
	}

	/**
	 * Short cache key for a custom shader, derived from its source rather than its `key`
	 * label, so two different shaders that share a label never share a pipeline.
	 * Computed once per spec object.
	 */
	private _customShaderKey(spec: CustomShaderSpec): string {
		let key = this._customKeyBySpec.get(spec);
		if (key === undefined) {
			const source =
				spec.kind === 'raw' ? `raw\0${spec.wgsl}\0${spec.glslVertex}\0${spec.glslFragment}` : `graph\0${JSON.stringify(spec.color)}`;
			let id = this._customIdBySource.get(source);
			if (id === undefined) {
				id = this._customIdBySource.size;
				this._customIdBySource.set(source, id);
			}
			key = `c${id}`;
			this._customKeyBySpec.set(spec, key);
		}
		return key;
	}

	private _getOrCreatePipeline(mat: MaterialData, receiveShadows: boolean, reverseZ: boolean): GPUPipelineRef {
		const shading = mat.shading ?? 'pbr';
		const def = getShadingModel(shading);
		const customSpec = shading === 'custom' ? mat.customShader : undefined;
		const customKey = customSpec ? this._customShaderKey(customSpec) : '';
		const doubleSided = mat.doubleSided === true;
		const alphaMode = this._effectiveAlphaMode(mat);
		const hasBaseTex = mat.baseColorTexture !== undefined;
		const hasMRTex = mat.metallicRoughnessTexture !== undefined && def.metallicRoughness;
		const usesShadows = receiveShadows && def.lit;
		const key = `${shading}|${customKey}|${doubleSided ? 'ds' : 'ccw'}|${alphaMode}|${hasBaseTex ? 'bt' : 'nb'}|${hasMRTex ? 'mr' : 'nm'}|${usesShadows ? 'sh' : 'ns'}|${reverseZ ? 'rz' : 'sz'}`;

		const cached = this._pipelineCache.get(key);
		if (cached) return cached;

		let shaderId: number;
		if (customSpec?.kind === 'raw') {
			shaderId = this.backend.createShader({
				label: `Custom:${customSpec.key}`,
				wgsl: customSpec.wgsl,
				glslVertex: customSpec.glslVertex,
				glslFragment: customSpec.glslFragment,
			});
		} else {
			const baseGraph = createStandardPBRMaterial({
				label: `${shading}:${key}`,
				receiveShadows: usesShadows,
				hasBaseColorTexture: hasBaseTex,
				hasMetallicRoughnessTexture: hasMRTex,
				alphaMode,
			});
			const graph: MaterialGraph = {
				...baseGraph,
				shadingModel: shading,
				...(customSpec?.kind === 'graph' ? { customColor: customSpec.color } : {}),
			};
			const glsl = compileToGLSL300(graph);
			shaderId = this.backend.createShader({
				label: `${shading}:${key}`,
				wgsl: compileToWGSL(graph),
				glslVertex: glsl.vertex,
				glslFragment: glsl.fragment,
			});
		}

		const pipeline = this.backend.createPipeline({
			label: `Pipeline:${key}`,
			shaderId,
			cullMode: doubleSided ? 'none' : 'back',
			depthWrite: alphaMode !== 'blend',
			shadowPass: false,
			alphaBlend: alphaMode === 'blend',
			reverseZ,
			hasBaseColorTexture: hasBaseTex,
			hasMetallicRoughnessTexture: hasMRTex,
			receiveShadows: usesShadows,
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

	private _updateDeformedMesh(node: SceneNode, attachment: MeshAttachment): DeformedBufferEntry | null {
		const geom = attachment.geometry.value;
		const hasSkin = attachment.skin !== undefined && attachment.skin.joints.length > 0 && geom.joints !== undefined && geom.weights !== undefined;
		const hasMorph = geom.morphTargets !== undefined && geom.morphTargets.length > 0 && attachment.morphWeights !== undefined && attachment.morphWeights.length > 0;
		if (!hasSkin && !hasMorph) return null;
		const deform = _meshDeformer;
		if (!deform) {
			if (!_warnedNoDeformer) {
				_warnedNoDeformer = true;
				console.warn(
					`ather3d: mesh "${node.name}" has a skin or morph weights, but mesh deformation is off, so it renders undeformed. ` +
						"Call useMeshDeformation() from 'ather3d/animation' (AnimationMixer and the glTF loader do this for you).",
				);
			}
			return null;
		}

		let entry = this._deformedBuffers.get(node);
		const vertCount = Math.floor(geom.positions.length / 3);
		if (!entry || entry.geometry !== geom) {
			if (entry) this.backend.destroyBuffer(entry.vertexBuffer);
			const interleaved = new Float32Array(vertCount * 8);
			const vertexBuffer = this.backend.createBuffer({
				label: `ather3d:deformed:${node.name || 'mesh'}`,
				byteLength: interleaved.byteLength,
				usage: 'vertex',
			});
			entry = {
				geometry: geom,
				vertexBuffer,
				positions: new Float32Array(geom.positions.length),
				normals: new Float32Array(geom.normals.length),
				interleaved,
				jointMatrices: new Float32Array(hasSkin ? attachment.skin!.joints.length * 16 : 0),
				bounds: geom.bounds,
				frame: this._frameNumber,
			};
			this._deformedBuffers.set(node, entry);
		} else if (hasSkin && entry.jointMatrices.length < attachment.skin!.joints.length * 16) {
			entry.jointMatrices = new Float32Array(attachment.skin!.joints.length * 16);
		}

		entry.frame = this._frameNumber;
		deform(
			geom,
			attachment.morphWeights,
			attachment.skin,
			node.worldMatrix,
			entry.positions,
			entry.normals,
			entry.jointMatrices,
		);
		entry.bounds = computeAABBFromPositions(entry.positions);
		packInterleaved(entry.positions, entry.normals, geom.uvs, entry.interleaved);
		this.backend.writeBuffer(entry.vertexBuffer, entry.interleaved, 0);
		return entry;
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
		const direct: Array<{ node: SceneNode; light: DirectLight }> = [];
		let ambientR = 0, ambientG = 0, ambientB = 0;
		let skyR = 0, skyG = 0, skyB = 0, groundR = 0, groundG = 0, groundB = 0;
		let hasAmbientLight = false;
		const collect = (n: SceneNode): void => {
			if (!n.visible) return;
			const a = n.attachment;
			if (a?.kind === 'mesh') {
				meshes.push({ node: n, attachment: a });
			} else if (a?.kind === 'directional-light' || a?.kind === 'point-light' || a?.kind === 'spot-light') {
				direct.push({ node: n, light: a });
			} else if (a?.kind === 'ambient-light') {
				hasAmbientLight = true;
				ambientR += a.color[0] * a.intensity;
				ambientG += a.color[1] * a.intensity;
				ambientB += a.color[2] * a.intensity;
			} else if (a?.kind === 'hemisphere-light') {
				hasAmbientLight = true;
				skyR += a.skyColor[0] * a.intensity;
				skyG += a.skyColor[1] * a.intensity;
				skyB += a.skyColor[2] * a.intensity;
				groundR += a.groundColor[0] * a.intensity;
				groundG += a.groundColor[1] * a.intensity;
				groundB += a.groundColor[2] * a.intensity;
			}
			for (let i = 0; i < n.children.length; i++) collect(n.children[i]!);
		};
		collect(scene.root);
		// The renderer's ambientIntensity is a fallback for scenes without ambient or hemisphere lights.
		if (!hasAmbientLight) ambientR = ambientG = ambientB = this._ambientIntensity;

		// Keep lights in scene order within MAX_LIGHTS, promoting any shadow-casting lights past the cap into the front.
		const promoted: typeof direct = [];
		const kept: typeof direct = [];
		for (let i = 0; i < direct.length; i++) {
			const d = direct[i]!;
			if (i >= MAX_LIGHTS && d.light.castShadow) promoted.push(d);
			else kept.push(d);
		}
		const ordered = promoted.length > 0 ? [...promoted, ...kept] : direct;
		const lightCount = Math.min(ordered.length, MAX_LIGHTS);

		// Pre-count shadow atlas tiles needed this frame (1 per directional/spot, 6 per point, up to MAX_SHADOW_TILES).
		let plannedTiles = 0;
		for (let i = 0; i < lightCount; i++) {
			const l = ordered[i]!.light;
			if (!l.castShadow) continue;
			const need = l.kind === 'point-light' ? 6 : 1;
			if (plannedTiles + need <= MAX_SHADOW_TILES) plannedTiles += need;
		}
		this._ensureShadowAtlas(plannedTiles);

		const tileSize = this._shadowTileSize;
		const cols = this._shadowAtlasCols;
		const rows = this._shadowAtlasRows;
		const invCols = 1 / cols;
		const invRows = 1 / rows;

		const fu = this._frameUniforms;
		fu.fill(0);
		const L0 = FRAME_LAYOUT.lights;
		let nextTile = 0;
		let firstShadowLight = -1;
		let firstShadowBias = this._shadowBias;
		const tilePasses: Array<{ readonly tile: number; readonly label: string; readonly viewport: readonly [number, number, number, number] }> = [];

		for (let i = 0; i < lightCount; i++) {
			const { node, light } = ordered[i]!;
			const o = L0 + i * 16;
			const m = node.worldMatrix;
			let px = m[12]!, py = m[13]!, pz = m[14]!;
			if (light.kind === 'directional-light' && Math.hypot(px, py, pz) < 1e-4 && light.target === undefined) {
				// Legacy default for a directional light left at the origin.
				px = 5; py = 10; pz = 5;
			}
			fu[o] = px;
			fu[o + 1] = py;
			fu[o + 2] = pz;
			fu[o + 3] = light.kind === 'directional-light' ? 0 : light.kind === 'point-light' ? 1 : 2;
			if (light.kind !== 'point-light') {
				const t = light.target ?? ZERO3;
				let dx = t[0] - px, dy = t[1] - py, dz = t[2] - pz;
				const len = Math.hypot(dx, dy, dz);
				if (len < 1e-6) { dx = 0; dy = -1; dz = 0; } else { dx /= len; dy /= len; dz /= len; }
				fu[o + 4] = dx;
				fu[o + 5] = dy;
				fu[o + 6] = dz;
			}
			if (light.kind !== 'directional-light') {
				fu[o + 7] = Math.max(light.range ?? 0, 0);
				fu[o + 11] = light.decay ?? 2;
			}
			fu[o + 8] = light.color[0] * light.intensity;
			fu[o + 9] = light.color[1] * light.intensity;
			fu[o + 10] = light.color[2] * light.intensity;
			if (light.kind === 'spot-light') {
				const angle = Math.min(Math.max(light.angle ?? Math.PI / 6, 1e-3), Math.PI / 2 - 1e-3);
				const penumbra = Math.min(Math.max(light.penumbra ?? 0, 0), 1);
				const cosOuter = Math.cos(angle);
				fu[o + 12] = cosOuter;
				fu[o + 13] = Math.max(Math.cos(angle * (1 - penumbra)), cosOuter + 1e-4);
			}

			// Default: light does not cast shadows
			fu[o + 14] = -1;
			fu[o + 15] = 0;

			if (!light.castShadow) continue;
			const need = light.kind === 'point-light' ? 6 : 1;
			if (nextTile + need > MAX_SHADOW_TILES) continue;

			const startTile = nextTile;
			fu[o + 14] = startTile;
			fu[o + 15] = need;
			if (firstShadowLight < 0) firstShadowLight = i;

			const eye: Vec3 = [px, py, pz];
			const opts = light.shadow;
			const near = opts?.near ?? 0.1;
			const texels = opts?.normalBias ?? 1;
			const strength = Math.min(Math.max(opts?.intensity ?? 0.75, 0), 1);

			const writeTile = (tile: number, label: string, bias: number, nBias: number, persp: boolean): void => {
				const col = tile % cols;
				const row = Math.floor(tile / cols);
				fu.set(this._lightVP, FRAME_LAYOUT.shadowMatrices + tile * 16);
				const ro = FRAME_LAYOUT.shadowRects + tile * 4;
				fu[ro] = col * invCols;
				fu[ro + 1] = row * invRows;
				fu[ro + 2] = invCols;
				fu[ro + 3] = invRows;
				const mo = FRAME_LAYOUT.shadowMeta + tile * 4;
				fu[mo] = bias;
				fu[mo + 1] = nBias;
				fu[mo + 2] = persp ? 1 : 0;
				fu[mo + 3] = strength;
				if (tile === 0) firstShadowBias = bias;
				tilePasses.push({ tile, label, viewport: [col * tileSize, row * tileSize, tileSize, tileSize] });
			};

			if (light.kind === 'point-light') {
				const far = opts?.far ?? (light.range && light.range > 0 ? light.range : 60);
				const bias = opts?.bias ?? 0.0002;
				const nBias = (texels * 2) / tileSize;
				perspectiveZeroToOne(this._lightProj, Math.PI / 2, 1, near, far, false);
				for (let f = 0; f < 6; f++) {
					const face = POINT_SHADOW_FACES[f]!;
					lookAtMat4(this._lightView, eye, [eye[0] + face.dir[0], eye[1] + face.dir[1], eye[2] + face.dir[2]], face.up);
					multiplyMat4(this._lightVP, this._lightProj, this._lightView);
					writeTile(startTile + f, `PointShadowPass:${f}`, bias, nBias, true);
				}
			} else if (light.kind === 'spot-light') {
				const dir: Vec3 = [fu[o + 4]!, fu[o + 5]!, fu[o + 6]!];
				const up: Vec3 = Math.abs(dir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
				const far = opts?.far ?? (light.range && light.range > 0 ? light.range : 60);
				const angle = Math.acos(fu[o + 12]!);
				perspectiveZeroToOne(this._lightProj, Math.min(angle * 2 + 0.05, Math.PI - 0.01), 1, near, far, false);
				lookAtMat4(this._lightView, eye, [eye[0] + dir[0], eye[1] + dir[1], eye[2] + dir[2]], up);
				multiplyMat4(this._lightVP, this._lightProj, this._lightView);
				const nBias = (texels * 2 * Math.tan(angle + 0.025)) / tileSize;
				const bias = opts?.bias ?? 0.0001;
				writeTile(startTile, 'SpotShadowPass', bias, nBias, true);
			} else {
				const dir: Vec3 = [fu[o + 4]!, fu[o + 5]!, fu[o + 6]!];
				const up: Vec3 = Math.abs(dir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
				const extent = opts?.extent ?? 12;
				const far = opts?.far ?? 60;
				const t = light.target ?? ZERO3;
				const back = far * 0.5;
				const camPos: Vec3 =
					light.target === undefined ? eye : [t[0] - dir[0] * back, t[1] - dir[1] * back, t[2] - dir[2] * back];
				orthoZeroToOne(this._lightProj, -extent, extent, -extent, extent, near, far);
				lookAtMat4(this._lightView, camPos, [camPos[0] + dir[0], camPos[1] + dir[1], camPos[2] + dir[2]], up);
				multiplyMat4(this._lightVP, this._lightProj, this._lightView);
				const nBias = (texels * 2 * extent) / tileSize;
				const bias = opts?.bias ?? this._shadowBias;
				writeTile(startTile, 'DirectionalShadowPass', bias, nBias, false);
			}
			nextTile += need;
		}

		const camWorld = cameraNode.worldMatrix;
		fu.set(this._viewProj, FRAME_LAYOUT.viewProj);
		fu[FRAME_LAYOUT.cameraPos] = camWorld[12]!;
		fu[FRAME_LAYOUT.cameraPos + 1] = camWorld[13]!;
		fu[FRAME_LAYOUT.cameraPos + 2] = camWorld[14]!;
		fu[FRAME_LAYOUT.lightCount] = lightCount;
		fu[FRAME_LAYOUT.ambientColor] = ambientR;
		fu[FRAME_LAYOUT.ambientColor + 1] = ambientG;
		fu[FRAME_LAYOUT.ambientColor + 2] = ambientB;
		fu[FRAME_LAYOUT.shadowBias] = firstShadowBias;
		fu[FRAME_LAYOUT.skyColor] = skyR;
		fu[FRAME_LAYOUT.skyColor + 1] = skyG;
		fu[FRAME_LAYOUT.skyColor + 2] = skyB;
		fu[FRAME_LAYOUT.shadowLight] = firstShadowLight;
		fu[FRAME_LAYOUT.groundColor] = groundR;
		fu[FRAME_LAYOUT.groundColor + 1] = groundG;
		fu[FRAME_LAYOUT.groundColor + 2] = groundB;
		fu[FRAME_LAYOUT.shadowFilter] = this.shadowType === 'basic' ? 0 : this.shadowType === 'pcf-soft' ? 2 : 1;
		fu[FRAME_LAYOUT.shadowParams] = 1 / this._shadowAtlasW;
		fu[FRAME_LAYOUT.shadowParams + 1] = 1 / this._shadowAtlasH;
		fu[FRAME_LAYOUT.shadowParams + 2] = tilePasses.length;
		fu[FRAME_LAYOUT.shadowParams + 3] = 0;

		// Deform skinned / morphed meshes once, before the shadow and main passes.
		const frame = ++this._frameNumber;
		for (let i = 0; i < meshes.length; i++) this._updateDeformedMesh(meshes[i]!.node, meshes[i]!.attachment);
		// Free the vertex buffers of deformed meshes that left the scene, were hidden or stopped deforming.
		if (this._deformedBuffers.size > 0) {
			for (const [node, d] of this._deformedBuffers) {
				if (d.frame === frame) continue;
				this.backend.destroyBuffer(d.vertexBuffer);
				this._deformedBuffers.delete(node);
			}
		}
		const deformed = this._deformedBuffers;

		let shadowDrawCalls = 0;
		const hasShadowLight = tilePasses.length > 0;
		if (hasShadowLight && this._shadowPipeline !== null) {
			for (let p = 0; p < tilePasses.length; p++) {
				const tp = tilePasses[p]!;
				const matOff = FRAME_LAYOUT.shadowMatrices + tp.tile * 16;
				fu.set(fu.subarray(matOff, matOff + 16), FRAME_LAYOUT.lightViewProj);
				this.backend.setFrameUniforms(fu, this._shadowMap);
				this.backend.beginPass({
					label: tp.label,
					kind: 'shadow',
					clearColor: [1, 1, 1, 1],
					depthTexture: this._shadowMap,
					viewport: tp.viewport,
					clearDepth: p === 0,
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
						const vBuf = deformed.get(entry.node)?.vertexBuffer ?? uploaded.vertexBuffer;
						const instBuf = entry.attachment.instances ? this._getOrCreateInstanceBuffer(entry.attachment.instances) : null;
						this.backend.bindGeometry(vBuf, uploaded.indexBuffer, uploaded.indexFormat, instBuf);
					}
					this.backend.drawIndexed(geom.indices.length, instanceCount);
					shadowDrawCalls += 1;
				}
				this.backend.endPass();
			}
			// Restore tile 0 matrix in lightViewProj for backward-compatible readers and upload final main-pass frame uniforms.
			fu.set(fu.subarray(FRAME_LAYOUT.shadowMatrices, FRAME_LAYOUT.shadowMatrices + 16), FRAME_LAYOUT.lightViewProj);
		}
		this.backend.setFrameUniforms(fu, this._shadowMap);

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
			const localBounds = deformed.get(entry.node)?.bounds ?? geom.bounds;
			if (instances) instancedBoundsAABB(this._worldAABB, localBounds, entry.node.worldMatrix, instances);
			else transformAABB(this._worldAABB, localBounds, entry.node.worldMatrix);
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
			if (this._effectiveAlphaMode(mat) === 'blend') transparentList.push(item);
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
				mu[6] = mat.ior ?? 1.5;
				mu[7] = mat.transmission ?? 0;
				mu[8] = mat.emissiveFactor?.[0] ?? 0;
				mu[9] = mat.emissiveFactor?.[1] ?? 0;
				mu[10] = mat.emissiveFactor?.[2] ?? 0;
				mu[11] = mat.alphaCutoff ?? 0.5;
				mu[12] = mat.specularColor?.[0] ?? 1;
				mu[13] = mat.specularColor?.[1] ?? 1;
				mu[14] = mat.specularColor?.[2] ?? 1;
				mu[15] = mat.shininess ?? 32;
				mu[16] = mat.sheenColor?.[0] ?? 1;
				mu[17] = mat.sheenColor?.[1] ?? 1;
				mu[18] = mat.sheenColor?.[2] ?? 1;
				mu[19] = mat.sheen ?? 0;
				mu[20] = mat.clearcoat ?? 0;
				mu[21] = mat.clearcoatRoughness ?? 0.1;
				mu[22] = mat.sheenRoughness ?? 0.5;
				mu[23] = mat.iridescence ?? 0;
				mu[24] = mat.toonSteps ?? 4;
				mu[25] = mat.rimStrength ?? 0;
				mu[26] = mat.iridescenceIOR ?? 1.3;
				mu[27] = 0;
				mu[28] = mat.customParams?.[0] ?? 0;
				mu[29] = mat.customParams?.[1] ?? 0;
				mu[30] = mat.customParams?.[2] ?? 0;
				mu[31] = mat.customParams?.[3] ?? 0;

				const baseTexRef = mat.baseColorTexture ? (_uploadedTextures.get(mat.baseColorTexture.value) ?? null) : null;
				const mrTexRef = mat.metallicRoughnessTexture ? (_uploadedTextures.get(mat.metallicRoughnessTexture.value) ?? null) : null;
				this.backend.setMaterialUniforms(mu, baseTexRef, mrTexRef);

				normalMatrixFromMat4(this._normalMat, item.node.worldMatrix);
				this.backend.setObjectUniforms(item.node.worldMatrix, this._normalMat);

				const geom = item.attachment.geometry.value;
				const uploaded = _uploadedGeometries.get(geom);
				if (uploaded) {
					const vBuf = deformed.get(item.node)?.vertexBuffer ?? uploaded.vertexBuffer;
					const instBuf = item.attachment.instances ? this._getOrCreateInstanceBuffer(item.attachment.instances) : null;
					this.backend.bindGeometry(vBuf, uploaded.indexBuffer, uploaded.indexFormat, instBuf);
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
		for (const d of this._deformedBuffers.values()) this.backend.destroyBuffer(d.vertexBuffer);
		this._pipelineCache.clear();
		this._instanceBuffers.clear();
		this._deformedBuffers.clear();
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
