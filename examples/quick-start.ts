import { OrbitController } from 'ather3d/controls';
import { SceneGraph, SceneNode } from 'ather3d/core';
import { WebGL2Backend } from 'ather3d/hal'; // or WebGPUBackend
import { Renderer, createBoxGeometry, registerMaterial, uploadGeometry } from 'ather3d/renderer';

const canvas = document.querySelector('canvas')!;
const renderer = new Renderer({ backend: new WebGL2Backend(canvas) });
await renderer.init();
const scene = new SceneGraph();
const geometry = uploadGeometry(scene, renderer, 'Cube', createBoxGeometry(1.5));
const material = registerMaterial(scene, 'Blue', { baseColor: [0.22, 0.56, 0.96, 1], metallic: 0.25, roughness: 0.4, castsShadow: true });
const camera = new SceneNode({ attachment: { kind: 'camera', fovRad: 1, near: 0.1, far: 100, reverseZ: true } });
scene.add(new SceneNode({ attachment: { kind: 'mesh', geometry, material, castShadow: true, receiveShadow: true } }));
scene.add(new SceneNode({ position: [5, 10, 5], attachment: { kind: 'directional-light', color: [1, 1, 1], intensity: 3, castShadow: true } }));
scene.add(camera);
const orbit = new OrbitController(camera, canvas, { radius: 5 });
const frame = () => {
	orbit.update();
	renderer.render(scene, camera, canvas.width / canvas.height);
	requestAnimationFrame(frame);
};
frame();
