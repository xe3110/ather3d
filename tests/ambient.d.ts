declare module 'node:test' {
	export default function test(name: string, fn: () => void | Promise<void>): void;
}
declare module 'node:assert/strict' {
	const assert: {
		equal(actual: unknown, expected: unknown, msg?: string): void;
		deepEqual(actual: unknown, expected: unknown, msg?: string): void;
		ok(value: unknown, msg?: string): void;
		match(value: string, regexp: RegExp, msg?: string): void;
		throws(fn: () => unknown, expected?: RegExp, msg?: string): void;
		rejects(fn: () => Promise<unknown>, expected?: RegExp, msg?: string): Promise<void>;
		fail(msg?: string): never;
	};
	export default assert;
}
declare module 'node:zlib' {
	export function deflateSync(data: Uint8Array): Uint8Array;
	export function gzipSync(data: Uint8Array): Uint8Array;
	export function zstdCompressSync(data: Uint8Array): Uint8Array;
	export function inflateSync(data: Uint8Array): Uint8Array;
	export function brotliCompressSync(data: Uint8Array, options?: { params: Record<number, number> }): Uint8Array;
	export function brotliDecompressSync(data: Uint8Array): Uint8Array;
}
declare module 'node:fs' {
	export function readFileSync(path: URL, encoding: 'utf8'): string;
}

declare module 'node:fs/promises' {
	export function mkdtemp(prefix: string): Promise<string>;
	export function mkdir(path: string, options: { recursive: true }): Promise<unknown>;
	export function readdir(path: string): Promise<string[]>;
	export function rm(path: string, options: { recursive: true }): Promise<void>;
	export function writeFile(path: string, text: string): Promise<void>;
}

declare module 'node:net' {
	export function connect(port: number, host: string, ready: () => void): { write(text: string): void; destroy(): void; on(event: string, f: (b: { toString(encoding: string): string }) => void): void };
}

declare module 'node:os' {
	export function tmpdir(): string;
}

declare module 'node:path' {
	export function join(...parts: string[]): string;
}
