// The demo site's file formats route (/file-formats/): files of other programs, written by code (samples.ts) or the
// visitor's own, opened by ather3d/formats, and saved again in others. Each format's reader loads when it is first used.
import { SceneNode, physicalMaterial } from '../src/core/index.ts';
import { transformAABB, type AABB } from '../src/math/index.ts';
import { buildModel, type LoadedModel, type ModelReader } from '../src/formats/load.ts';
import { createStage, type DemoUI } from './stage.ts';

/** Each kind of file, by its ending. Importing one reader at a time keeps the others off the page. */
const READERS: Readonly<Record<string, () => Promise<ModelReader>>> = {
	fbx: async () => (await import('../src/formats/fbx.ts')).fbx,
	usd: async () => (await import('../src/formats/usd.ts')).usd,
	dae: async () => (await import('../src/formats/collada.ts')).collada,
	kmz: async () => (await import('../src/formats/collada.ts')).kmz,
	step: async () => (await import('../src/formats/step.ts')).step,
	iges: async () => (await import('../src/formats/iges.ts')).iges,
	ifc: async () => (await import('../src/formats/ifc.ts')).ifc,
	'3dm': async () => (await import('../src/formats/rhino.ts')).rhino,
	lwo: async () => (await import('../src/formats/lwo.ts')).lwo,
	'3mf': async () => (await import('../src/formats/print.ts')).threemf,
	amf: async () => (await import('../src/formats/print.ts')).amf,
	'3ds': async () => (await import('../src/formats/3ds.ts')).tds,
	ply: async () => (await import('../src/formats/ply.ts')).ply,
	pcd: async () => (await import('../src/formats/points.ts')).pcd,
	xyz: async () => (await import('../src/formats/points.ts')).xyz,
	bvh: async () => (await import('../src/formats/bvh.ts')).bvh,
	vox: async () => (await import('../src/formats/vox.ts')).vox,
	wrl: async () => (await import('../src/formats/vrml.ts')).vrml,
	x3d: async () => (await import('../src/formats/vrml.ts')).x3d,
	ldr: async () => (await import('../src/formats/ldraw.ts')).ldraw,
	md2: async () => (await import('../src/formats/md2.ts')).md2,
	vtk: async () => (await import('../src/formats/vtk.ts')).vtk,
	off: async () => (await import('../src/formats/off.ts')).off,
	pdb: async () => (await import('../src/formats/pdb.ts')).pdb,
	gcode: async () => (await import('../src/formats/gcode.ts')).gcode,
	svg: async () => (await import('../src/formats/svg.ts')).svg,
	nrrd: async () => (await import('../src/formats/nrrd.ts')).nrrd,
};
const ALSO: Readonly<Record<string, string>> = { usdz: 'usd', usda: 'usd', usdc: 'usd', stp: 'step', igs: 'iges', x3dv: 'wrl', mpd: 'ldr', dat: 'ldr', vtp: 'vtk', nc: 'gcode', gco: 'gcode' };

/** The box around what shows under `node`. */
function around(node: SceneNode): AABB {
	const all: AABB = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }, box: AABB = { min: [0, 0, 0], max: [0, 0, 0] };
	node.updateWorldMatrices();
	const visit = (n: SceneNode): void => {
		if (!n.visible) return;
		if (n.attachment?.kind === 'mesh') {
			const { geometry, instances, instanceBounds } = n.attachment, from = instanceBounds ?? geometry.value.bounds;
			for (let i = 0; i < (instances && !instanceBounds ? instances.length / 16 : 1); i++) {
				transformAABB(box, from, instances && !instanceBounds ? instances.subarray(i * 16, i * 16 + 16) : IDENTITY);
				transformAABB(box, { min: [...box.min], max: [...box.max] }, n.worldMatrix);
				for (let k = 0; k < 3; k++) (all.min[k] = Math.min(all.min[k]!, box.min[k]!)), (all.max[k] = Math.max(all.max[k]!, box.max[k]!));
			}
		}
		n.children.forEach(visit);
	};
	visit(node);
	return all;
}
const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

export async function mountFormatsDemo(canvas: HTMLCanvasElement, preferred: 'webgpu' | 'webgl2', ui: DemoUI): Promise<{ dispose(): void; backendKind: string }> {
	const stage = await createStage(canvas, preferred, { radius: 6, target: [0, 1.25, 0], theta: 0.5, phi: 1.2 });
	const { scene, orbit } = stage;
	const holder = new SceneNode({ name: 'Model' });
	scene.add(holder);
	let model: LoadedModel | null = null, name = '', turn = 0, gone = false;

	/** Sizes what shows to stand on the floor, 2.5 high or 4 wide at most. */
	const fit = (): void => {
		holder.setScale(1, 1, 1).setPosition(0, 0, 0);
		const { min, max } = around(holder), size = max.map((v, k) => v - min[k]!) as [number, number, number];
		if (!(size[0] >= 0)) return;
		const s = Math.min(2.5 / (size[1] || 1e-9), 4 / (Math.max(size[0], size[2]) || 1e-9));
		holder.setScale(s, s, s).setPosition(-((min[0] + max[0]) / 2) * s, 0.02 - min[1] * s, -((min[2] + max[2]) / 2) * s);
		orbit.target[1] = (size[1] * s) / 2;
	};
	const open = async (file: Uint8Array, called: string, others: ReadonlyMap<string, File> = new Map()): Promise<void> => {
		const mine = ++turn, ending = /\.(\w+)$/.exec(called)?.[1]?.toLowerCase() ?? '', reader = READERS[ALSO[ending] ?? ending];
		if (!reader) return ui.status(`No reader here for .${ending} files.`);
		ui.status(`Opening ${called}…`);
		try {
			const format = await reader(), from = performance.now();
			const next = await buildModel(file, new URL(encodeURIComponent(called), document.baseURI).href, format, scene, stage.renderer, {
				physical: physicalMaterial,
				lights: false,
				onWarning: () => {},
				// Pictures and parts the file names: from those opened with it, and nowhere else.
				loadUri: async (uri) => {
					const part = others.get(decodeURIComponent(uri.split(/[\\/]/).pop()!).toLowerCase());
					if (!part) throw new Error(`${uri} wasn't opened with it`);
					return new Uint8Array(await part.arrayBuffer());
				},
			});
			if (mine !== turn || gone) return next.dispose();
			stage.mixer.stopAll();
			if (model) stage.mixer.uncacheRoot(model.root);
			model?.dispose();
			model = next;
			holder.setQuaternion(0, 0, 0, 1);
			name = called.replace(/\.\w+$/, '');
			holder.setScale(1, 1, 1).setPosition(0, 0, 0).add(next.root);
			fit();
			if (next.animations[0]) stage.mixer.clipAction(next.animations[0]).play();
			sheets.hidden = !next.root.children.some((n) => /^sheet/.test(n.name ?? ''));
			sheets.setAttribute('aria-pressed', 'false');
			ui.status(`${called}: ${(file.length / 1024).toFixed(1)} KB, read in ${Math.round(performance.now() - from)} ms${next.warnings.length ? `. Note: ${next.warnings[0]}${next.warnings.length > 1 ? ` (and ${next.warnings.length - 1} more)` : ''}` : ''}`);
		} catch (error) {
			if (mine === turn) ui.status(`${called} didn't open: ${error instanceof Error ? error.message : String(error)}`);
		}
	};
	const { flangeSTEP, bracketIGES, houseIFC, posterSVG, patternsLWO, buckyballPDB } = await import('./samples.ts');
	const samples = [['STEP', 'flange.step', flangeSTEP, 0.6, 1.05], ['IGES', 'bracket.iges', bracketIGES, 0.6, 1.05], ['IFC', 'house.ifc', houseIFC, 0.5, 1.25], ['SVG', 'poster.svg', posterSVG, 0, 1.45], ['LightWave', 'patterns.lwo', patternsLWO, 0.15, 1.4], ['PDB', 'buckyball.pdb', buckyballPDB, 0.4, 1.3]] as const;
	ui.choice(samples.map(([label]) => label), (i) => {
		const [, file, make, theta, phi] = samples[i]!;
		Object.assign(orbit, { theta, phi, radius: 6 });
		void open(make(), file);
	});
	const picker = Object.assign(document.createElement('input'), { type: 'file', multiple: true });
	const take = async (files: readonly File[]): Promise<void> => {
		const known = (f: File): boolean => { const e = /\.(\w+)$/.exec(f.name)?.[1]?.toLowerCase() ?? ''; return (ALSO[e] ?? e) in READERS; }, main = files.find(known) ?? files[0];
		if (main) await open(new Uint8Array(await main.arrayBuffer()), main.name, new Map(files.map((f) => [f.name.toLowerCase(), f])));
	};
	picker.onchange = () => void take([...(picker.files ?? [])]);
	ui.button('Open your own…', () => picker.click());
	const sheets = ui.button('Drawing sheet', (b) => {
		const on = b.getAttribute('aria-pressed') !== 'true';
		b.setAttribute('aria-pressed', String(on));
		for (const n of model?.root.children ?? []) n.visible = /^sheet/.test(n.name ?? '') === on;
		// A sheet lies on the ground, as Z is up in its file: stand it up to be read.
		holder.setQuaternion(on ? Math.SQRT1_2 : 0, 0, 0, on ? Math.SQRT1_2 : 1);
		Object.assign(orbit, on ? { theta: 0, phi: Math.PI / 2, radius: 5 } : { theta: 0.6, phi: 1.05, radius: 6 });
		fit();
	}, false);
	sheets.hidden = true;
	ui.row();

	const save = (file: string, data: Uint8Array): void => {
		const url = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>]));
		Object.assign(document.createElement('a'), { href: url, download: file }).click();
		setTimeout(() => URL.revokeObjectURL(url), 10_000);
		ui.status(`Saved ${file}, ${(data.length / 1024).toFixed(1)} KB`);
	};
	const quiet = { onWarning: () => {} };
	const savers: Record<string, (root: SceneNode, m: LoadedModel) => Promise<Uint8Array>> = {
		glb: async (root, m) => (await import('../src/gltf/export.ts')).exportGLB(root, { ...quiet, animations: m.animations }),
		usdz: async (root, m) => (await import('../src/formats/write-usdz.ts')).exportUSDZ(root, { ...quiet, ...(m.animations[0] ? { animation: m.animations[0] } : {}) }),
		stl: async (root) => (await import('../src/formats/write-mesh.ts')).exportSTL(root, { ...quiet, scale: 1000 }),
		ply: async (root) => (await import('../src/formats/write-mesh.ts')).exportPLY(root, quiet),
		obj: async (root) => (await (await import('../src/formats/write-obj.ts')).exportOBJ(root, { ...quiet, name })).get(`${name}.obj`)!,
	};
	for (const [ending, write] of Object.entries(savers))
		ui.button(`Save ${ending.toUpperCase()}`, () => {
			if (!model) return;
			write(model.root, model).then((data) => save(`${name}.${ending}`, data), (error: unknown) => ui.status(`It didn't save: ${error instanceof Error ? error.message : String(error)}`));
		});
	const over = (e: DragEvent): void => e.preventDefault();
	const drop = (e: DragEvent): void => (e.preventDefault(), void take([...(e.dataTransfer?.files ?? [])]));
	canvas.addEventListener('dragover', over);
	canvas.addEventListener('drop', drop);
	stage.keep(() => (canvas.removeEventListener('dragover', over), canvas.removeEventListener('drop', drop)));
	ui.info(
		`<p><code>loadModel(url, step, scene, renderer)</code> opens what other programs save. You name the format, so an app carries only the readers it names. Here each one loads when you first pick it.</p>` +
			`<details><summary>More about it</summary>` +
			`<p>These six are written by code on this page: a <b>STEP</b> part with exact curved faces, an <b>IGES</b> bracket cut out of blocks (its <b>drawing sheet</b> hides the lines behind its faces, and has a view in perspective), an <b>IFC</b> house, an <b>SVG</b> poster, <b>LightWave</b> patterns painted onto their surfaces, and a molecule.</p>` +
			`<p><b>Your own files</b> open too, also by dropping them here: FBX, USD, Collada, Rhino, 3MF, 3DS, PLY, VRML, LDraw, VTK and more. Choose a model's pictures along with it. They stay on this device.</p></details>`,
	);
	return {
		backendKind: stage.backendKind,
		dispose() {
			gone = true;
			model?.dispose();
			stage.dispose();
		},
	};
}
