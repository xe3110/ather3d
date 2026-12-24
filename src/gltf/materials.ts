// Maps glTF's KHR_materials_* extensions (factors and texture slots) onto ather3d's physical and unlit shading models.
import {
	physicalMaterial,
	unlitMaterial,
	type MaterialData,
	type ResourceHandle,
	type TextureData,
	type TextureTransform,
} from '../core/index.ts';
import type { MaterialTextureSlot } from '../shading/index.ts';

type RGB = [number, number, number];

export interface GLTFTextureTransform {
	readonly offset?: readonly [number, number];
	readonly rotation?: number;
	readonly scale?: readonly [number, number];
	readonly texCoord?: number;
}

export interface GLTFTextureInfo {
	readonly index: number;
	readonly texCoord?: number;
	readonly scale?: number;
	readonly strength?: number;
	readonly extensions?: {
		readonly KHR_texture_transform?: GLTFTextureTransform;
	};
}

/** The `KHR_materials_*` fields the loader reads (factors and texture slots). */
export interface GLTFMaterialExtensions {
	readonly KHR_materials_unlit?: object;
	readonly KHR_materials_emissive_strength?: { readonly emissiveStrength?: number };
	readonly KHR_materials_clearcoat?: {
		readonly clearcoatFactor?: number;
		readonly clearcoatTexture?: GLTFTextureInfo;
		readonly clearcoatRoughnessFactor?: number;
		readonly clearcoatRoughnessTexture?: GLTFTextureInfo;
		readonly clearcoatNormalTexture?: GLTFTextureInfo;
	};
	readonly KHR_materials_sheen?: {
		readonly sheenColorFactor?: RGB;
		readonly sheenColorTexture?: GLTFTextureInfo;
		readonly sheenRoughnessFactor?: number;
		readonly sheenRoughnessTexture?: GLTFTextureInfo;
	};
	readonly KHR_materials_ior?: { readonly ior?: number };
	readonly KHR_materials_transmission?: {
		readonly transmissionFactor?: number;
		readonly transmissionTexture?: GLTFTextureInfo;
	};
	readonly KHR_materials_specular?: {
		readonly specularFactor?: number;
		readonly specularTexture?: GLTFTextureInfo;
		readonly specularColorFactor?: RGB;
		readonly specularColorTexture?: GLTFTextureInfo;
	};
	readonly KHR_materials_iridescence?: {
		readonly iridescenceFactor?: number;
		readonly iridescenceTexture?: GLTFTextureInfo;
		readonly iridescenceIor?: number;
		readonly iridescenceThicknessMinimum?: number;
		readonly iridescenceThicknessMaximum?: number;
		readonly iridescenceThicknessTexture?: GLTFTextureInfo;
	};
	readonly KHR_materials_volume?: {
		readonly thicknessFactor?: number;
		readonly thicknessTexture?: GLTFTextureInfo;
		readonly attenuationDistance?: number;
		readonly attenuationColor?: RGB;
	};
	readonly KHR_materials_anisotropy?: {
		readonly anisotropyStrength?: number;
		readonly anisotropyRotation?: number;
		readonly anisotropyTexture?: GLTFTextureInfo;
	};
	readonly KHR_materials_dispersion?: {
		readonly dispersion?: number;
	};
}

export type GLTFTextureColorSpace = 'srgb' | 'linear' | 'alpha';

export type GLTFTextureResolver = (
	info: GLTFTextureInfo | undefined,
	slot: MaterialTextureSlot,
	space: GLTFTextureColorSpace,
) => ResourceHandle<TextureData> | undefined;

/** Extracts a `TextureTransform` from a glTF `textureInfo` (returning `undefined` when it uses untouched `TEXCOORD_0`). */
export function extractTextureTransform(
	info: GLTFTextureInfo | undefined,
	matName: string,
	slot: string,
	warn: (message: string) => void,
): TextureTransform | undefined {
	if (!info) return undefined;
	const xf = info.extensions?.KHR_texture_transform;
	const rawCoord = xf?.texCoord ?? info.texCoord ?? 0;
	let texCoord: 0 | 1 | 2 | 3 = 0;
	if (rawCoord === 1 || rawCoord === 2 || rawCoord === 3) {
		texCoord = rawCoord;
	} else if (rawCoord !== 0) {
		warn(`material "${matName}": ${slot} requests TEXCOORD_${rawCoord}, which is not supported; using TEXCOORD_0`);
	}
	const offset = xf?.offset;
	const rotation = xf?.rotation;
	const scale = xf?.scale;
	const hasOffset = offset !== undefined && ((offset[0] ?? 0) !== 0 || (offset[1] ?? 0) !== 0);
	const hasRotation = rotation !== undefined && rotation !== 0;
	const hasScale = scale !== undefined && ((scale[0] ?? 1) !== 1 || (scale[1] ?? 1) !== 1);
	if (!hasOffset && !hasRotation && !hasScale && texCoord === 0) return undefined;
	return {
		...(hasOffset ? { offset: [offset![0] ?? 0, offset![1] ?? 0] } : {}),
		...(hasRotation ? { rotation } : {}),
		...(hasScale ? { scale: [scale![0] ?? 1, scale![1] ?? 1] } : {}),
		...(texCoord ? { texCoord } : {}),
	};
}

/** `base` (the core glTF PBR material) on the unlit model, or on the physical model with the extensions' factors and maps. */
export function extensionMaterial(
	base: MaterialData,
	ext: GLTFMaterialExtensions,
	castShadow: boolean,
	resolveTexture?: GLTFTextureResolver,
): MaterialData {
	if (ext.KHR_materials_unlit) {
		const { metallic: _m, roughness: _r, metallicRoughnessTexture: _mr, ...rest } = base;
		return unlitMaterial({ ...rest, castsShadow: castShadow });
	}
	const tex = resolveTexture ?? (() => undefined);
	const cc = ext.KHR_materials_clearcoat;
	const sh = ext.KHR_materials_sheen;
	const tr = ext.KHR_materials_transmission;
	const sp = ext.KHR_materials_specular;
	const ir = ext.KHR_materials_iridescence;
	const vol = ext.KHR_materials_volume;
	const an = ext.KHR_materials_anisotropy;
	const dp = ext.KHR_materials_dispersion;

	const ior = ext.KHR_materials_ior?.ior ?? 1.5;
	const sheenColor = sh?.sheenColorFactor ?? [0, 0, 0];
	const specular = sp?.specularFactor ?? 1;
	const specularColor = sp?.specularColorFactor ?? [1, 1, 1];

	const clearcoatTexture = tex(cc?.clearcoatTexture, 'clearcoat', 'linear');
	const clearcoatRoughnessTexture = tex(cc?.clearcoatRoughnessTexture, 'clearcoatRoughness', 'linear');
	const clearcoatNormalTexture = tex(cc?.clearcoatNormalTexture, 'clearcoatNormal', 'linear');
	const sheenColorTexture = tex(sh?.sheenColorTexture, 'sheenColor', 'srgb');
	const sheenRoughnessTexture = tex(sh?.sheenRoughnessTexture, 'sheenRoughness', 'alpha');
	const transmissionTexture = tex(tr?.transmissionTexture, 'transmission', 'linear');
	const specularTexture = tex(sp?.specularTexture, 'specular', 'alpha');
	const specularColorTexture = tex(sp?.specularColorTexture, 'specularColor', 'srgb');
	const iridescenceTexture = tex(ir?.iridescenceTexture, 'iridescence', 'linear');
	const iridescenceThicknessTexture = tex(ir?.iridescenceThicknessTexture, 'iridescenceThickness', 'linear');
	const thicknessTexture = tex(vol?.thicknessTexture, 'thickness', 'linear');
	const anisotropyTexture = tex(an?.anisotropyTexture, 'anisotropy', 'linear');

	const hasIriRange =
		ir !== undefined &&
		(ir.iridescenceThicknessMinimum !== undefined ||
			ir.iridescenceThicknessMaximum !== undefined ||
			iridescenceThicknessTexture !== undefined);

	return physicalMaterial({
		...base,
		ior: ior >= 1 ? ior : 1.5,
		clearcoat: cc?.clearcoatFactor ?? 0,
		clearcoatRoughness: cc?.clearcoatRoughnessFactor ?? 0,
		...(clearcoatTexture ? { clearcoatTexture } : {}),
		...(clearcoatRoughnessTexture ? { clearcoatRoughnessTexture } : {}),
		...(clearcoatNormalTexture
			? {
					clearcoatNormalTexture,
					...(cc?.clearcoatNormalTexture?.scale !== undefined
						? { clearcoatNormalScale: cc.clearcoatNormalTexture.scale }
						: {}),
				}
			: {}),
		// glTF sheen has no separate strength scalar: a non-black sheenColorFactor turns it on.
		sheen: Math.max(...sheenColor) > 0 ? 1 : 0,
		sheenColor: [...sheenColor],
		sheenRoughness: sh?.sheenRoughnessFactor ?? 0,
		...(sheenColorTexture ? { sheenColorTexture } : {}),
		...(sheenRoughnessTexture ? { sheenRoughnessTexture } : {}),
		transmission: tr?.transmissionFactor ?? 0,
		...(transmissionTexture ? { transmissionTexture } : {}),
		specularFactor: specular,
		specularColor: [...specularColor],
		...(specularTexture ? { specularTexture } : {}),
		...(specularColorTexture ? { specularColorTexture } : {}),
		iridescence: ir?.iridescenceFactor ?? 0,
		iridescenceIOR: ir?.iridescenceIor ?? 1.3,
		...(iridescenceTexture ? { iridescenceTexture } : {}),
		...(iridescenceThicknessTexture ? { iridescenceThicknessTexture } : {}),
		...(hasIriRange
			? {
					iridescenceThicknessRange: [
						ir!.iridescenceThicknessMinimum ?? 100,
						ir!.iridescenceThicknessMaximum ?? 400,
					],
				}
			: {}),
		...(vol
			? {
					thickness: vol.thicknessFactor ?? 0,
					...(thicknessTexture ? { thicknessTexture } : {}),
					...(vol.attenuationDistance !== undefined ? { attenuationDistance: vol.attenuationDistance } : {}),
					...(vol.attenuationColor ? { attenuationColor: [...vol.attenuationColor] } : {}),
				}
			: {}),
		...(an
			? {
					anisotropy: an.anisotropyStrength ?? 0,
					...(an.anisotropyRotation !== undefined ? { anisotropyRotation: an.anisotropyRotation } : {}),
					...(anisotropyTexture ? { anisotropyTexture } : {}),
				}
			: {}),
		...(dp ? { dispersion: dp.dispersion ?? 0 } : {}),
	});
}
