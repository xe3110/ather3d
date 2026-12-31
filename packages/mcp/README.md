# @ather3d/mcp

An [MCP](https://modelcontextprotocol.io) server that lets AI assistants (Claude, Cursor, or any MCP client) inspect, profile and edit a live [ather3d](https://www.npmjs.com/package/ather3d) scene, instead of guessing from your source code.

```bash
npm install --save-dev @ather3d/mcp @ather3d/devtools-bridge @ather3d/codemode ather3d
```

Register it with your MCP client (stdio):

```json
{ "mcpServers": { "ather3d": { "command": "npx", "args": ["ather3d-mcp", "--enable-codemode"] } } }
```

Then connect your app in development with [`@ather3d/devtools-bridge`](https://www.npmjs.com/package/@ather3d/devtools-bridge). To try it without an app, start it with `--scene demo`.

## What the assistant can do

- **Read the scene:** `ather3d://scene/graph` (hierarchy, transforms, bounds, attachments), `ather3d://scene/memory` (ref-counts, textures, orphaned handles, estimated VRAM), `ather3d://scene/stats` (frame time, draw calls, triangles), and `ather3d://schema/api/{module}` (the engine's exact typings, one module at a time; `ather3d://schema/modules` lists them). `find_nodes` returns only the nodes that match, which is much shorter on big scenes.
- **Look up the engine:** `search_api` returns the declarations that match a few words, with type-checked examples: physics, cars, cloth, crowds, sound, compute, baking, the editor and more.
- **Inspect and audit:** `inspect_node`, `audit_scene` (missing disposal, oversized textures, too many draw calls, uninstanced duplicates, color-space mistakes, missing BVHs), `raycast_query`, `inspect_asset` (glTF/GLB without a viewport).
- **Edit, atomically:** `create_node`, `update_node`, `delete_node`, `undo`, `redo`, and `edit_scene` for up to 2,000 changes in one call. Each call is one transaction, rolled back if any step fails. Edits cover every basic shape, solids that are joined or cut, all plain material settings, physics bodies and joints, bounced live light, any-order transparency, occlusion culling and a node's scripts. `export_diff` returns the change as scene code.
- **Ask before changing:** `query_scene` answers many questions in one call: what a ray hits, the shortest walk between two points, where physics takes the bodies, how a limb reaches a target. It can answer for edits that haven't been made.
- **Bake light:** `bake_light` bakes bounced light into light maps, as one undoable step.
- **Compile shaders:** `compile_material_graph` validates a material graph and returns WGSL and GLSL.
- **Run a script** (with `--enable-codemode` and [`@ather3d/codemode`](https://www.npmjs.com/package/@ather3d/codemode) installed): `execute_codemode` runs one typed TypeScript script against the scene in a sandbox, with a dry-run mode. Scripts can ask the scene the same questions.

`--read-only` hides and rejects every tool that changes the scene.

## Options

```text
ather3d-mcp [--transport stdio|http] [--port 3333] [--ws-port 7357] [--enable-codemode] [--read-only]
            [--scene bridge|demo] [--asset-root <dir>] [--allow-origin <origin>]
```

The HTTP transport is MCP's Streamable HTTP (`POST /mcp`). The bridge connects to the WebSocket hub on `--ws-port`, which accepts only local origins unless you add `--allow-origin`.

Needs Node 22.13 or later. MIT licensed. Full documentation: [DEVTOOLS_MCP_CODEMODE.md](https://github.com/xe3110/ather3d/blob/main/DEVTOOLS_MCP_CODEMODE.md).
