import type { AttachmentSpec, Mutation, NodePatch, NodeSpec, SceneEndpoint } from '@ather3d/devtools-bridge/protocol';
import type { JsonSchema } from './jsonschema.ts';
import { compileMaterialGraph } from './materials.ts';
import { inspectAsset } from './assets.ts';

export interface ToolContext {
	readonly endpoint: SceneEndpoint;
	readonly signal: AbortSignal;
	readonly assetRoot: string;
	readonly readOnly: boolean;
}

export interface ToolDefinition {
	readonly name: string;
	readonly title: string;
	readonly description: string;
	readonly inputSchema: JsonSchema & { readonly type: 'object' };
	readonly annotations: { readonly readOnlyHint: boolean; readonly destructiveHint: boolean; readonly idempotentHint: boolean; readonly openWorldHint: false };
	/** Hidden (and rejected) on `--read-only` servers. */
	readonly mutates: boolean;
	handler(args: Record<string, unknown>, ctx: ToolContext): Promise<unknown>;
}

// ------------------------------------------------------------------ shared schemas

const num: JsonSchema = { type: 'number' };
export const vec3: JsonSchema = { type: 'array', items: num, minItems: 3, maxItems: 3 };
const quat: JsonSchema = { type: 'array', items: num, minItems: 4, maxItems: 4, description: 'Quaternion [x, y, z, w]' };
const rgba: JsonSchema = { type: 'array', items: { type: 'number', minimum: 0, maximum: 1 }, minItems: 4, maxItems: 4, description: 'Linear RGBA in [0, 1]' };
const nodeId: JsonSchema = { type: 'string', pattern: '^[A-Za-z][\\w:-]{0,63}$', description: 'Node id from ather3d://scene/graph (e.g. "root", "n3")' };
const layerMask: JsonSchema = { type: 'string', pattern: '^(0x[0-9a-fA-F]{1,16}|[0-9]{1,20})$', description: '64-bit layer mask as decimal or 0x-hex string' };

const geometryRef: JsonSchema = {
	oneOf: [
		{ type: 'string', description: 'Existing geometry resource id' },
		{ type: 'object', properties: { primitive: { const: 'box' }, size: { type: 'number', exclusiveMinimum: 0 }, label: { type: 'string' } }, required: ['primitive'], additionalProperties: false },
		{
			type: 'object',
			properties: { primitive: { const: 'sphere' }, radius: { type: 'number', exclusiveMinimum: 0 }, widthSegments: { type: 'integer', minimum: 3, maximum: 512 }, heightSegments: { type: 'integer', minimum: 2, maximum: 512 }, label: { type: 'string' } },
			required: ['primitive'],
			additionalProperties: false,
		},
	],
};
const materialProps = {
	baseColor: rgba,
	metallic: { type: 'number', minimum: 0, maximum: 1 },
	roughness: { type: 'number', minimum: 0, maximum: 1 },
	castsShadow: { type: 'boolean' },
} as const satisfies Record<string, JsonSchema>;
const materialRef: JsonSchema = {
	oneOf: [
		{ type: 'string', description: 'Existing material resource id' },
		{ type: 'object', properties: { ...materialProps, label: { type: 'string' } }, additionalProperties: false, description: 'Inline StandardPBR material (created in the same transaction)' },
	],
};
const nonNeg = { type: 'number', minimum: 0 };
const lightShadow = {
	type: 'object',
	description: 'shadow-map settings',
	properties: { bias: nonNeg, normalBias: nonNeg, intensity: { type: 'number', minimum: 0, maximum: 1 }, extent: nonNeg, near: nonNeg, far: nonNeg, mapSize: { type: 'integer', minimum: 16, maximum: 8192, description: "this light's shadow map size in texels (default: the renderer's shadowMapSize, halved when several lights cast shadows); used only if the app calls useShadowMapSizes()" } },
	additionalProperties: false,
};
const light = (kind: string, extra: Record<string, unknown>): Record<string, unknown> => ({
	type: 'object',
	properties: { kind: { const: kind }, color: vec3, intensity: nonNeg, ...extra },
	required: ['kind'],
	additionalProperties: false,
});
const instance: JsonSchema = { type: 'object', properties: { position: vec3, quaternion: quat, scale: vec3 }, required: ['position'], additionalProperties: false };

export const attachmentSchema: JsonSchema = {
	oneOf: [
		{
			type: 'object',
			properties: {
				kind: { const: 'mesh' },
				geometry: geometryRef,
				material: materialRef,
				castShadow: { type: 'boolean' },
				receiveShadow: { type: 'boolean' },
				instances: { type: 'array', items: instance, maxItems: 100_000, description: 'GPU instancing: one draw call for all instances' },
			},
			required: ['kind', 'geometry', 'material'],
			additionalProperties: false,
		},
		light('directional-light', { castShadow: { type: 'boolean' }, target: vec3, shadow: lightShadow }),
		light('point-light', { range: nonNeg, decay: nonNeg }),
		light('spot-light', {
			castShadow: { type: 'boolean' },
			target: vec3,
			angle: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: Math.PI / 2, description: 'cone half-angle (radians)' },
			penumbra: { type: 'number', minimum: 0, maximum: 1 },
			range: nonNeg,
			decay: nonNeg,
			shadow: lightShadow,
		}),
		{
			...light('rect-area-light', {
				width: { type: 'number', exclusiveMinimum: 0, description: 'along the node\'s X axis (default 10)' },
				height: { type: 'number', exclusiveMinimum: 0, description: 'along the node\'s Y axis (default 10)' },
				target: vec3,
				castShadow: { type: 'boolean', description: 'soft shadows, sharp where objects touch what they stand on (over everything in front of it; takes 2 of the renderer shadow-map tiles, 8 by default)' },
				shadow: lightShadow,
			}),
			description: 'a glowing rectangle (window, softbox, screen) shining from its -Z side, or toward target; intensity is its luminance',
		},
		light('ambient-light', {}),
		{ type: 'object', properties: { kind: { const: 'hemisphere-light' }, skyColor: vec3, groundColor: vec3, intensity: nonNeg }, required: ['kind'], additionalProperties: false },
		{
			type: 'object',
			properties: {
				kind: { const: 'light-probe' },
				sh: { type: 'array', items: { type: 'number' }, minItems: 27, maxItems: 27, description: 'RGB of 9 spherical-harmonic radiance coefficients (Three.js SphericalHarmonics3 order and scale); default uniform white' },
				intensity: nonNeg,
				radius: { type: 'number', exclusiveMinimum: 0, description: 'makes the probe local: it lights meshes within this distance of its node, in place of scene-wide probes' },
			},
			required: ['kind'],
			additionalProperties: false,
		},
		{
			type: 'object',
			description: 'local reflections; the app captures them with bakeReflectionProbes(), and until then the probe does nothing',
			properties: {
				kind: { const: 'reflection-probe' },
				size: { type: 'array', items: { type: 'number', exclusiveMinimum: 0 }, minItems: 3, maxItems: 3, description: 'box size in world units, centered on the node: where the probe applies, and the walls reflections are projected onto' },
				blend: { ...nonNeg, description: 'fade-out distance past the box (default 1)' },
				intensity: nonNeg,
				live: { type: 'boolean', description: 'capture it again every frame, so its reflections follow the scene (costly: six scene renders a frame)' },
			},
			required: ['kind', 'size'],
			additionalProperties: false,
		},
		{
			type: 'object',
			properties: { kind: { const: 'camera' }, fovDeg: { type: 'number', exclusiveMinimum: 0, maximum: 179 }, near: { type: 'number', exclusiveMinimum: 0 }, far: { type: 'number', exclusiveMinimum: 0 }, reverseZ: { type: 'boolean' } },
			required: ['kind'],
			additionalProperties: false,
		},
	],
};

const transformProps = { position: vec3, quaternion: quat, scale: vec3, visible: { type: 'boolean' }, layerMask } as const satisfies Record<string, JsonSchema>;

export const nodeSpecSchema: JsonSchema = {
	type: 'object',
	properties: { name: { type: 'string', maxLength: 256 }, parent: nodeId, ...transformProps, attachment: attachmentSchema },
	additionalProperties: false,
};
export const nodePatchSchema: JsonSchema = {
	type: 'object',
	properties: { parent: nodeId, ...transformProps, attachment: { anyOf: [attachmentSchema, { type: 'null' }] } },
	additionalProperties: false,
};

// ------------------------------------------------------------------ helpers

/** Expands inline geometry/material definitions into create_* mutations in the same transaction. */
async function expandAttachment(raw: unknown, pre: Mutation[], seq: { next: number }): Promise<AttachmentSpec | null | undefined> {
	if (raw === undefined || raw === null) return raw as null | undefined;
	const a = raw as Record<string, unknown>;
	if (a['kind'] !== 'mesh') return a as unknown as AttachmentSpec;
	const out: Record<string, unknown> = { ...a };
	const g = a['geometry'];
	if (typeof g === 'object' && g !== null) {
		const { label, ...geometry } = g as Record<string, unknown>;
		const id = `dv${seq.next++}`;
		pre.push({ op: 'create_geometry', id, label: String(label ?? `${String(geometry['primitive'])}-${id}`), geometry: geometry as never });
		out['geometry'] = id;
	}
	const m = a['material'];
	if (typeof m === 'object' && m !== null) {
		const { label, ...material } = m as Record<string, unknown>;
		const id = `dv${seq.next++}`;
		pre.push({ op: 'create_material', id, label: String(label ?? `material-${id}`), material: material as never });
		out['material'] = id;
	}
	return out as unknown as AttachmentSpec;
}

const ro = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const rw = (destructive: boolean) => ({ readOnlyHint: false, destructiveHint: destructive, idempotentHint: false, openWorldHint: false }) as const;

// ------------------------------------------------------------------ tools

export const TOOLS: readonly ToolDefinition[] = [
	{
		name: 'inspect_node',
		title: 'Inspect scene node',
		description: 'Transforms (local + world matrices), bounds, material parameters + shader-graph uniforms, geometry attributes and BVH status for one node.',
		inputSchema: { type: 'object', properties: { id: nodeId }, required: ['id'], additionalProperties: false },
		annotations: ro,
		mutates: false,
		handler: (a, ctx) => ctx.endpoint.call('scene.inspect', { id: String(a['id']) }),
	},
	{
		name: 'audit_scene',
		title: 'Audit scene',
		description:
			'Automated checks: missing disposal (orphaned GPU handles, use-after-dispose), oversized textures, excessive draw calls, uninstanced duplicate meshes, colour-space mismatches (sRGB bytes in linear slots) and missing BVHs on high-poly raycast targets.',
		inputSchema: {
			type: 'object',
			properties: {
				maxDrawCalls: { type: 'integer', minimum: 1, default: 300 },
				maxTextureSize: { type: 'integer', minimum: 1, default: 4096 },
				duplicateThreshold: { type: 'integer', minimum: 2, default: 16 },
				highPolyTriangles: { type: 'integer', minimum: 1, default: 10000 },
			},
			additionalProperties: false,
		},
		annotations: ro,
		mutates: false,
		handler: (a, ctx) => ctx.endpoint.call('scene.audit', a),
	},
	{
		name: 'export_diff',
		title: 'Export session code diff',
		description: 'Every live mutation of this session as (1) the transaction log and (2) a unified diff of deterministic scene-as-code TypeScript (before → after), ready to paste back into source.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
		annotations: ro,
		mutates: false,
		handler: (_a, ctx) => ctx.endpoint.call('session.diff', {}),
	},
	{
		name: 'create_node',
		title: 'Create node',
		description: 'Adds a node (group, mesh, instanced mesh, directional light or camera). Mesh geometry/material may be existing resource ids or inline definitions. One undoable transaction.',
		inputSchema: { type: 'object', properties: { spec: nodeSpecSchema }, required: ['spec'], additionalProperties: false },
		annotations: rw(false),
		mutates: true,
		async handler(a, ctx) {
			const snapshot = await ctx.endpoint.call('scene.snapshot', {});
			const seq = { next: snapshot.nextResourceSeq };
			const pre: Mutation[] = [];
			const spec = { ...(a['spec'] as Record<string, unknown>) };
			const attachment = await expandAttachment(spec['attachment'], pre, seq);
			if (attachment) spec['attachment'] = attachment;
			const id = `n${snapshot.nextNodeSeq}`;
			const result = await ctx.endpoint.call('scene.apply', { label: 'create_node', mutations: [...pre, { op: 'create_node', id, spec: spec as NodeSpec }] });
			return { ...result, node: await ctx.endpoint.call('scene.inspect', { id }) };
		},
	},
	{
		name: 'update_node',
		title: 'Update node',
		description: 'Patches transform, visibility, layer mask, parent or attachment (mesh/light/camera parameters) of a node. One undoable transaction.',
		inputSchema: { type: 'object', properties: { id: nodeId, patch: nodePatchSchema }, required: ['id', 'patch'], additionalProperties: false },
		annotations: rw(false),
		mutates: true,
		async handler(a, ctx) {
			const snapshot = await ctx.endpoint.call('scene.snapshot', {});
			const pre: Mutation[] = [];
			const patch = { ...(a['patch'] as Record<string, unknown>) };
			if ('attachment' in patch) patch['attachment'] = await expandAttachment(patch['attachment'], pre, { next: snapshot.nextResourceSeq });
			const id = String(a['id']);
			const result = await ctx.endpoint.call('scene.apply', { label: 'update_node', mutations: [...pre, { op: 'update_node', id, patch: patch as NodePatch }] });
			return { ...result, node: await ctx.endpoint.call('scene.inspect', { id }) };
		},
	},
	{
		name: 'delete_node',
		title: 'Delete node',
		description: 'Detaches a node and its subtree from the scene (GPU resources are kept so `undo` restores it exactly).',
		inputSchema: { type: 'object', properties: { id: nodeId }, required: ['id'], additionalProperties: false },
		annotations: rw(true),
		mutates: true,
		handler: (a, ctx) => ctx.endpoint.call('scene.apply', { label: 'delete_node', mutations: [{ op: 'delete_node', id: String(a['id']) }] }),
	},
	{
		name: 'undo',
		title: 'Undo last transaction',
		description: 'Rolls back the most recent MCP mutation or execute_codemode run in one step.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
		annotations: rw(true),
		mutates: true,
		handler: (_a, ctx) => ctx.endpoint.call('history.undo', {}),
	},
	{
		name: 'redo',
		title: 'Redo transaction',
		description: 'Re-applies the most recently undone transaction.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
		annotations: rw(false),
		mutates: true,
		handler: (_a, ctx) => ctx.endpoint.call('history.redo', {}),
	},
	{
		name: 'raycast_query',
		title: 'BVH raycast',
		description: 'Closest-hit, BVH-accelerated raycast against the live scene: distance, world point, interpolated world normal, UV (when the mesh has UVs), barycentrics, node id and instance index.',
		inputSchema: {
			type: 'object',
			properties: { origin: vec3, direction: vec3, maxDistance: { type: 'number', exclusiveMinimum: 0 }, layerMask },
			required: ['origin', 'direction'],
			additionalProperties: false,
		},
		annotations: ro,
		mutates: false,
		handler: (a, ctx) => ctx.endpoint.call('scene.raycast', a as never),
	},
	{
		name: 'compile_material_graph',
		title: 'Compile material graph',
		description:
			'Validates an ather3d/shading MaterialGraph AST ({ label, baseColor: vec4f node, metallic: f32 node, roughness: f32 node, receiveShadows }) where nodes are {op:"const",type,value} | {op:"uniform",type,name,defaultValue} | {op:"add"|"sub"|"mul",type,left,right} | {op:"clamp",type,value,min,max}; returns WGSL + GLSL 300 es and diagnostics.',
		inputSchema: { type: 'object', properties: { graph: { type: 'object', description: 'MaterialGraph JSON' } }, required: ['graph'], additionalProperties: false },
		annotations: ro,
		mutates: false,
		handler: async (a) => compileMaterialGraph(a['graph']),
	},
	{
		name: 'inspect_asset',
		title: 'Inspect glTF/GLB asset',
		description: 'Parses glTF 2.0 / GLB metadata (meshes, primitives, vertex/triangle counts, image sizes, extensions, animations) without loading it into a viewport. Paths are resolved inside the server asset root.',
		inputSchema: { type: 'object', properties: { path: { type: 'string', minLength: 1, maxLength: 4096 } }, required: ['path'], additionalProperties: false },
		annotations: ro,
		mutates: false,
		handler: (a, ctx) => inspectAsset(ctx.assetRoot, String(a['path'])),
	},
];
