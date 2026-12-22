export interface ParsedGLB {
	readonly version: number;
	readonly json: Record<string, unknown>;
	readonly binaryChunk: Uint8Array;
}

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

/**
 * Zero-dependency binary glTF 2.0 (`.glb`) container parser supporting `AbortSignal`.
 */
export function parseGLB(buffer: ArrayBuffer, signal?: AbortSignal): ParsedGLB {
	if (signal?.aborted) {
		throw signal.reason ?? new DOMException('glTF parse aborted', 'AbortError');
	}
	if (buffer.byteLength < 12) {
		throw new Error('ather3d/gltf: buffer too small to be a valid GLB header');
	}
	const view = new DataView(buffer);
	const magic = view.getUint32(0, true);
	if (magic !== GLB_MAGIC) {
		throw new Error(`ather3d/gltf: invalid GLB magic 0x${magic.toString(16)}`);
	}
	const version = view.getUint32(4, true);
	if (version !== 2) {
		throw new Error(`ather3d/gltf: unsupported GLB version ${version}`);
	}
	const totalLength = view.getUint32(8, true);
	if (totalLength > buffer.byteLength) {
		throw new Error('ather3d/gltf: truncated GLB payload');
	}

	let offset = 12;
	let json: Record<string, unknown> = {};
	let binaryChunk = new Uint8Array(0);

	while (offset + 8 <= totalLength) {
		if (signal?.aborted) {
			throw signal.reason ?? new DOMException('glTF parse aborted', 'AbortError');
		}
		const chunkLength = view.getUint32(offset, true);
		const chunkType = view.getUint32(offset + 4, true);
		offset += 8;
		if (offset + chunkLength > totalLength) {
			throw new Error('ather3d/gltf: chunk extends past end of GLB');
		}
		const bytes = new Uint8Array(buffer, offset, chunkLength);
		if (chunkType === CHUNK_JSON) {
			json = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
		} else if (chunkType === CHUNK_BIN) {
			binaryChunk = bytes;
		}
		offset += chunkLength;
	}

	return { version, json, binaryChunk };
}
