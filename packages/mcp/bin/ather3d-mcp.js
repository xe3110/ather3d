#!/usr/bin/env node
// The ather3d-mcp command. It lives outside dist/ on purpose: npm publish checks
// that a command's file exists before the package is built, and drops the command
// when it doesn't. This file is always there, and it starts the built CLI.
import { main } from '../dist/src/cli.js';

main().catch((e) => {
	process.stderr.write(`[ather3d-mcp] fatal: ${e?.stack ?? e}\n`);
	process.exit(1);
});
