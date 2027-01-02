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

export const SHAPES_DEMO = {
	id: 'shapes',
	title: 'Shapes & controls',
	blurb: 'Cylinders, cones, a torus, a capsule, a disc, polyhedra and turned profiles, to drag about, with a camera that orbits, slides over the map, or walks.',
} as const;

export const LARGE_DEMO = {
	id: 'large-scenes',
	title: 'Large scenes',
	blurb: 'A town of 10,000 separate objects, drawn one by one or batched, with levels of detail that follow each one\u2019s size on screen.',
} as const;

export const RENDERING_DEMO = {
	id: 'rendering',
	title: 'Fog, clipping, tone mapping & more',
	blurb: 'Fog, global and local clipping planes with capped cuts, a rect area light, eight tone-mapping curves, a render target shown on a screen, post-processing (bloom, ambient occlusion, reflections, depth of field, motion blur, outlines, and three kinds of antialiasing), and WebXR.',
} as const;

export const FORMATS_DEMO = {
	id: 'file-formats',
	title: 'File formats',
	blurb: 'STEP, IGES, IFC, SVG, LightWave and PDB files, or your own in FBX, USD, Collada, Rhino, 3MF, PLY and more, saved again as GLB, USDZ, OBJ, STL or PLY.',
} as const;

export const PARTICLES_DEMO = {
	id: 'particles',
	title: 'Particles',
	blurb: 'Fire and smoke, 100,000 snowflakes that land on a roof, balls that pile up, and sparks that bounce off moving things.',
} as const;

export const LETTERS_DEMO = {
	id: 'letters',
	title: 'Solid letters & extrusions',
	blurb: 'Words in Latin, Hindi, Arabic, Chinese and Thai made solid, with round or cut edges, an SVG drawing with depth, a wall with openings, and a knotted tube.',
} as const;

export const SPLATS_DEMO = {
	id: 'splats',
	title: 'Gaussian splats',
	blurb: 'A tree in blossom and a galaxy made of soft ellipsoids, and your own SPZ, PLY, SPLAT or KSPLAT captures.',
} as const;

export const WORLD_DEMO = {
	id: 'world',
	title: 'Physics, paths, light & more',
	blurb: 'A wall to knock down with sound from where it falls, a heap of 2,000 things worked out in a worker, a car to drive, cloth, jelly, walkers and crowds that find their way, an arm that reaches, rooms lit by baked and by live bouncing light, solids cut from one another, crossing panes of glass, and water moved by a compute shader.',
} as const;

export const EFFECTS_DEMO = {
	id: 'effects',
	title: 'Haze, flares, stencils & panels',
	blurb: 'Sun shafts in dusty air, a lens flare, shapes cut from a block of marble (a 3D texture), rings that each show another world (stencils), and a panel in the scene with buttons and a text box.',
} as const;

export const EDITOR_DEMO = {
	id: 'editor',
	title: 'Visual editor',
	blurb: 'A small scene to change by hand: move, turn and scale things, edit materials and lights, add shapes, pictures and .glb files, cut solids, set keyframes, play scripts, undo, and save. Open it in two tabs to change one scene in both.',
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
