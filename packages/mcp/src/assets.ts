/// <reference types="node" />
import { open, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { parseGLB } from 'ather3d/gltf';

export interface ImageInfo {
	readonly index: number;
	readonly name: string | null;
	readonly mimeType: string | null;
	readonly location: 'bufferView' | 'uri' | 'data-uri' | 'missing';
	readonly bytes: number | null;
	readonly width: number | null;
	readonly height: number | null;
}

export interface AssetReport {
	readonly path: string;
	readonly format: 'glb' | 'gltf';
	readonly fileBytes: number;
	readonly asset: { readonly version: string | null; readonly generator: string | null };
	readonly extensionsUsed: readonly string[];
	readonly extensionsRequired: readonly string[];
	readonly counts: Readonly<Record<'scenes' | 'nodes' | 'meshes' | 'primitives' | 'materials' | 'textures' | 'images' | 'animations' | 'skins' | 'cameras', number>>;
	readonly totals: { readonly vertices: number; readonly triangles: number };
	readonly meshes: ReadonlyArray<{ readonly name: string | null; readonly primitives: ReadonlyArray<{ readonly mode: number; readonly attributes: readonly string[]; readonly vertices: number; readonly indices: number | null; readonly triangles: number; readonly material: number | null }> }>;
	readonly images: readonly ImageInfo[];
	readonly animations: ReadonlyArray<{ readonly name: string | null; readonly channels: number; readonly durationSec: number | null; readonly targets: readonly string[] }>;
	readonly warnings: readonly string[];
}

const MAX_FILE = 1024 * 1024 * 1024;

/** Resolves `requested` inside `root` (after symlinks) or throws — the tool must never read outside the asset root. */
export async function resolveInside(root: string, requested: string): Promise<string> {
	if (typeof requested !== 'string' || !requested || requested.includes('\0')) throw new Error('path must be a non-empty string');
	const realRoot = await realpath(root);
	const inside = (p: string): boolean => {
		const rel = path.relative(realRoot, p);
		return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
	};
	const outside = (): Error => new Error(`refusing to read outside the asset root (${realRoot})`);
	// Lexical check first, so probing paths outside the root never reveals whether they exist.
	const lexical = path.resolve(realRoot, requested);
	if (!inside(lexical)) throw outside();
	const target = await realpath(lexical).catch(() => {
		throw new Error(`asset not found: ${requested}`);
	});
	if (!inside(target)) throw outside(); // symlink escape
	return target;
}

function imageSize(b: Uint8Array): { width: number; height: number; mime: string } | null {
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { width: dv.getUint32(16), height: dv.getUint32(20), mime: 'image/png' };
	if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
		let o = 2;
		while (o + 9 < b.length) {
			if (b[o] !== 0xff) { o++; continue; }
			const marker = b[o + 1]!;
			const len = dv.getUint16(o + 2);
			if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: dv.getUint16(o + 7), height: dv.getUint16(o + 5), mime: 'image/jpeg' };
			o += 2 + len;
		}
		return null;
	}
	if (b.length >= 30 && String.fromCharCode(...b.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...b.subarray(8, 12)) === 'WEBP') {
		const kind = String.fromCharCode(...b.subarray(12, 16));
		if (kind === 'VP8X') return { width: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), height: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)), mime: 'image/webp' };
		if (kind === 'VP8 ') return { width: dv.getUint16(26, true) & 0x3fff, height: dv.getUint16(28, true) & 0x3fff, mime: 'image/webp' };
		if (kind === 'VP8L') {
			const bits = dv.getUint32(21, true);
			return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1, mime: 'image/webp' };
		}
	}
	if (b.length >= 28 && b[0] === 0xab && b[1] === 0x4b && b[2] === 0x54 && b[3] === 0x58 && b[5] === 0x32) return { width: dv.getUint32(20, true), height: dv.getUint32(24, true), mime: 'image/ktx2' };
	return null;
}

type Json = Record<string, unknown>;
const arr = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null);

/** Parses glTF 2.0 / GLB metadata only — no GPU upload, no viewport. */
export async function inspectAsset(root: string, requested: string): Promise<AssetReport> {
	const file = await resolveInside(root, requested);
	const info = await stat(file);
	if (!info.isFile()) throw new Error('not a file');
	if (info.size > MAX_FILE) throw new Error('asset larger than 1 GiB');
	const bytes = await readFile(file);
	const warnings: string[] = [];
	let json: Json;
	let bin: Uint8Array | null = null;
	let format: AssetReport['format'];
	if (bytes.length >= 4 && bytes.readUInt32LE(0) === 0x46546c67) {
		const glb = parseGLB(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
		json = glb.json;
		bin = glb.binaryChunk;
		format = 'glb';
	} else {
		try {
			json = JSON.parse(bytes.toString('utf8')) as Json;
		} catch {
			throw new Error('not a GLB container or glTF JSON document');
		}
		format = 'gltf';
	}
	const asset = (json['asset'] ?? {}) as Json;
	if (str(asset['version']) !== '2.0') warnings.push(`asset.version is ${JSON.stringify(asset['version'])}; only glTF 2.0 is supported`);

	const accessors = arr(json['accessors']);
	const bufferViews = arr(json['bufferViews']);
	const count = (i: unknown): number => int(accessors[int(i) ?? -1]?.['count']) ?? 0;

	let vertices = 0;
	let triangles = 0;
	let primitives = 0;
	const meshes = arr(json['meshes']).map((m) => ({
		name: str(m['name']),
		primitives: arr(m['primitives']).map((p) => {
			primitives++;
			const attrs = (p['attributes'] ?? {}) as Record<string, unknown>;
			const verts = count(attrs['POSITION']);
			const idx = p['indices'] === undefined ? null : count(p['indices']);
			const mode = int(p['mode']) ?? 4;
			const n = idx ?? verts;
			const tris = mode === 4 ? Math.floor(n / 3) : mode === 5 || mode === 6 ? Math.max(0, n - 2) : 0;
			vertices += verts;
			triangles += tris;
			return { mode, attributes: Object.keys(attrs), vertices: verts, indices: idx, triangles: tris, material: int(p['material']) };
		}),
	}));

	const dir = path.dirname(file);
	const images: ImageInfo[] = [];
	for (const [index, img] of arr(json['images']).entries()) {
		let data: Uint8Array | null = null;
		let location: ImageInfo['location'] = 'missing';
		let total: number | null = null;
		const uri = str(img['uri']);
		const bvIndex = int(img['bufferView']);
		if (bvIndex !== null) {
			location = 'bufferView';
			const bv = bufferViews[bvIndex];
			const len = int(bv?.['byteLength']) ?? 0;
			total = len;
			if (bv && int(bv['buffer']) === 0 && bin) data = bin.subarray(int(bv['byteOffset']) ?? 0, (int(bv['byteOffset']) ?? 0) + Math.min(len, 64 * 1024));
		} else if (uri?.startsWith('data:')) {
			location = 'data-uri';
			const b64 = uri.slice(uri.indexOf(',') + 1);
			data = Buffer.from(b64.slice(0, 90_000), 'base64');
			total = Math.floor((b64.length * 3) / 4);
		} else if (uri) {
			location = 'uri';
			try {
				// External images must also live inside the asset root (no `../../` escapes via glTF URIs).
				const p = await resolveInside(root, path.resolve(dir, decodeURIComponent(uri)));
				total = (await stat(p)).size;
				const fh = await open(p, 'r');
				try {
					const head = Buffer.alloc(64 * 1024);
					const { bytesRead } = await fh.read(head, 0, head.length, 0);
					data = head.subarray(0, bytesRead);
				} finally {
					await fh.close();
				}
			} catch (e) {
				location = 'missing';
				warnings.push(`image ${index}: ${(e as Error).message}`);
			}
		}
		const size = data ? imageSize(data) : null;
		if (data && !size) warnings.push(`image ${index}: unrecognised image header`);
		if (size && Math.max(size.width, size.height) > 4096) warnings.push(`image ${index} is ${size.width}×${size.height}: consider ≤ 4096 px or KTX2`);
		images.push({ index, name: str(img['name']), mimeType: str(img['mimeType']) ?? size?.mime ?? null, location, bytes: total, width: size?.width ?? null, height: size?.height ?? null });
	}

	const animations = arr(json['animations']).map((a) => {
		const samplers = arr(a['samplers']);
		let duration: number | null = null;
		for (const s of samplers) {
			const max = accessors[int(s['input']) ?? -1]?.['max'];
			if (Array.isArray(max) && typeof max[0] === 'number') duration = Math.max(duration ?? 0, max[0]);
		}
		const targets = [...new Set(arr(a['channels']).map((c) => str((c['target'] as Json | undefined)?.['path']) ?? '?'))];
		return { name: str(a['name']), channels: arr(a['channels']).length, durationSec: duration, targets };
	});

	return {
		path: path.relative(await realpath(root), file),
		format,
		fileBytes: info.size,
		asset: { version: str(asset['version']), generator: str(asset['generator']) },
		extensionsUsed: arr(json['extensionsUsed']) as unknown as string[],
		extensionsRequired: arr(json['extensionsRequired']) as unknown as string[],
		counts: {
			scenes: arr(json['scenes']).length,
			nodes: arr(json['nodes']).length,
			meshes: meshes.length,
			primitives,
			materials: arr(json['materials']).length,
			textures: arr(json['textures']).length,
			images: images.length,
			animations: animations.length,
			skins: arr(json['skins']).length,
			cameras: arr(json['cameras']).length,
		},
		totals: { vertices, triangles },
		meshes,
		images,
		animations,
		warnings,
	};
}
