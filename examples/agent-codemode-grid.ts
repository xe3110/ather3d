/// <reference types="node" />
/**
 * End-to-end: an AI agent drives `@ather3d/mcp` over real MCP JSON-RPC messages to
 *   1. read the CodeMode SDK from the tool list (what the LLM sees in its prompt),
 *   2. dry-run a naive 100-mesh grid and notice the draw-call cost,
 *   3. dry-run + apply an instanced version (one transaction, one draw call per pass),
 *   4. audit the live scene, and
 *   5. export a paste-ready code diff.
 *
 * Run: `npm run example:agent`. Uses the headless demo scene, so no browser is needed;
 * against a real app the same calls go through the WebSocket devtools bridge.
 */
import { createLocalEndpoint } from '@ather3d/devtools-bridge';
import type { AuditReport, DiffExport } from '@ather3d/devtools-bridge/protocol';
import type { CodeModeResult } from '@ather3d/codemode';
import { McpServer, createDemoSession } from '@ather3d/mcp';

/** What the agent would write on its first attempt. */
export const NAIVE_SCRIPT = `const box = assets.box(0.8, 'GridCube');
const material = assets.pbr({ label: 'GridPBR', baseColor: ather.color('#e8553b'), metallic: 0.1, roughness: 0.5 });
for (const position of ather.grid(10, 10, 1.6)) {
  scene.create({ name: 'Cube', position, mesh: { geometry: box, material } });
}
const before = audit.baseline();
const after = audit.estimate();
return {
  drawCalls: { before: before.drawCalls + before.shadowDrawCalls, after: after.drawCalls + after.shadowDrawCalls },
  duplicateGroups: audit.duplicates().map((d) => d.nodes.length),
};`;

/** The revision after seeing the dry-run estimate: one instanced mesh. */
export const INSTANCED_SCRIPT = `const box = assets.box(0.8, 'GridCube');
const material = assets.pbr({ label: 'GridPBR', baseColor: ather.color('#e8553b'), metallic: 0.1, roughness: 0.5 });
const group = scene.create({ name: 'CubeGrid', position: [0, 0.4, 0] });
const instances: Instance[] = ather.grid(10, 10, 1.6).map((position) => ({ position }));
const grid = scene.create({ name: 'CubeGridInstances', parent: group, mesh: { geometry: box, material, instances } });
const before = audit.baseline();
const after = audit.estimate();
console.log(\`draw calls/frame \${before.drawCalls + before.shadowDrawCalls} -> \${after.drawCalls + after.shadowDrawCalls}\`);
return { node: grid.id, instances: grid.mesh?.instanceCount ?? 0, triangles: after.triangles };`;

export interface AgentRunSummary {
	readonly toolNames: readonly string[];
	readonly sdkInPrompt: boolean;
	readonly naive: CodeModeResult;
	readonly instancedDryRun: CodeModeResult;
	readonly applied: CodeModeResult;
	readonly audit: AuditReport;
	readonly diff: DiffExport;
}

export async function runAgentCodeModeGrid(log: (line: string) => void = () => {}): Promise<AgentRunSummary> {
	const session = await createDemoSession();
	const server = new McpServer({ endpoint: createLocalEndpoint(session, 'headless demo scene'), enableCodeMode: true });
	let seq = 0;
	const rpc = async (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> => {
		const res = await server.handle({ jsonrpc: '2.0', id: ++seq, method, params });
		if (!res || Array.isArray(res) || 'error' in res) throw new Error(`${method} failed: ${JSON.stringify(res)}`);
		return res.result as Record<string, unknown>;
	};
	const call = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
		const r = (await rpc('tools/call', { name, arguments: args })) as { structuredContent: T; isError: boolean };
		return r.structuredContent;
	};

	await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'example-agent', version: '1.0.0' } });
	await server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' });
	const { tools } = (await rpc('tools/list')) as { tools: Array<{ name: string; description: string }> };
	const codemode = tools.find((t) => t.name === 'execute_codemode');
	log(`tools: ${tools.map((t) => t.name).join(', ')}`);
	log(`execute_codemode description carries the SDK stub: ${codemode?.description.length ?? 0} chars`);

	const naive = await call<CodeModeResult>('execute_codemode', { code: NAIVE_SCRIPT, dryRun: true });
	log(`\n[dry run · naive] ok=${naive.ok} ${JSON.stringify(naive.result)} (mutations=${naive.diff.mutations.length + (naive.diff.omitted ?? 0)}, typechecked=${naive.typechecked})`);

	const instancedDryRun = await call<CodeModeResult>('execute_codemode', { code: INSTANCED_SCRIPT, dryRun: true });
	log(`[dry run · instanced] ok=${instancedDryRun.ok} ${JSON.stringify(instancedDryRun.result)} drawCallDelta=${instancedDryRun.metrics.drawCallDelta} gpuMemoryDelta≈${instancedDryRun.metrics.gpuMemoryDelta} B`);

	const applied = await call<CodeModeResult>('execute_codemode', { code: INSTANCED_SCRIPT });
	log(`[apply] ok=${applied.ok} tx=${applied.diff.transactionId} drawCallDelta=${applied.metrics.drawCallDelta} (${applied.metrics.source}) logs=${JSON.stringify(applied.logs.map((l) => l.message))}`);

	const audit = await call<AuditReport>('audit_scene', {});
	log(`[audit] ok=${audit.ok} summary=${JSON.stringify(audit.summary)} findings=${audit.findings.map((f) => f.check).join(', ') || 'none'}`);

	const diff = await call<DiffExport>('export_diff', {});
	log(`\n[export_diff]\n${diff.unifiedDiff}`);
	session.dispose();
	return { toolNames: tools.map((t) => t.name), sdkInPrompt: Boolean(codemode?.description.includes('declare const scene: SceneApi')), naive, instancedDryRun, applied, audit, diff };
}

if (process.argv[1] && /agent-codemode-grid\.(ts|mjs|js)$/.test(process.argv[1])) {
	runAgentCodeModeGrid((line) => console.log(line)).catch((e: unknown) => {
		console.error(e);
		process.exit(1);
	});
}
