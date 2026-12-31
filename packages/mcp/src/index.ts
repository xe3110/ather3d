/// <reference types="node" />
/** `@ather3d/mcp` — Model Context Protocol server for live ather3d scenes (Node only). */
export { McpServer, SERVER_NAME, SERVER_VERSION, SUPPORTED_PROTOCOL_VERSIONS, toolResult, type JsonRpcRequest, type JsonRpcResponse, type McpServerOptions } from './server.ts';
export { TOOLS, type ToolContext, type ToolDefinition } from './tools.ts';
export { BridgeHub, isAllowedOrigin, type BridgeHubOptions } from './ws.ts';
export { serveStdio } from './transports/stdio.ts';
export { serveHttp, type HttpTransportOptions } from './transports/http.ts';
export { compileMaterialGraph, type MaterialCompileResult, type MaterialDiagnostic } from './materials.ts';
export { searchApi, type ApiSearch } from './api.ts';
export { inspectAsset, resolveInside, type AssetReport } from './assets.ts';
export { validate, type JsonSchema } from './jsonschema.ts';
export { createDemoSession } from './demo.ts';
export { main, parseArgs, type CliOptions } from './cli.ts';
