#!/usr/bin/env node
// The ather3d-mcp command: starts the built CLI (dist/src/cli.js).
import { main } from '../dist/src/cli.js';

main().catch((e) => {
	process.stderr.write(`[ather3d-mcp] fatal: ${e?.stack ?? e}\n`);
	process.exit(1);
});
