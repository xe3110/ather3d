// Blend modes for `MaterialData.blend`. Each is only data, so an app ships just the ones it names.
import type { BlendComponent, BlendState } from '../hal/index.ts';

const add = (srcFactor: BlendComponent['srcFactor'], dstFactor: BlendComponent['dstFactor']): BlendComponent => ({ srcFactor, dstFactor, operation: 'add' });
/** Leaves the alpha of what is behind as it is. */
const keep = /* @__PURE__ */ add('zero', 'one');

/** Adds the material's light, weighted by its alpha, to what is behind: fire, glows, sparks, lasers. Order doesn't matter. */
export const additiveBlend: BlendState = /* @__PURE__ */ (() => ({ color: add('src-alpha', 'one'), alpha: keep }))();
/** Tints what is behind by the material's color: white leaves it, black blackens it. Alpha isn't used. For shadows, stains and filters. */
export const multiplyBlend: BlendState = /* @__PURE__ */ (() => ({ color: add('zero', 'src'), alpha: keep }))();
/** Lightens what is behind, never past white: black leaves it. Alpha isn't used. */
export const screenBlend: BlendState = /* @__PURE__ */ (() => ({ color: add('one', 'one-minus-src'), alpha: keep }))();
/** Takes the material's color, weighted by its alpha, away from what is behind. */
export const subtractiveBlend: BlendState = /* @__PURE__ */ (() => ({ color: { ...add('src-alpha', 'one'), operation: 'reverse-subtract' as const }, alpha: keep }))();
/** Over what is behind, for textures whose colors are already multiplied by their alpha; colors with no alpha add light. */
export const premultipliedBlend: BlendState = /* @__PURE__ */ (() => ({ color: add('one', 'one-minus-src-alpha'), alpha: add('one', 'one-minus-src-alpha') }))();
/** Keeps the brighter of the two, channel by channel: overlapping glows that don't burn out. */
export const maxBlend: BlendState = /* @__PURE__ */ (() => ({ color: { ...add('one', 'one'), operation: 'max' as const }, alpha: keep }))();
