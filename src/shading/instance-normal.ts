/**
 * `n`, a normal in the mesh's space, ready for `m`, an instance's matrix: divided by its squared scale, so that it stays at
 * right angles to a surface that is stretched more one way than another. An axis scaled to nothing doesn't divide by zero.
 */
export const instanceNormal = (n: string, v3: string, m = 'instMat'): string => `${n} / max(${v3}(${[0, 1, 2].map((i) => `dot(${m}[${i}].xyz, ${m}[${i}].xyz)`).join(', ')}), ${v3}(1e-12))`;
