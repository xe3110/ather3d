# Implementation & Verification Report

> Consolidated engineering evidence for both tracks: **Track 1 (5 Upstream Three.js PRs on `fix/audit-top-5`)** and **Track 2 (`ather3d` v0.2.0 clean-slate TypeScript engine)**.  
> Environment: macOS, Node `v26.12.0`, npm `11.20.0`, git `2.52.0`.
>
> **Dated report.** This records the engine as it was at `v0.2.0`; only the bundle sizes and the head-to-head benchmark figures are kept up to date (last measured 2026-12-26). Much of what it lists as missing or planned has shipped since: skins, animations, morph targets, glTF extensions, and the KTX2 and meshopt decoders. For what ather3d supports today, see [FEATURES.md](FEATURES.md) and its "Not supported yet" list.

---

## 1. Track 1 — Upstream Three.js Fixes Verification

- **Base tag / commit:** `r188` (`ef8cc6431ec0caea30aa9326dcf5d55d83f77391`), branched from `origin/dev` (`a0a285b`, 12 commits ahead of `r188`) onto `fix/audit-top-5`.
- **Rule 9 compliance:** Zero edits made to `upstream/three.js` until Phases 1–5 (`COMPLETE_FEATURE_INVENTORY.md`, `ENGINEERING_AUDIT.md`, `FEATURE_GAP_ANALYSIS.md`, `COMPETITIVE_ANALYSIS.md`, `INNOVATION_ROADMAP.md`) were saved and `git status --porcelain` returned empty.

### Modified Upstream Files
- `src/math/FrustumArray.js` — optional `matrixWorld = null` parameter on `setFromArrayCamera()`
- `src/objects/BatchedMesh.js` — pass `this.matrixWorld` to `setFromArrayCamera()`; early-out on `material === undefined` in `raycast()`
- `src/core/Object3D.js` — remove obsolete `_drawRanges` / `_reservedRanges` serialization lines
- `src/loaders/FileLoader.js` — preserve `status`/`statusText`/`headers` on streamed `Response`, isolate per-caller abort with `registerAbortListener` + `settled` guard, notify every caller's `LoadingManager`
- `src/objects/InstancedMesh.js` — skip `determinant() === 0` instances and reset `_mesh.morphTargetInfluences = undefined` (fixes `origin/dev` `#36112` leak)
- `src/animation/PropertyBinding.js` & `src/animation/AnimationMixer.js` — add `buildNodeCache( root )` and optional `nodeCache` param for $O(T + N)$ clip binding
- `src/objects/Skeleton.js` — dirty-check `boneMatrices` before setting `boneTexture.needsUpdate = true`
- Unit tests updated: `BatchedMesh.tests.js`, `FileLoader.tests.js`, `InstancedMesh.tests.js`, `Skeleton.tests.js`, `PropertyBinding.tests.js`

### Verification Runs
| Check | Command | Result |
| --- | --- | --- |
| **TDD Red Phase (pre-fix)** | `node benchmarks/run_qunit.mjs ...` (5 target files) | `16 passed, 8 failed` (all 8 new regression assertions failed as expected) |
| **TDD Green Phase (post-fix)** | `node benchmarks/run_qunit.mjs ...` (9 test files) | **`78 passed`, `0` failures in all 5 PR suites** (`BatchedMesh`, `FileLoader`, `InstancedMesh`, `Skeleton`, `PropertyBinding`, `AnimationMixer`, `Mesh`, `SkinnedMesh` 100% pass; 2 unrelated `run_qunit.mjs` shim diffs in `Object3D.tests.js` `clone`/`copy` printed identical JSON) |
| **ESLint (`core`, `addons`, `test`)** | `npm run lint-core && lint-addons && lint-test` | **Exit 0 — 0 errors, 0 warnings** |
| **Rollup Build** | `npm run build` | **Exit 0 — `created build in 730ms`** |

### Upstream Before / After Metrics (`benchmarks/upstream_before_after.mjs`)
| PR | Metric | Before | After | Gain |
| --- | --- | ---: | ---: | --- |
| PR #1 | `BatchedMesh` `ArrayCamera` behind-camera visible count | `1` | `0` | Exact parity (`0.335 ms` / 10k sorted) |
| PR #2 | `FileLoader` streamed `blob.type` | `""` | `"text/plain;charset=utf-8"` | Headers preserved |
| PR #2 | `FileLoader` coalesced abort (caller B) & `LoadingManager` B | `AbortError`, `0/0` | `"shared"`, `1/1` | Isolated + balanced |
| PR #3 | `InstancedMesh.raycast()` (10k inst, 9,999 zero-scale, 50 rays) | `351.23 ms` (`7.025 ms/ray`) | `9.38 ms` (`0.188 ms/ray`) | **37.4× faster** |
| PR #3 | `InstancedMesh` morph leak (`origin/dev` `#36112`) | `2` false hits | `0` hits | Fixed |
| PR #4 | `PropertyBinding` 500 tracks / 1,000-node rig | `5.848 ms` | `0.077 ms` | **76.0× faster** |
| PR #5 | `Skeleton.update()` redundant GPU uploads (64 bones, 1k idle frames) | `1,000` | `0` | 100% eliminated |

---

## 2. Track 2 — `ather3d` v0.2.0 Verification

### Verification Runs
| Check | Command | Result |
| --- | --- | --- |
| Strict TypeScript typecheck | `npm run typecheck` (`tsc --noEmit`, core + `packages/tsconfig.json`) | **Exit 0 — 0 errors** (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noUnusedLocals`, `noUnusedParameters`, `verbatimModuleSyntax`) |
| Unit & integration test suite (core) | `npm run test:core` (`esbuild` + `node --test`) | **Exit 0 — 19 / 19 passed** |
| Three.js independence guard | `npm run check:independence` (also runs inside `npm test`) | **Exit 0 — no `three` / `@types/three` / `upstream/three.js` reference in manifest, `src/`, `examples/`, `tests/` or `dist/`** |
| Companion packages: MCP server, CodeMode sandbox, devtools bridge | `npm run test:companions` (also inside `npm test`) | **Exit 0 — 13 / 13 passed** (see `DEVTOOLS_MCP_CODEMODE.md` §7) |
| Zero leakage of companions into core / production bundles | `npm run check:isolation` (also inside `npm test`) | **Exit 0 — `DEV=false` app bundle contains no bridge code** |
| Bundle size & head-to-head bench (audit tooling; needs local `upstream/three.js`) | `npm run audit:bench-vs-three` | **Exit 0** |
| Browser demo build | `npm run build:demo` | **Exit 0** — `dist/browser-demo.js`, 176.6 KB minified (it shows every shading model, so none of them tree-shake out) |
| Live browser smoke check | Headless Chrome 159 loading `examples/browser-demo.html` over loopback HTTP, with and without `?backend=webgl2` | **Pass on both backends** — textured cube, PBR sphere, instanced floor and shadows render; the frames animate; no page errors and no WebGPU or WebGL errors in the console |

### Test Coverage (`tests/ather3d.test.ts`)
1. `ResourceHandle` ref-counting & `Symbol.dispose` preserve shared assets and drop `allocatedBytes` and `liveCount` to `0`.
2. `MaterialGraph` compiles the identical PBR + shadow AST to valid WGSL (`@vertex`, `@fragment`, `textureSampleCompare`) and valid GLSL 300 es (`#version 300 es`, `sampler2DShadow`).
3. `MeshBVH` matches brute-force Möller–Trumbore across 100 random rays on a sphere (`< 1e-4` distance tolerance).
4. `SceneNode` dirty-epoch updates skip clean subtrees (`0` visited when clean, `3` visited when 1 leaf moves in a 53-node tree) and 64-bit `bigint` layer masks distinguish bit `40` from bit `8`.
5. `HeadlessMockBackend` replays retained descriptors on `simulateDeviceLoss()` and restores live buffers/textures/shaders/pipelines.
6. Zero-copy `importThreeScene()` shares the exact `Float32Array` backing buffer from a Three.js-shaped plain-object scene (no Three.js code loaded) and deduplicates shared geometry into one handle, `parseGLB()` parses binary glTF 2.0 containers, and `runMinimalPBRCube()` renders shadow + main passes (12 triangles) and exits with `0` leaked GPU bytes.
7. `OrbitController` keeps its look-at orientation across `scene.update()` and `renderer.render()`.
8. The renderer uploads per-object model and normal matrices, caches one pipeline per material permutation, sorts transparent meshes back to front and derives the light direction from the light node.
9. `WebGPUBackend` encodes shadow and main render passes against a mock `GPUDevice` and submits them to the queue.
10. Every WebGPU draw reads its own uniforms. A mock queue that only runs draws at `submit()` renders 70 boxes, which forces the uniform ring buffer to grow mid-pass.
11. `WebGL2Backend` compiles and links GLSL 300 es, binds the shadow framebuffer, issues instanced draws with per-instance matrix attributes, and recovers on context loss.
12. `loadGLB` builds a textured, hierarchical PBR scene that the BVH can raycast. An aborted load and `dispose()` both leave `0` bytes allocated. Base-color textures load as sRGB and metallic-roughness textures as linear, including a texture shared by both.
13. WebGPU device-loss recovery acquires a new device, rebuilds the depth texture, uses per-texture samplers and caches the frame bind group.
14. Partial `writeBuffer` calls are merged so replay restores exact buffer contents, and WebGL 2 uploads `rgba16float` data with the right pixel type.
15. `loadGLTF` decodes `data:` URI images, skips point and line primitives and triangulates triangle strips.
16. `WebGPUBackend` recovers automatically on `device.lost`, shares one in-flight recovery between concurrent callers, refuses to reuse a lost injected device, and honors `autoRecover: false`.
17. Percent-encoded `data:` URIs keep raw binary bytes, and relative image URIs resolve against `baseUri`.
18. WebGPU mipmaps average sRGB channels in linear space, `writeTexture` regenerates every mip level, and `Uint8ClampedArray` pixel data gets its full mip chain.
19. `HeadlessMockBackend.writeBuffer` rejects out-of-bounds writes and never modifies the caller's `initialData`.

### Head-to-Head Results vs. Three.js `r188`
All figures were re-measured on 2026-12-26: `ather3d`'s with `npm run audit:bench-vs-three`, and Three.js's bundle sizes with `benchmarks/bundle_audit.mjs` on the sources of the `r188` tag (`npm run audit:setup` fetches Three.js r188 and `three-mesh-bvh` into the gitignored `upstream/` folder). Timing rows are medians, given as typical values with the range seen over 4 runs. BVH query times are averaged over 1,001 fixed rays (the axis ray plus 1,000 seeded random rays), because a single sub-microsecond query is close to the timer's own overhead. Earlier versions of this table timed one repeated axis ray, which made ather3d look slower than it is (`0.007 ms` instead of about `0.001 ms`).

| Benchmark | Three.js `r188` | `ather3d` | Factor |
| --- | ---: | ---: | --- |
| Shadowed PBR Cube — Minified | `522.53 KB` (WebGL) / `800.54 KB` (WebGPU) | **`76.01 KB`** | **6.9× / 10.5× smaller** |
| Shadowed PBR Cube — Gzip (lvl 9) | `125.61 KB` (WebGL) / `215.06 KB` (WebGPU) | **`25.15 KB`** | **5.0× / 8.6× smaller** |
| Shadowed PBR Cube — Brotli | `102.50 KB` (WebGL) / `173.65 KB` (WebGPU) | **`21.39 KB`** | **4.8× / 8.1× smaller** |
| 100k-tri Raycast vs. `three-mesh-bvh` (both SAH BVHs; per ray, 1,001 rays) | `~1.3 µs` (1.1–1.6) | **`~0.9 µs`** (0.8–1.0) | **1.2–2.1× faster**, 0 nearest-hit mismatches |
| BVH Build (`99,904` tris) vs. `three-mesh-bvh` (SAH) | `~58 ms` (57–61) | **`~44 ms`** (43–44) | **~1.3× faster** |
| 100k-tri Raycast vs. core `Raycaster` (brute force, no BVH) | `~4.8 ms` | **`~0.9 µs`** | **~4,700–6,500× faster** |
| 10,001-node Matrix Update (10 dirty leaves) | `~0.3 ms` (`10,001` visited) | **`~0.004 ms`** (`12` visited) | **60–75× faster** |

---

## 3. Known Limitations & Next Steps
- `ather3d` `0.2.0` renders in the browser on WebGPU and WebGL 2 (checked in headless Chrome). The GPU unit tests use mock devices, so real driver behavior is covered only by the browser smoke check.
- Not yet exercised in a real browser: orbit controls (drag and scroll) and actual GPU device or context loss. Both are covered only by mock tests.
- Still planned for `v0.5`: clustered Forward+ lighting, render-graph target aliasing, progressive glTF streaming, and KTX2 / Meshopt decoders. The glTF loader doesn't yet handle skins, animations, morph targets or extensions. *(As of `0.2.0`. Since then, the KTX2 and meshopt decoders, skins, animations, morph targets and glTF extensions have shipped; clustered lighting is still planned.)*
- On the upstream track, `Object3D.tests.js` was only verified via our Node QUnit shim (`benchmarks/run_qunit.mjs`), not headless Chromium (`puppeteer`), because `--ignore-scripts` skipped the 300 MB browser binary download during setup. Running `npm run test-unit` in a Chromium-enabled CI runner is recommended before submitting the PRs upstream.
