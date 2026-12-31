// The shading models past PBR: loaded when an agent first uses one.
import { lambertShading, phongShading, physicalShading, skinShading, toonShading, unlitShading, useShadingModel } from 'ather3d/shading';

export function useAllModels(): void {
	for (const m of [lambertShading, phongShading, physicalShading, skinShading, toonShading, unlitShading]) useShadingModel(m);
}
