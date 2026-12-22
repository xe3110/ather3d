# Upstream PR Candidates & Architectural RFCs — Three.js (`dev` / post-`r188`)

> Branch: `fix/audit-top-5` (branched from `origin/dev` commit `a0a285b`, 12 commits ahead of `r188`).  
> Verification: All 5 PRs implemented with TDD (failing regression test first → minimal fix → passing test → ESLint `lint-core`, `lint-addons`, `lint-test` **0 errors** → Rollup `build` **0 errors** in 730 ms).

---

## Summary of Before / After Benchmarks

| PR | Area | Metric | Before (`origin/dev`) | After (`fix/audit-top-5`) | Improvement |
| --- | --- | --- | ---: | ---: | --- |
| **PR #1** | `BatchedMesh` + `FrustumArray` | `ArrayCamera` behind-camera visible count (`world z=+5`, `local z=-5`) | `1` (wrong) | **`0`** (exact parity) | Bug fixed + `O(K)` sub-cam frustum transform (`0.335 ms` / 10k sorted instances) |
| **PR #2** | `FileLoader` | Streamed `blob.type` (`Content-Type: text/plain; charset=utf-8`) | `""` (stripped) | **`"text/plain;charset=utf-8"`** | Headers preserved |
| **PR #2** | `FileLoader` | Coalesced URL abort (`loaderA.abort()`) | `loaderB` got `AbortError` | **`loaderB` received `"shared"`** | Isolated abort |
| **PR #2** | `FileLoader` | Duplicate caller `LoadingManager` `itemStart`/`itemEnd` | `0 / 0` | **`1 / 1`** | Balanced progress |
| **PR #3** | `InstancedMesh` | Raycast 10k instances (9,999 zero-scale hidden, 50 rays) | `351.23 ms` (`7.025 ms/ray`) | **`9.38 ms` (`0.188 ms/ray`)** | **37.4× faster** |
| **PR #3** | `InstancedMesh` | `origin/dev` `#36112` morph leak onto unmorphed mesh | `2` false hits | **`0` hits** | State leak fixed |
| **PR #4** | `PropertyBinding` + `AnimationMixer` | Bind 500 tracks on 1,000-node rig | `5.848 ms` ($O(T \times N)$) | **`0.077 ms`** ($O(T + N)$) | **76.0× faster** |
| **PR #5** | `Skeleton` | Redundant `boneTexture.needsUpdate` (64 bones, 1,000 idle frames) | `1,000` uploads | **`0` uploads** | 100% eliminated |
| **PR #5** | `Object3D.toJSON` | Dead `BatchedMesh` keys (`drawRanges`, `reservedRanges`) | Present (`undefined`) | **Omitted** | Clean JSON |

---

## PR #1 — `FrustumArray` / `BatchedMesh`: Transform `ArrayCamera` frustums into local space & guard undefined material

- **Target branch:** `mrdoob/three.js:dev`
- **Files modified:**
  - `src/math/FrustumArray.js` (add optional `matrixWorld = null` parameter to `setFromArrayCamera( cameraArray, matrixWorld = null )`)
  - `src/objects/BatchedMesh.js` (pass `this.matrixWorld` to `frustum.setFromArrayCamera( camera, this.matrixWorld )`; add `if ( this.material === undefined ) return;` in `raycast()`)
  - `src/core/Object3D.js` (remove dead `object.drawRanges = this._drawRanges` and `object.reservedRanges = this._reservedRanges`)
  - `test/unit/src/objects/BatchedMesh.tests.js` (3 new QUnit regression tests including `sortObjects = true` depth-order parity)
- **Root cause:** `frustum.setFromArrayCamera( camera )` built world-space planes while both `BatchedMesh._updateDrawParameters` loops tested local-space instance spheres (`_cameraPosition` and `_forward` are also local-space). Passing `this.matrixWorld` once per sub-camera fixes both frustum culling and depth sorting in $O(K)$ instead of $O(N)$.
- **Backward compatibility:** 100% compatible (`matrixWorld = null` default keeps existing callers unchanged).
- **QUnit tests:** All 7 `BatchedMesh` tests pass (3 new tests failed before fix).

## PR #2 — `FileLoader`: Preserve response headers, isolate coalesced aborts, and notify every `LoadingManager`

- **Target branch:** `mrdoob/three.js:dev`
- **Linked issues/PRs:** Follow-up to `#20705` / `#31276` (which added `AbortController` to `FileLoader` in `r179`).
- **Files modified:**
  - `src/loaders/FileLoader.js`
  - `test/unit/src/loaders/FileLoader.tests.js` (2 new async QUnit regression tests)
- **Root cause:**
  1. `new Response( stream )` dropped `status`, `statusText`, and `headers`, breaking `blob.type`.
  2. Coalesced duplicate callers shared Caller A's `AbortSignal`, so aborting one caller killed all other callers sharing the URL.
  3. Duplicate callers returned before calling `this.manager.itemStart( url )` / `itemEnd( url )`, leaving secondary `LoadingManager` instances out of sync.
- **Minimal fix:** Encapsulated per-caller abort registration in a local `registerAbortListener` helper, added `settled` guard so a throwing user `onLoad` does not double-fire `onError`/`itemEnd`, aborted the underlying `fetch` only when `activeCount === 0`, and passed `{ status, statusText, headers }` to `new Response()`.
- **Backward compatibility:** 100% compatible.
- **QUnit tests:** All 4 `FileLoader` tests pass (both new tests failed before fix).

## PR #3 — `InstancedMesh`: Skip zero-determinant instances & reset shared `_mesh.morphTargetInfluences`

- **Target branch:** `mrdoob/three.js:dev`
- **Linked issues/PRs:** Fixes regression introduced in `origin/dev` `#36112`.
- **Files modified:**
  - `src/objects/InstancedMesh.js` (`if ( _instanceLocalMatrix.determinant() === 0 ) continue;` and `_mesh.morphTargetInfluences = undefined;` after loop)
  - `test/unit/src/objects/InstancedMesh.tests.js`
- **Root cause:** Zero-scale hidden instances caused singular matrix inversions and full `_mesh.raycast()` calls; `#36112` left `_mesh.morphTargetInfluences` populated on the module-level singleton `_mesh`.
- **Backward compatibility:** 100% compatible.
- **Benchmark:** `351.23 ms → 9.38 ms` for 50 rays over 10k instances (9,999 hidden) — **37.4× faster**.

## PR #4 — `PropertyBinding` / `AnimationMixer`: Add `buildNodeCache()` for $O(T + N)$ clip binding

- **Target branch:** `mrdoob/three.js:dev`
- **Files modified:**
  - `src/animation/PropertyBinding.js` (add `static buildNodeCache( root )` + optional `nodeCache = null` param on `constructor`, `create`, `findNode`)
  - `src/animation/AnimationMixer.js` (build `nodeCache` once in `_bindAction` when `nTracks > 1 && ! root.isAnimationObjectGroup`)
  - `test/unit/src/animation/PropertyBinding.tests.js`
- **Root cause:** `findNode()` ran an uncached DFS subtree scan for every single track.
- **Backward compatibility:** 100% compatible; preserves exact DFS first-match order and skeleton-bone priority.
- **Benchmark:** `5.848 ms → 0.077 ms` on 500 tracks / 1,000-node rig — **76.0× faster**.

## PR #5 — `Skeleton`: Only mark `boneTexture.needsUpdate = true` when bone matrices actually change

- **Target branch:** `mrdoob/three.js:dev`
- **Files modified:**
  - `src/objects/Skeleton.js` (track `changed` while copying `_offsetMatrix.elements` to `boneMatrices`)
  - `test/unit/src/objects/Skeleton.tests.js`
- **Root cause:** `Skeleton.update()` unconditionally bumped `boneTexture.needsUpdate = true` on every frame even for completely static/idle rigs.
- **Backward compatibility:** 100% compatible (`computeBoneTexture()` still sets initial `needsUpdate = true`).
- **Benchmark:** `1,000 → 0` redundant GPU uploads over 1,000 idle frames.

---

## Larger Architectural RFC Proposals (For Three.js GitHub Discussions)

### RFC-1: End-to-End `AbortSignal` Propagation in `GLTFLoader`, `DRACOLoader`, and `KTX2Loader`
- **Problem:** `GLTFLoader` (5,009 LOC), `DRACOLoader`, and `KTX2Loader` have zero `AbortSignal` / `abort()` support; SPA route changes leak decoded `ImageBitmap`s and waste worker cycles.
- **Proposal:** Thread optional `AbortSignal` from `LoadingManager.abortController` (or per-call options) into sub-resource loads and worker queues, invoking `.close()` on orphaned `ImageBitmap`s when cancelled mid-parse.

### RFC-2: Opt-in `disposeHierarchy( root, options )` Addon & `RenderObjects` Retention Docs
- **Problem:** `Object3D.dispose()` (`r186` `#34141`) only dispatches an event; `WebGPURenderer`'s `RenderObjects._renderObjects` retains strong refs until explicit disposal on object/material/geometry.
- **Proposal:** Keep core `Object3D.dispose()` non-destructive for shared resources, add a small `examples/jsm/utils/DisposeUtils.js` helper with `Set`-deduplicated traversal (`{ geometries, materials, textures, skeletons }`), and document `RenderObjects` retention in the official lifecycle guide.

### RFC-3: Opt-in Descriptor-Based WebGPU `device.lost` Recovery Layer
- **Problem:** `WebGPUBackend.init()` (`src/renderers/webgpu/WebGPUBackend.js:264–278`) emits `renderer.onDeviceLost` without rebuilding buffers, textures, or pipelines.
- **Proposal:** Track lightweight creation descriptors in a separate opt-in recovery controller (preserving zero overhead for apps that handle reload manually) to enable automatic device/adapter re-acquisition and replay on GPU resets.
