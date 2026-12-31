import { MATERIAL_FIELDS, SHAPES, type Ability, type AttachmentSpec, type Edit, type Mutation, type NodePatch, type NodeSpec, type SceneEndpoint } from '@ather3d/devtools-bridge/protocol';
import { searchApi } from './api.ts';
import { validate, type JsonSchema } from './jsonschema.ts';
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

const str = (...of: string[]): JsonSchema => ({ type: 'string', enum: of });
const bool: JsonSchema = { type: 'boolean' };
const points = (size: number): JsonSchema => ({ type: 'array', items: { type: 'array', items: num, minItems: size, maxItems: size }, maxItems: 10_000 });

/** One shape for all primitives, to keep the tool list short: the bridge checks what each takes. */
export const geometrySchema: JsonSchema = {
	type: 'object',
	description: `A new geometry. box: size; sphere: radius, widthSegments, heightSegments; ${Object.entries(SHAPES).map(([k, v]) => `${k}: ${Object.keys(v).join(', ')}`).join('; ')}; lathe: points [radius, height], segments, arc; tube: path, radius, radialSegments, closed; extrude: outline, depth, holes, bevel; join, cut (out of the first) and common: of, closed solids. Planes, discs and extrusions face +Z, the round ones stand along Y.`,
	properties: {
		primitive: str('box', 'sphere', ...Object.keys(SHAPES), 'lathe', 'tube', 'extrude', 'join', 'cut', 'common'),
		label: { type: 'string' },
		...Object.fromEntries(['size', 'radius', ...new Set(Object.values(SHAPES).flatMap((v) => Object.entries(v).flatMap(([k, d]) => (typeof d === 'number' && k !== 'radius' ? [k] : [])))), 'arc', 'depth', 'bevel'].map((k) => [k, { ...(/egments/.test(k) ? { type: 'integer', minimum: 1, maximum: 4096 } : { type: 'number', minimum: 0 }) }])),
		openEnded: bool,
		closed: bool,
		points: points(2),
		path: points(3),
		outline: points(2),
		holes: { type: 'array', items: points(2) },
		of: {
			type: 'array',
			minItems: 2,
			maxItems: 256,
			items: {
				anyOf: [
					{ type: 'string', description: 'geometry id' },
					{ type: 'object', properties: { geometry: { type: 'string' }, position: vec3, quaternion: quat, scale: vec3 }, required: ['geometry'], additionalProperties: false },
					{ type: 'object', properties: { node: nodeId }, required: ['node'], additionalProperties: false, description: 'its mesh, where it is now' },
				],
			},
		},
	},
	required: ['primitive'],
	additionalProperties: false,
};
const geometryRef: JsonSchema = { anyOf: [{ type: 'string', description: 'Existing geometry resource id' }, geometrySchema] };
const color3: JsonSchema = { ...vec3, description: 'linear RGB' };
export const materialSchema: JsonSchema = {
	type: 'object',
	description: "Clearcoat, sheen, transmission (glass), iridescence and anisotropy need shading 'physical'",
	properties: {
		label: { type: 'string' },
		...Object.fromEntries(
			Object.entries(MATERIAL_FIELDS).map(([k, takes]: [string, string | readonly (string | number)[]]): [string, JsonSchema] => [
				k,
				takes === 'rgba' ? rgba : takes === 'rgb' ? color3 : takes === 'boolean' ? bool : typeof takes[0] === 'string' ? str(...(takes as string[])) : { type: 'number', minimum: Number(takes[0]), maximum: Number(takes[1]) },
			]),
		),
	},
	additionalProperties: false,
};
const materialRef: JsonSchema = { anyOf: [{ type: 'string', description: 'Existing material resource id' }, materialSchema] };
export const bodySchema: JsonSchema = {
	type: 'object',
	description: "Makes the node a physics body, fitted to its mesh: 'moving' (default) falls, 'fixed' stays, 'driven' goes where its node is put. Default shape: ball for spheres, box for boxes, the triangles if fixed, else the tightest convex solid",
	properties: {
		kind: str('moving', 'fixed', 'driven'),
		shape: str('box', 'ball', 'cylinder', 'capsule', 'hull', 'mesh'),
		size: vec3,
		...Object.fromEntries(['mass', 'density', 'friction', 'bounce', 'drag', 'spinDrag'].map((k) => [k, { type: 'number', minimum: 0 }])),
		gravity: num,
		upright: bool,
		sensor: bool,
		velocity: vec3,
		spin: vec3,
	},
	additionalProperties: false,
};
const extras: JsonSchema = { type: 'object', description: 'Plain data kept with the node; extras.scripts [{ name, values }] are what ather3d/scripts runs' };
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
	properties: { name: { type: 'string', maxLength: 256 }, parent: nodeId, ...transformProps, attachment: attachmentSchema, body: bodySchema, extras },
	additionalProperties: false,
};
export const nodePatchSchema: JsonSchema = {
	type: 'object',
	properties: { parent: nodeId, ...transformProps, attachment: { anyOf: [attachmentSchema, { type: 'null' }] }, body: { anyOf: [bodySchema, { type: 'null' }] }, extras: { ...extras, type: ['object', 'null'] } },
	additionalProperties: false,
};

/** What the tool list shows of it: the rest is as in create_node, which each agent has read. It is checked in full. */
const briefPatchSchema: JsonSchema = {
	...nodePatchSchema,
	properties: { parent: nodeId, ...transformProps, attachment: { type: ['object', 'null'], description: 'Replaces the whole attachment; fields as in create_node' }, body: { type: ['object', 'null'], description: 'Replaces the whole body; fields as in create_node' }, extras: { ...extras, type: ['object', 'null'] } },
};

// ------------------------------------------------------------------ helpers

/** Whether the app's bridge can do this: an app may have an older one than this server. */
const can = async (ctx: ToolContext, what: Ability): Promise<boolean> => !ctx.endpoint.abilities || (await ctx.endpoint.abilities()).includes(what);
async function need(ctx: ToolContext, what: Ability): Promise<void> {
	if (!(await can(ctx, what))) throw new Error('the app has an older @ather3d/devtools-bridge, which can’t do this: update it to the version of this server');
}

/** For older bridges. Expands inline geometry/material definitions into create_* mutations in the same transaction. */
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

const label: JsonSchema = { type: 'string', maxLength: 256 };
const withId = (properties: Record<string, JsonSchema>, ...required: string[]): JsonSchema => ({ type: 'object', properties: { op: { type: 'string' }, id: nodeId, ...properties }, required, additionalProperties: false });
/** What each change takes, as text in the tool's description: its schema would repeat those of the other tools. */
const EDITS: Record<string, JsonSchema> = {
	create_node: withId({ spec: nodeSpecSchema }, 'spec'),
	update_node: withId({ patch: nodePatchSchema }, 'id', 'patch'),
	delete_node: withId({}, 'id'),
	create_geometry: withId({ label, geometry: geometrySchema }, 'geometry'),
	create_material: withId({ label, material: materialSchema }, 'material'),
	update_material: withId({ patch: materialSchema }, 'id', 'patch'),
	create_joint: withId({ joint: { type: 'object', required: ['a'] } }, 'joint'),
	delete_joint: withId({}, 'id'),
	update_view: { type: 'object', properties: { op: { type: 'string' }, patch: { type: 'object' } }, required: ['patch'], additionalProperties: false },
};
const checkEdit = (e: Record<string, unknown>, at: string): string[] => {
	const schema = EDITS[String(e['op'])];
	return schema ? validate(schema, e, at) : [`${at}.op: must be one of ${Object.keys(EDITS).join(', ')}`];
};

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
			'Automated checks: missing disposal (orphaned GPU handles, use-after-dispose), oversized textures, excessive draw calls, uninstanced duplicate meshes, colour-space mismatches (sRGB bytes in linear slots), missing BVHs on high-poly raycast targets, and scenes that occlusion culling or order-independent transparency would help.',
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
		description: 'Adds a node (group, mesh, instanced mesh, light or camera), which may be a physics body. Mesh geometry/material may be existing resource ids or inline definitions. One undoable transaction. For several changes, edit_scene makes them in one call.',
		inputSchema: { type: 'object', properties: { spec: nodeSpecSchema }, required: ['spec'], additionalProperties: false },
		annotations: rw(false),
		mutates: true,
		async handler(a, ctx) {
			if (await can(ctx, 'edit')) {
				const { nodes, ...result } = await ctx.endpoint.call('scene.apply', { label: 'create_node', inspect: true, mutations: [{ op: 'create_node', spec: a['spec'] as NodeSpec }] });
				return { ...result, node: nodes![0] };
			}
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
		description: 'Patches transform, visibility, layer mask, parent, attachment (mesh/light/camera parameters), physics body or extras of a node. One undoable transaction.',
		inputSchema: { type: 'object', properties: { id: nodeId, patch: briefPatchSchema }, required: ['id', 'patch'], additionalProperties: false },
		annotations: rw(false),
		mutates: true,
		async handler(a, ctx) {
			const problems = validate(nodePatchSchema, a['patch'], 'patch').slice(0, 20);
			if (problems.length) throw new Error(`invalid arguments: ${problems.join('; ')}`);
			if (await can(ctx, 'edit')) {
				const { nodes, ...result } = await ctx.endpoint.call('scene.apply', { label: 'update_node', inspect: true, mutations: [{ op: 'update_node', id: String(a['id']), patch: a['patch'] as NodePatch }] });
				return { ...result, node: nodes![0] };
			}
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
		name: 'edit_scene',
		title: 'Edit scene (many changes at once)',
		description:
			'Makes up to 2000 changes in ONE undoable transaction and one round trip; if one fails, none is made. Changes: {op:"create_node", id?, spec} and {op:"update_node", id, patch} (as in those tools, inline geometry and material included); {op:"delete_node", id}; {op:"create_geometry", id?, label?, geometry} and {op:"create_material", id?, label?, material}, to share one between nodes; {op:"update_material", id, patch}; {op:"create_joint", id?, joint:{a, b (null: the world), kind: ball|hinge|slide|fixed|rope|spring, at, to, axis, min, max, length, swings, damping, speed, strength, collide}} between bodies; {op:"delete_joint", id}; {op:"update_view", patch:{transparency:"sorted"|"any-order", occlusion:boolean|{triangles}, liveLight:{min,max,spacing?,sky?}|null}}. Choose ids yourself (a letter, then letters, digits, _ : -) to refer to what an earlier change made.',
		inputSchema: {
			type: 'object',
			properties: {
				edits: { type: 'array', minItems: 1, maxItems: 2000, items: { type: 'object', properties: { op: str('create_node', 'update_node', 'delete_node', 'create_geometry', 'create_material', 'update_material', 'create_joint', 'delete_joint', 'update_view') }, required: ['op'] } },
				label: { type: 'string', maxLength: 256 },
				measure: { type: 'boolean', description: 'also measure a frame before and after' },
			},
			required: ['edits'],
			additionalProperties: false,
		},
		annotations: rw(true),
		mutates: true,
		async handler(a, ctx) {
			await need(ctx, 'edit');
			const edits = a['edits'] as (Edit & Record<string, unknown>)[], problems = edits.flatMap((e, i) => checkEdit(e, `edits[${i}]`)).slice(0, 20);
			if (problems.length) return { ok: false, error: 'invalid edits: nothing was changed', problems };
			return ctx.endpoint.call('scene.apply', { mutations: edits, label: String(a['label'] ?? 'edit_scene'), ...(a['measure'] ? { measure: true } : {}) });
		},
	},
	{
		name: 'find_nodes',
		title: 'Find nodes',
		description: 'The nodes that match, briefly (id, name, kind, place, size, geometry, material, light, body): a fraction of ather3d://scene/graph on big scenes.',
		inputSchema: {
			type: 'object',
			properties: {
				name: { type: 'string', description: 'part of the name, in any case' },
				kind: str('group', 'mesh', 'light', 'camera', 'body'),
				under: { ...nodeId, description: 'only this node’s descendants' },
				near: { type: 'object', properties: { at: vec3, radius: { type: 'number', minimum: 0 } }, required: ['at', 'radius'], additionalProperties: false },
				limit: { type: 'integer', minimum: 1, maximum: 1000, default: 50 },
				skip: { type: 'integer', minimum: 0 },
			},
			additionalProperties: false,
		},
		annotations: ro,
		mutates: false,
		async handler(a, ctx) {
			await need(ctx, 'find');
			return ctx.endpoint.call('scene.find', a);
		},
	},
	{
		name: 'query_scene',
		title: 'Ask the scene (many questions at once)',
		description:
			'Answers a list of questions in one round trip, changing nothing: {kind:"ray", origin, direction, maxDistance?} (nearest mesh); {kind:"path", from, to, radius?, height?, step?, slope?} (shortest walk for someone of that size); {kind:"simulate", seconds?, gravity?, loose?, push?:[{node, impulse, at?}]} (where physics takes the bodies: meshes that are none stand still, or are passed through if loose); {kind:"reach", node, target, bones?, pole?} (how a limb bends to put its end there); {kind:"aim", node, target, axis?, max?}. With `edits` (as in edit_scene), it answers for the scene as it would be after them. The last three give poses, which `apply: true` puts on the nodes, as one undoable transaction.',
		inputSchema: {
			type: 'object',
			properties: {
				queries: { type: 'array', minItems: 1, maxItems: 1000, items: { type: 'object', properties: { kind: str('ray', 'path', 'simulate', 'reach', 'aim') }, required: ['kind'] } },
				edits: { type: 'array', maxItems: 2000, items: { type: 'object' } },
				apply: { type: 'boolean', default: false },
			},
			required: ['queries'],
			additionalProperties: false,
		},
		annotations: { ...ro, readOnlyHint: false, idempotentHint: false },
		mutates: false,
		async handler(a, ctx) {
			await need(ctx, 'query');
			const edits = (a['edits'] ?? []) as (Edit & Record<string, unknown>)[], problems = edits.flatMap((e, i) => checkEdit(e, `edits[${i}]`)).slice(0, 20);
			if (problems.length) return { ok: false, error: 'invalid edits', problems };
			if (a['apply'] && ctx.readOnly) return { ok: false, error: 'the server is --read-only: ask without apply' };
			if (a['apply'] && edits.length) return { ok: false, error: 'apply is for poses alone: make the edits with edit_scene first' };
			const results = await ctx.endpoint.call('scene.query', { queries: a['queries'] as never, mutations: edits });
			if (!a['apply']) return { results };
			const poses = results.flatMap((r) => ('poses' in r ? r.poses : []));
			return { results, applied: poses.length ? await ctx.endpoint.call('scene.apply', { label: 'query_scene', mutations: poses.map(({ id, position, quaternion }) => ({ op: 'update_node', id, patch: { position, quaternion } })) }) : null };
		},
	},
	{
		name: 'bake_light',
		title: 'Bake bounced light',
		description: 'Bakes the light that bounces between surfaces into light maps (ather3d/bake): soft, realistic indoor light that costs nothing each frame. Takes about a second for each million of texels × samples × bounces, at most maxSeconds. For what moves, add light probes. For light that must follow changes, use edit_scene update_view liveLight. One undoable transaction.',
		inputSchema: {
			type: 'object',
			properties: {
				texels: { type: 'number', exclusiveMinimum: 0, maximum: 256, default: 4, description: 'to a unit of the world' },
				samples: { type: 'integer', minimum: 1, maximum: 4096, default: 32 },
				bounces: { type: 'integer', minimum: 1, maximum: 16, default: 2 },
				size: { type: 'integer', minimum: 16, maximum: 8192, default: 1024, description: 'the light map’s largest side' },
				sky: { ...vec3, description: 'linear RGB that comes from where no mesh is' },
				direct: { type: 'boolean', description: 'bake direct light, too: then hide the lights' },
				probes: { type: 'object', properties: { min: vec3, max: vec3, spacing: { type: 'number', exclusiveMinimum: 0 } }, required: ['min', 'max', 'spacing'], additionalProperties: false },
				maxSeconds: { type: 'number', exclusiveMinimum: 0, maximum: 900, default: 60 },
			},
			additionalProperties: false,
		},
		annotations: rw(false),
		mutates: true,
		async handler(a, ctx) {
			await need(ctx, 'bake');
			return ctx.endpoint.call('scene.bake', a);
		},
	},
	{
		name: 'search_api',
		title: 'Search the engine API',
		description: 'Exact TypeScript declarations of ather3d that match, with their documentation, and tested example code for the engine’s features (physics, cars, cloth, crowds, audio, compute, baking, editor, …): use it before writing app code. Much shorter than ather3d://schema/api.',
		inputSchema: {
			type: 'object',
			properties: { query: { type: 'string', minLength: 1, maxLength: 256, description: 'names or words, e.g. "createCar wheel"' }, module: { type: 'string', description: 'only this one, e.g. "ather3d/physics"' }, limit: { type: 'integer', minimum: 1, maximum: 40, default: 8 } },
			required: ['query'],
			additionalProperties: false,
		},
		annotations: ro,
		mutates: false,
		handler: async (a) => searchApi(String(a['query']), a['module'] as string | undefined, (a['limit'] as number | undefined) ?? 8),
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
