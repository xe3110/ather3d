# @ather3d/codemode

Runs one TypeScript or JavaScript script against a live [ather3d](https://www.npmjs.com/package/ather3d) scene in a sandbox. [`@ather3d/mcp`](https://www.npmjs.com/package/@ather3d/mcp) uses it for its `execute_codemode` tool, so an assistant can do in one script what would take dozens of tool calls, for example "lay out 100 boxes in a grid and report the frame time".

```bash
npm install --save-dev @ather3d/codemode
npm install --save-dev typescript   # optional: type-checks scripts before they run
```

```ts
import { executeCodeMode } from '@ather3d/codemode';

const result = await executeCodeMode({ endpoint, code: script, dryRun: true });
// { ok, result, logs, diff, metrics, errors }
```

`endpoint` comes from `@ather3d/devtools-bridge` (`createLocalEndpoint(session)`), or from the MCP server's bridge connection.

- **Sandbox:** a separate Node process with the permission model on and an empty environment: no file system, network or child processes. It has a timeout, a memory cap and `AbortSignal` support.
- **One transaction:** the script's changes apply together, or not at all, and undo as one step.
- **Dry runs** validate types, compute the diff and estimate the cost without touching the scene.
- **Asks the live scene:** `scene.ray()`, `path()`, `simulate()`, `reach()` and `aim()` answer with the script's own edits included, even in a dry run.
- **Quick:** the sandbox process and TypeScript are started ahead of the next script. Call `warmCodeMode()` to have them ready for the first one, too. Each process still runs only one script.
- **Typed API:** the script's SDK typings ship as `@ather3d/codemode/sdk.d.ts`.

Needs Node 22.13 or later. MIT licensed. Full documentation: [DEVTOOLS_MCP_CODEMODE.md](https://github.com/xe3110/ather3d/blob/main/DEVTOOLS_MCP_CODEMODE.md).
