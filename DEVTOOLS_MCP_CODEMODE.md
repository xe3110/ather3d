# ather3d Agent Devtools: `@ather3d/mcp`, `@ather3d/codemode` and `@ather3d/devtools-bridge`

Three companion packages let AI agents and scripts inspect, profile and change a live `ather3d` scene. They add **no bytes, no runtime cost and no dependencies to the core engine**. `scripts/check-isolation.mjs` checks this on every `npm test` run.

| Package | Runs in | Role |
| --- | --- | --- |
| `@ather3d/devtools-bridge` | Browser or Node (dev only) | Wraps a live `SceneGraph` with stable ids, snapshots, atomic transactions, undo/redo, audits, raycasts, instrumentation and scene-as-code diffs. Connects out to the MCP server over WebSocket. |
| `@ather3d/mcp` | Node ≥ 22.13 | MCP server with stdio and Streamable HTTP transports. Exposes resources and tools and hosts the WebSocket hub the bridge dials into. |
| `@ather3d/codemode` | Node ≥ 22.13 | `execute_codemode`: runs one TypeScript/JavaScript script in a sandboxed, permission-restricted process against a typed scene API. Returns `{ ok, result, logs, diff, metrics, errors }`. |

> **Naming:** the core engine is published from the repo root as **`ather3d`**. The spec calls it `@ather3d/core`; it keeps its existing name so the published subpaths (`ather3d/core`, `ather3d/math`, …) and the audit documents stay valid. Companion packages declare the engine as a **peerDependency** with a caret range: on `0.x` a caret pins the minor version, so raise the range with each engine minor release. `npm run check:packages` fails when a range doesn't accept the version being published.

---

## 1. Monorepo layout

```text
ather3d/                          ← core engine ("@ather3d/core"), zero runtime deps, sideEffects:false
├── package.json                  exports: . ./math ./core ./hal ./shading ./spatial ./renderer ./controls ./gltf ./interop-three
├── tsconfig.json                 core program: types: [] → core cannot even type-check Node APIs
├── src/…                         engine (never imports packages/ or node:*)
├── packages/
│   ├── tsconfig.json             companion program (extends root, adds @types/node)
│   ├── devtools-bridge/          @ather3d/devtools-bridge   peer: ather3d
│   │   ├── package.json          exports: "." · "./protocol" → dist/src/*.js (+ .d.ts)
│   │   └── src/ protocol.ts · session.ts · codegen.ts · index.ts
│   │       └── loaded on demand: shapes.ts · solids.ts · models.ts · physics.ts · nav.ts · ik.ts · view.ts · light.ts
│   ├── codemode/                 @ather3d/codemode          peer: @ather3d/devtools-bridge (types), typescript (optional)
│   │   ├── package.json          exports: "." → dist/src/index.js · "./sdk.d.ts" ./generated/sdk.d.ts
│   │   ├── src/ sdk-types.ts · prelude.ts · child.ts · runner.ts · typecheck.ts · index.ts
│   │   └── generated/ sdk.d.ts · sdk.ts          (from sdk-types.ts by scripts/generate.mjs)
│   └── mcp/                      @ather3d/mcp               peer: ather3d, @ather3d/devtools-bridge, @ather3d/codemode (optional)
│       ├── package.json          bin: ather3d-mcp → bin/ather3d-mcp.js (starts dist/src/cli.js) · exports: "." · "./api-schema.json"
│       ├── src/ server.ts · tools.ts · api.ts · jsonschema.ts · ws.ts · materials.ts · assets.ts · demo.ts · cli.ts
│       │   └── transports/ stdio.ts · http.ts
│       ├── generated/ api-schema.json · api-schema.ts   (tsc --emitDeclarationOnly over src/)
│       └── test/ companions.test.ts · abilities.test.ts
├── examples/agent-codemode-grid.ts   end-to-end agent run (§6)
├── examples/recipes.ts              type-checked examples that search_api hands out
├── examples/devtools-dev-only.ts     the import.meta.env.DEV opt-in pattern
└── scripts/ generate.mjs · check-isolation.mjs · check-independence.mjs
```

Dependency direction is one-way: `mcp → codemode → bridge(protocol types) → ather3d`. Nothing points back into core.

### Isolation guarantees (checked by `npm run check:isolation`)
1. `src/` imports no `@ather3d/*`, no `packages/` path and no `node:*` built-in.
2. The core `package.json` has zero runtime dependencies and lists no `@ather3d/*` package.
3. Every companion lists `ather3d` / `@ather3d/*` **only** in `peerDependencies` and declares `"sideEffects": false`.
4. The bridge imports no `node:*` module and no server package, so it is browser-safe.
5. The core example bundle contains no devtools code (75.5 KiB minified, up front).
6. An app that opts in behind `import.meta.env.DEV` ships **zero bridge bytes** when DEV is false: 101.3 KiB vs 333.8 KiB with DEV true, both minified and with everything the bridge can load on demand counted. The DEV=true build is a control that proves the marker scan really detects the bridge.

```ts
// examples/devtools-dev-only.ts
if (import.meta.env.DEV) {
  const { connectDevtools } = await import('@ather3d/devtools-bridge');
  connectDevtools({ scene, renderer, appName: 'my-app', url: 'ws://127.0.0.1:7357' });
}
```

**One core change was required.** `MeshAttachment.instances?: Float32Array` adds GPU instancing: one `drawIndexed(count, instanceCount)` call per pass (instanced points and wide lines too, from a copy of their geometry with each quad's corners as vertices). The renderer culls instanced meshes with union bounds, and the raycaster reports `instanceIndex`. Two small helpers support it, `composeInstanceMatrices()` and `instanceCountOf()`, plus a read-only `Raycaster.hasBVH()`. This is an engine feature, not devtools code. Without it the "100 instanced cubes" scenario and the uninstanced-duplicates audit would be meaningless. The minified core example bundle grew from 23.10 KB to 24.17 KB (+0.38 KB gzipped). It reached 36.01 KB after the browser backends and texture support were added in v0.2 and 40.97 KB with the additional shading models (unused ones are tree-shaken out). It reached 46.13 KB with multiple light kinds and reached 49.76 KB with the shadow atlas and point-light shadows, reached 51.75 KB with support for skinned and morphed meshes, reached 55.85 KB with normal, occlusion and emissive maps, reached 56.74 KB with GPU mesh deformation, reached 57.12 KB with compressed textures and node-aimed lights, reached 63.40 KB with 17-slot material texture binding, `TEXCOORD_1` and `KHR_texture_transform` support, reached 59.41 KB after the physical model took its own texture slots and uniform packing, reached 60.31 KB with VSM shadow support in the backends, reached 62.85 KB with alpha, separate roughness/metalness and Phong specular maps, reached 63.03 KB with `TEXCOORD_2`/`TEXCOORD_3` and the camera basis for matcaps, reached 63.61 KB with cube textures and cube render-target passes in the backends, reached 66.51 KB with shadows that follow alpha-tested and displaced silhouettes, reached 68.55 KB with `scene.background` colors, both-face shadows for double-sided meshes, anisotropic filtering and the material options for object-space normal maps and Three.js env blending, and reached 71.25 KB with back-face normals, mirrored meshes, on-demand loading of the map code, light and reflection probes, and refiltering prefiltered environments after a device loss, then 71.45 KB with materials that draw on top (`depthTest`, `depthWrite`), 71.9 KB with orthographic cameras and hidden materials, 72.85 KB with vertex colors, 74.12 KB with lines, points and sprites, 75.48 KB with their shadows and wide lines, and 76.01 KB with dashed lines and one-call instanced points and wide lines. `prefilterEnvironment()`, `decodeRGBE()`, and the matcap and toon gradient-map shaders ship only with apps that use them. Bump, displacement, light and environment map shader code loads on demand, the first time a material uses one of those maps, so apps that don't use them never load it. The benchmark tables in `ATHER3D_ARCHITECTURE.md` and `IMPLEMENTATION_REPORT.md` show the current figures.

---

## 2. Protocol contracts

All wire types live in [`packages/devtools-bridge/src/protocol.ts`](packages/devtools-bridge/src/protocol.ts). Apart from `BRIDGE_PROTOCOL_VERSION` and a small error class, the module is type-only.

- **Mutations:** `create_geometry | create_material | update_material | create_node | update_node | delete_node | create_joint | delete_joint | update_view`. This one vocabulary is used by MCP tools, by CodeMode diffs, by undo/redo and by `export_diff`.
- **Snapshots:**
  - `SceneSnapshot` with `NodeSnapshot` and `ResourceSnapshot`. Ids are stable strings (`root`, `n1`, `r3`, `dv1`).
  - Layer masks are hex strings, because JSON has no bigint.
  - `nextNodeSeq` / `nextResourceSeq` let a sandbox pre-allocate ids deterministically.
- **Reports:** `SceneStats`, `MemoryReport`, `AuditReport`, `NodeInspection`, `RaycastResult`, `ApplyResult`, `HistoryResult` and `DiffExport`.
- **Bridge RPC:**
  - `BridgeMethods` maps each method (`scene.snapshot`, `scene.apply`, `history.undo`, …) to typed `params` and `result`.
  - `ServerToBridge` / `BridgeToServer` are the WebSocket frames: `hello`, `request`, and `response` (ok or error).
- **Abilities:** the bridge's `hello` lists what it can do (`edit`, `slim`, `find`, `query`, `bake`). A newer server keeps working with an older bridge: `create_node`, `update_node` and scripts still run, and newer tools say what to update.
- **`SceneEndpoint`:** `call(method, params)` is implemented by `createLocalEndpoint(session)` (in-process) and by `BridgeHub` (WebSocket), so tools never know which one they are talking to.
- **MCP tool schemas:** JSON Schema objects in [`packages/mcp/src/tools.ts`](packages/mcp/src/tools.ts). They are validated server-side by a small draft-2020-12 subset validator (`jsonschema.ts`) instead of adding a Zod dependency.
- **CodeMode context:** [`packages/codemode/src/sdk-types.ts`](packages/codemode/src/sdk-types.ts) is the single source for both the LLM stub and the in-sandbox implementation. `prelude.ts` is type-checked against `CodeModeGlobals`.

**Transactions.**
- Each tool call or CodeMode run is one transaction.
- If any mutation in a batch fails, the already-applied ones are rolled back and the error names the failing index.
- Deletes *detach* rather than dispose, and devtools holds an extra reference on any replaced handle. Undo therefore restores the exact same objects and GPU handles.
- `scene.query` makes its trial edits without touching the GPU, the app's physics or the renderer, and takes them back before it returns, so it is allowed on read-only sessions.
- Those held references are released when the session is disposed. Until then the memory report lists them under `devtoolsRetained`, separate from real orphans.

---

## 3. `@ather3d/mcp`

```bash
npx @ather3d/mcp [--transport stdio|http] [--port 3333] [--ws-port 7357] [--enable-codemode] [--read-only]
                 [--scene bridge|demo] [--asset-root <dir>] [--allow-origin <origin>]
# in this repo:  npm run mcp -- --scene demo --enable-codemode
```

**MCP client registration (stdio):**

```json
{ "mcpServers": { "ather3d": { "command": "npx", "args": ["@ather3d/mcp", "--enable-codemode"] } } }
```

**Transports.**
- **stdio:** newline-delimited JSON-RPC. Logs go only to stderr. Requests run concurrently, so `notifications/cancelled` can abort a running script.
- **Streamable HTTP:** a single `POST /mcp` endpoint returning JSON, or a one-shot SSE response when the client accepts only `text/event-stream`.
  - Sessions use `Mcp-Session-Id`. An unknown session gets 404; `DELETE` ends a session.
  - `MCP-Protocol-Version` is validated. `GET` returns 405 because the server never initiates a stream.
- **Protocol versions:** `2025-11-25`, `2025-06-18`, `2025-03-26` and `2024-11-05`. The server answers with the client's version when it supports it.

**Resources**

| URI | Content |
| --- | --- |
| `ather3d://schema/api` | Version-exact `.d.ts` per export subpath, emitted by `tsc` from `src/` (`npm run generate`; staleness is checked by the tests) |
| `ather3d://schema/modules` | A short index: what each module exports, and the examples |
| `ather3d://schema/api/{module}` | One module's `.d.ts` and examples, such as `ather3d://schema/api/physics` |
| `ather3d://scene/graph` | `SceneSnapshot`: hierarchy, transforms, world bounds, visibility, layers, attachments, resources |
| `ather3d://scene/memory` | `MemoryReport`: ref-counts, geometries, materials, textures, orphaned handles, devtools-retained handles, estimated VRAM |
| `ather3d://scene/stats` | `SceneStats`: frame time, draw calls, triangles, shader compilations (since attach), BVH query timings, backend |
| `ather3d://codemode/sdk.d.ts` | The CodeMode stub (only with `--enable-codemode`) |

**Tools.** Mutating tools are hidden and rejected on `--read-only` servers.

| Tool | Notes |
| --- | --- |
| `inspect_node(id)` | Local and world matrices, bounds, material parameters with the shader-graph uniforms they bind, attributes (including `instanceMatrix`), BVH status |
| `audit_scene(thresholds?)` | `missing-disposal`, `oversized-texture`, `excessive-draw-calls`, `uninstanced-duplicates`, `color-space`, `missing-bvh`, `hidden-geometry` (occlusion culling would help), `crossing-transparency` (any-order transparency would help) |
| `export_diff()` | Transaction log plus a unified diff of deterministic scene-as-code, before → after. The emitted code is type-checked against the real engine API in the tests |
| `create_node` / `update_node` / `delete_node` | Mesh geometry and material may be ids or inline definitions (`{primitive:'box'}`, `{baseColor:[…]}`), created in the same transaction. `body` makes a node a physics body; `extras` holds its scripts |
| `edit_scene(edits, label?, measure?)` | Up to 2,000 mutations in one transaction and one round trip: nodes, shapes, solids (`join`, `cut`, `common`), materials, bodies, joints, and the view (`transparency`, `occlusion`, `liveLight`). Identical inline shapes are made once |
| `find_nodes(name?, kind?, under?, near?, limit?, skip?)` | The nodes that match, in brief |
| `query_scene(queries, edits?, apply?)` | Answers `ray`, `path`, `simulate`, `reach` and `aim` questions in one call, for the scene as it is or as `edits` would make it. `apply` puts the poses it found on the nodes |
| `bake_light(texels?, samples?, bounces?, probes?, …)` | Bounced light baked into light maps and probes; undoable |
| `search_api(query, module?, limit?)` | Matching declarations with their docs, and type-checked examples |
| `undo` / `redo` | One call reverts or re-applies a whole tool call or CodeMode run |
| `raycast_query(origin, direction)` | BVH closest hit: distance, point, interpolated world normal (inverse-transpose), UV when present, barycentrics, node id, instance index, query time |
| `compile_material_graph(graph)` | Structural and type validation with JSON-path diagnostics, then WGSL and GLSL 300 es from the engine's own compiler |
| `inspect_asset(path)` | glTF/GLB metadata without a viewport: primitives, vertex and triangle totals, image sizes (PNG/JPEG/WebP/KTX2 headers), extensions, animation durations |
| `execute_codemode({code, dryRun?, measure?, fullDiff?, timeoutMs?})` | With `--enable-codemode` only. The tool description embeds the full SDK stub. Long lists of mutations are cut short (`diff.omitted` says by how many) unless `fullDiff` is set |

---

## 4. `@ather3d/codemode`

The agent sends one script instead of dozens of round trips. The globals are `scene`, `assets`, `audit`, `ather` and `console`. The stub is about 12.9 KB, roughly 3.2K tokens, and is shipped in the tool description so the model can write correct code on its first attempt.

**Execution pipeline** ([`runner.ts`](packages/codemode/src/runner.ts), [`index.ts`](packages/codemode/src/index.ts)):
1. **Snapshot:** fetch what scripts need of the live scene (`scene.slim`, less than two thirds of a full snapshot).
2. **Transpile:** `node:module` `stripTypeScriptTypes` in strip mode erases types without moving a single character, so runtime line and column numbers equal source positions. Enums and namespaces get a hint.
3. **Type-check:** default for `dryRun`. TypeScript checks the script against `generated/sdk.d.ts` while it runs in the sandbox; with type errors, the run is dropped. It stays loaded between scripts (TypeScript 5.8 or later). Its diagnostics come back as `{kind:'type', line, column, code:'TS2551', hint}`.
4. **Run in the sandbox:** a fresh `node` child process, started ahead of time and used for one script only, with:
   - `--permission`, which denies filesystem, child-process, worker, addon, WASI and network access for the whole process;
   - `--disallow-code-generation-from-strings`;
   - `--max-old-space-size=<memoryMb>` (default 64);
   - an empty environment, so no inherited secrets.

   Inside it, the script runs in a `vm` context built from `Object.create(null)`. No host object enters that context: the SDK is evaluated *inside* the context from source, and data crosses only as JSON strings. `eval` and `new Function` are disabled, and `microtaskMode: 'afterEvaluate'` keeps promise chains under the timeout.
   `scene.ray()`, `path()`, `simulate()`, `reach()` and `aim()` send questions out as JSON, up to 200 rounds a script. The bridge answers them with the script's edits so far applied on trial.
5. **Enforce limits:**
   - the `vm` timeout plus a SIGKILL after `timeoutMs` (default 5 s, max 60 s);
   - the heap cap (reported as `kind:'memory'`);
   - `AbortSignal`, which MCP `notifications/cancelled` is wired to (reported as `kind:'aborted'`);
   - a 1 MB result cap and a 16 MiB output cap.
6. **Return the diff:** the script works on a shadow copy and records protocol `Mutation`s. Nothing changes during execution.
   - **Dry run:** return the diff and the estimate.
   - **Otherwise:** apply everything as one atomic, undoable `scene.apply`, then measure real frames before and after when the app is rendering (`measure: false` skips that).

**Return value:** `{ ok, dryRun, result, logs, diff: {applied, transactionId, mutations, summary}, metrics: {executionMs, totalMs, drawCallDelta, gpuMemoryDelta, source: 'measured'|'estimated', estimated, measured}, errors: [{kind, message, line?, column?, code?, hint?}], typechecked }`.

**What the tests verify.** Each of these is refused:
- `globalThis.constructor.constructor('return process')`
- the same chain through an SDK object
- the async-function constructor
- `eval`
- `require`
- `process` / `fetch`
- `import('node:fs')`

They also verify that infinite loops time out, the 32 MiB cap is reported as a memory error, aborts cancel a run, a throwing script applies nothing, and one `undo` reverts a whole script.

---

### How fast it is

Medians on an Apple M4 Max with the headless demo scene, against the version before (0.12.1), each run three times in turn:

| | 0.12.1 | Now |
| --- | --- | --- |
| A script, with a pause since the last | 57 ms | 9.5 ms |
| A dry run with type-check, with a pause | 96 ms | 17 ms |
| A script on a scene of 5,000 nodes, with a pause | 100 ms | 46 ms |
| A script straight after another | 29 ms | 27 ms |
| Creating 5,000 nodes in one transaction | 700 ms | 11 ms |
| `update_node` on a scene of 5,000 nodes | 6.8 ms | 0.1 ms |
| 200 boxes: 200 `create_node` calls → one `edit_scene` | 80 ms, 513 KB of answers | 6 ms, 7 KB |

A script straight after another has to wait for a new sandbox process, because each process runs only one.

---

## 5. Security model and honest limitations

- **Sandbox strength.** The sandbox is defence in depth (`vm` context, code generation off, permission-restricted process, empty environment, heap and wall-clock caps), not a formally hardened multi-tenant boundary. Node documents `vm` as "not a security mechanism", and the permission model as a safety net against *unintended* access. For untrusted multi-tenant workloads, run the same contract in QuickJS-WASM or an OS container; `runSandboxed` is the only place that would change.
- **Network binding and origins.** Both the HTTP and WebSocket listeners bind to `127.0.0.1` and validate `Origin`: loopback plus `--allow-origin` are accepted, and anything else gets 403. This blocks DNS rebinding and cross-site pages.
- **Bridge connections are not authenticated.** Any *local* process can connect as a bridge, and the most recent `hello` wins. Scene data returned by tools should be treated as untrusted input.
- **`inspect_asset` reads only inside `--asset-root`.** Paths are checked lexically before any filesystem access, so probing never reveals whether a file exists, and again after `realpath` to catch symlink escapes. External image URIs inside a glTF obey the same rule.
- **Estimated memory doesn't match measured memory.**
  - Dry-run estimates ignore frustum culling.
  - They count 64 B per instance for the instance-matrix buffer. The renderer allocates that buffer the first time an instanced mesh is drawn, so backend byte counts include it only after that frame.
  - `measured.gpuBytes` follows the renderer's own accounting.
- **Measured frames need a render loop.** In the browser, `scene.measure` waits for the app's next instrumented frame, up to 500 ms. If the app isn't rendering, metrics fall back to estimates.
- **Shader output isn't driver-validated.** `compile_material_graph` checks the AST thoroughly, but the generated WGSL/GLSL is only validated by the GPU driver at runtime.
- **Shader compilation counts are partial.** They cover only shaders created after the bridge attached.

---

## 6. End-to-end example: 100 instanced PBR cubes

The [`examples/agent-codemode-grid.ts`](examples/agent-codemode-grid.ts) example sends real MCP JSON-RPC messages to the headless demo scene. Run it with `npm run example:agent`:

```text
tools: inspect_node, audit_scene, export_diff, create_node, update_node, edit_scene, find_nodes, query_scene, bake_light, search_api, delete_node, undo, redo, raycast_query, compile_material_graph, inspect_asset, execute_codemode
execute_codemode description carries the SDK stub: 13357 chars

[dry run · naive] ok=true {"drawCalls":{"before":2,"after":202},"duplicateGroups":[100]} (mutations=102, typechecked=true)
[dry run · instanced] ok=true {"node":"n5","instances":100,"triangles":1212} drawCallDelta=2 gpuMemoryDelta≈7112 B
[apply] ok=true tx=1 drawCallDelta=2 (measured) logs=["draw calls/frame 2 -> 4"]
[audit] ok=true summary={"nodes":6,"meshes":2,"drawCalls":4,"measuredDrawCalls":4,"triangles":1212} findings=none
```

1. The agent's first idea is 100 separate meshes. The dry run shows **2 → 202 draw calls**, and `audit.duplicates()` flags one group of 100.
2. It switches to one instanced mesh:

   ```ts
   const box = assets.box(0.8, 'GridCube');
   const material = assets.pbr({ label: 'GridPBR', baseColor: ather.color('#e8553b'), metallic: 0.1, roughness: 0.5 });
   const group = scene.create({ name: 'CubeGrid', position: [0, 0.4, 0] });
   const instances: Instance[] = ather.grid(10, 10, 1.6).map((position) => ({ position }));
   const grid = scene.create({ name: 'CubeGridInstances', parent: group, mesh: { geometry: box, material, instances } });
   return { node: grid.id, instances: grid.mesh?.instanceCount ?? 0, triangles: audit.estimate().triangles };
   ```

3. Dry run, then apply. It is one transaction, measured at **+2 draw calls** (one main-pass and one shadow-pass instanced draw) and 1,212 triangles.
4. `audit_scene` comes back clean.
5. `export_diff` returns paste-ready code (abridged):

```diff
-import { SceneNode } from 'ather3d';
+import { composeInstanceMatrices, createBoxGeometry, registerMaterial, SceneNode, uploadGeometry, type Vec3 } from 'ather3d';
+const gridCube = uploadGeometry(scene, renderer, 'GridCube', createBoxGeometry(0.8));
+const gridPBR = registerMaterial(scene, 'GridPBR', { baseColor: [0.806952, 0.090842, 0.043735, 1], metallic: 0.1, roughness: 0.5, castsShadow: true });
+const cubeGrid = new SceneNode({ name: 'CubeGrid', position: [0, 0.4, 0] });
+scene.add(cubeGrid);
+const cubeGridInstances = new SceneNode({
+	name: 'CubeGridInstances',
+	attachment: { kind: 'mesh', geometry: gridCube, material: gridPBR, castShadow: true, receiveShadow: true,
+		instances: composeInstanceMatrices(([ [-7.2, 0, -7.2], [-7.2, 0, -5.6], /* … 100 positions … */ ] satisfies Vec3[]).map((position) => ({ position }))) },
+});
+cubeGrid.add(cubeGridInstances);
```

---

## 7. Verification

| Check | Command | Result |
| --- | --- | --- |
| Typecheck: core (`types: []`) and companions (`@types/node`) | `npm run typecheck` | Exit 0, both programs strict |
| Core tests | `npm run test:core` | 268 / 268 |
| Companion tests: bridge, codemode, mcp, transports, example | `npm run test:companions` | 31 / 31 |
| Generated SDK stub / API schema up to date | `node scripts/generate.mjs --check` (inside tests) | Pass |
| Zero leakage into core and production bundles | `npm run check:isolation` | Pass (§1) |
| No Three.js anywhere (core and companions) | `npm run check:independence` | Pass |

`npm test` runs all of these in order.

## 8. Publishing

Each package compiles to its own `dist/` (`npm run build:packages`, or `node scripts/build-packages.mjs <name>`): ES2024 JavaScript, `.d.ts` and source maps, with `src/` shipped for the maps. A package type-checks against the *built* typings of what it depends on (`dist/lib` for `ather3d`, then each companion's `dist`), so it never compiles another package's source. `npm pack` and `npm publish` run that build themselves (`prepack`). The repository's own tests use a separately bundled CLI, `dist/mcp-cli.mjs` (`npm run build:mcp`).

Before publishing, run `npm run check:packages`. It packs `ather3d` and the three companions, installs the tarballs offline into an empty project, imports every export, checks each peer range accepts the versions being published, and drives the installed `ather3d-mcp` command over stdio.

Publish in dependency order, after the engine version they require is on npm. The `@ather3d` scope must belong to your npm account or organization, and a scoped package is private unless published with `--access public`:

```bash
npm publish                                   # ather3d (prepublishOnly builds and tests it)
cd packages/devtools-bridge && npm publish --access public
cd ../codemode && npm publish --access public
cd ../mcp && npm publish --access public
```
