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

- **Read the scene:** `ather3d://scene/graph` (hierarchy, transforms, bounds, attachments), `ather3d://scene/memory` (ref-counts, textures, orphaned handles, estimated VRAM), `ather3d://scene/stats` (frame time, draw calls, triangles), and `ather3d://schema/api` (the engine's exact typings).
- **Inspect and audit:** `inspect_node`, `audit_scene` (missing disposal, oversized textures, too many draw calls, uninstanced duplicates, color-space mistakes, missing BVHs), `raycast_query`, `inspect_asset` (glTF/GLB without a viewport).
- **Edit, atomically:** `create_node`, `update_node`, `delete_node`, `undo`, `redo`. Each call is one transaction, rolled back if any step fails. `export_diff` returns the change as scene code.
- **Compile shaders:** `compile_material_graph` validates a material graph and returns WGSL and GLSL.
- **Run a script** (with `--enable-codemode` and [`@ather3d/codemode`](https://www.npmjs.com/package/@ather3d/codemode) installed): `execute_codemode` runs one typed TypeScript script against the scene in a sandbox, with a dry-run mode.

`--read-only` hides and rejects every tool that changes the scene.

## Options

```text
ather3d-mcp [--transport stdio|http] [--port 3333] [--ws-port 7357] [--enable-codemode] [--read-only]
            [--scene bridge|demo] [--asset-root <dir>] [--allow-origin <origin>]
```

The HTTP transport is MCP's Streamable HTTP (`POST /mcp`). The bridge connects to the WebSocket hub on `--ws-port`, which accepts only local origins unless you add `--allow-origin`.

Needs Node 22.13 or later. MIT licensed. Full documentation: [DEVTOOLS_MCP_CODEMODE.md](https://github.com/xe3110/ather3d/blob/main/DEVTOOLS_MCP_CODEMODE.md).
