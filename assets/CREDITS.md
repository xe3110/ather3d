# Where the demo site's assets come from

None of these files is part of the `ather3d` npm package.

| Files | Source | License |
|---|---|---|
| `people/*.glb`: the people and their motion-captured clips | [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox), converted by `scripts/bake-people.mjs`; their eyes and lashes are made by `scripts/bake-eyes.mjs` | MIT, © 2020 Microsoft: [people/LICENSE.md](people/LICENSE.md) |
| `places/plaza.*`, `places/meadow.*` | [Poly Haven](https://polyhaven.com): Canary Wharf and Meadow 2, converted by `scripts/bake-places.mjs` | CC0 |
| `nature/plants.glb`: grass, celandine, dandelion, rock | [Poly Haven](https://polyhaven.com), converted by `scripts/bake-nature.mjs` | CC0 |
| `nature/red-deer.glb`, `draft-horse.glb`, `farm-dog.glb`, `crow.glb` | [Fur Loop](https://github.com/offbyone1/fur-loop), with eyes, noses and the horse's mane and tail redone by `scripts/bake-animals.mjs`; its mammals use skeletons and animations by [Quaternius](https://quaternius.com) | CC0 |
| `logo.svg` | ather3d | MIT, as the rest of the project |
