// Every route of the demo site but the showcase: its id, title and description. The demos themselves load on demand
// (see demo-site.ts), and scripts/build-site.mjs reads the ids and titles from this file.
export const NATURE_DEMO = {
	id: 'nature',
	title: 'Nature & animals',
	blurb: 'A photographed meadow with grass and flowers moving in the wind, and a horse, a stag, a dog and crows that walk, graze and look around.',
} as const;

export const PRIMITIVES_DEMO = {
	id: 'primitives',
	title: 'Lines, points & sprites',
	blurb: 'Wide, dashed and world-unit lines, instanced point clouds and sprites, with their shadows, a morphing line, and picking by click.',
} as const;

export const RENDERING_DEMO = {
	id: 'rendering',
	title: 'Fog, clipping, tone mapping & more',
	blurb: 'Fog, global and local clipping planes with capped cuts, a rect area light, eight tone-mapping curves, a render target shown on a screen, post-processing (bloom, ambient occlusion, reflections, depth of field, motion blur, outlines, and three kinds of antialiasing), and WebXR.',
} as const;

export const ANIMATION_DEMOS = [
	{ id: 'three-import', title: 'Three.js import', blurb: 'A Three.js skinned mesh, morph targets and clips, brought over by importThreeScene() and importThreeAnimations().' },
	{ id: 'object-group', title: 'Object group', blurb: 'One clip and one action driving a whole crowd (Three.js AnimationObjectGroup), with groupClip() and retargetClip().' },
	{ id: 'subclip', title: 'Subclip', blurb: 'Cutting a clip into parts with subclip(), next to a Three.js-style keys-only cut.' },
	{ id: 'skeleton-helper', title: 'Skeleton helper', blurb: 'Drawing a skeleton\u2019s bones with createSkeletonHelper().' },
	{ id: 'smooth', title: 'Smooth curves', blurb: 'Three.js\u2019s smooth interpolation with smoothTrack(): its three endings, next to step and linear.' },
	{ id: 'clip-tools', title: 'Clip tools & JSON', blurb: 'optimizeClip(), clips to and from Three.js JSON, morph clips with vertex colors by name, scaleClip(), validateClip(), and the mixer\u2019s speed.' },
] as const;
export type AnimationDemoId = (typeof ANIMATION_DEMOS)[number]['id'];
