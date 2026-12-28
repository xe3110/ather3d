// Reads the header of a KTX 2.0 texture (the container glTF's KHR_texture_basisu uses): its size,
// mip levels, and whether it holds Basis Universal ETC1S or UASTC data, sRGB or linear, with alpha.
// Transcoding is left to the app's Basis transcoder (`LoadGLTFOptions.transcodeBasis`).

export interface KTX2Info {
	readonly width: number;
	readonly height: number;
	readonly levels: number;
	/** Pictures in the file, if more than one: a video's frames. */
	readonly layers?: number;
	/** A video's frames per second, if the file says. */
	readonly frameRate?: number;
	/** `'etc1s'` and `'uastc'` are the two Basis Universal codecs; anything else is `'other'`. */
	readonly codec: 'etc1s' | 'uastc' | 'other';
	/** The texels are sRGB-encoded (the file's transfer function). */
	readonly srgb: boolean;
	readonly hasAlpha: boolean;
	/** Vulkan format of the payload (`0` for Basis Universal data). */
	readonly vkFormat: number;
	/** `0` none, `1` BasisLZ (ETC1S), `2` Zstandard, `3` ZLIB. */
	readonly supercompression: number;
}

const IDENTIFIER = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
const MODEL_ETC1S = 163;
const MODEL_UASTC = 166;
const TRANSFER_SRGB = 2;

/** Parses the KTX2 header and basic data format descriptor; throws if `bytes` isn't a KTX2 file. */
export function readKTX2(bytes: Uint8Array): KTX2Info {
	if (bytes.length < 80 || IDENTIFIER.some((b, i) => bytes[i] !== b)) throw new Error('ather3d/gltf: not a KTX2 file');
	const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const u32 = (o: number): number => dv.getUint32(o, true);
	const vkFormat = u32(12);
	const width = u32(20);
	const height = u32(24);
	if (u32(28) > 1 || u32(36) > 1) throw new Error('ather3d/gltf: KTX2 3D textures and cube maps are not supported');
	const levels = Math.max(1, u32(40));
	const supercompression = u32(44);
	const dfd = u32(48);
	let codec: KTX2Info['codec'] = 'other';
	let srgb = false;
	let hasAlpha = false;
	if (u32(52) >= 28 + 16 && dfd + 44 <= bytes.length) {
		const block = dfd + 4;
		const model = bytes[block + 8]!;
		srgb = bytes[block + 10] === TRANSFER_SRGB;
		const samples = Math.max(0, (dv.getUint16(block + 6, true) - 24) / 16);
		const channel = bytes[block + 24 + 3]! & 0x0f;
		if (model === MODEL_ETC1S) {
			codec = 'etc1s';
			hasAlpha = samples > 1; // a second slice holds alpha
		} else if (model === MODEL_UASTC) {
			codec = 'uastc';
			hasAlpha = channel === 3 || channel === 5; // RGBA, RRRG
		}
	}
	// A video says how long a frame lasts: `KTXanimData` holds its ticks, then the ticks in a second.
	let frameRate = 0;
	for (let p = u32(56), end = p + u32(60); p + 24 <= end && end <= bytes.length; p = (p + 7 + u32(p)) & ~3)
		if (String.fromCharCode(...bytes.subarray(p + 4, p + 16)) === 'KTXanimData\0') frameRate = u32(p + 20) / u32(p + 16);
	return { width, height, levels, ...(u32(32) > 1 ? { layers: u32(32) } : {}), ...(frameRate > 0 && frameRate < Infinity ? { frameRate } : {}), codec, srgb, hasAlpha, vkFormat, supercompression };
}
