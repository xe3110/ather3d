# @ather3d/devtools-bridge

Connects a live [ather3d](https://www.npmjs.com/package/ather3d) scene to [`@ather3d/mcp`](https://www.npmjs.com/package/@ather3d/mcp), so an AI assistant can inspect and edit it. For development only.

```bash
npm install --save-dev @ather3d/devtools-bridge
```

Load it behind a dev-mode check with a dynamic import, so production bundles contain none of it:

```ts
if (import.meta.env.DEV) {
	const { connectDevtools } = await import('@ather3d/devtools-bridge');
	connectDevtools({ scene, renderer, appName: 'my-app' }); // ws://127.0.0.1:7357 by default
}
```

It wraps the scene with stable node ids, snapshots, atomic transactions with undo and redo, audits, raycasts, frame instrumentation and scene-as-code diffs. Deleted nodes are detached rather than disposed, so undo restores the same objects and GPU resources.

If your app runs [`ather3d/physics`](https://www.npmjs.com/package/ather3d), pass it: `connectDevtools({ scene, renderer, physics })`. Bodies and joints that the assistant adds then join your running world. Without it, they are simulated only when the assistant asks.

Code for physics, navigation, baking and the other optional features loads only when an edit or a question needs it.

It runs in the browser or in Node (any runtime with a global `WebSocket`). `createLocalEndpoint(session)` serves a scene in the same process, without a socket.

MIT licensed. Full documentation: [DEVTOOLS_MCP_CODEMODE.md](https://github.com/xe3110/ather3d/blob/main/DEVTOOLS_MCP_CODEMODE.md).
