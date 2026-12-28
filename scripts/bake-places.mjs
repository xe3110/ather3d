// Makes the demo site's places (assets/places/<name>.{webp,hdr,json}) from Poly Haven panoramas (CC0,
// https://polyhaven.com): the photo that is seen, the light in it, and what ties the two together. The results are
// committed; run this only to change them:
//   node scripts/bake-places.mjs <name> <1k .hdr> <tone-mapped .jpg>
// Needs ffmpeg and cwebp. The sun is taken out of the light image and written as a light of its own, so that it casts
// shadows; both are scaled so that things lit by them match the photo.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeRGBE } from '../src/renderer/hdr.ts';

/**
 * `width`, `quality`: the photo's. `gamma`: brightens a dark photo. `sun`: how many times brighter than the sky's average
 * counts as sun (about 1 for an overcast sky, whose brightest part then casts the shadows). `exposure`: of what stands in
 * the place, against the photo's ground.
 */
const SETTINGS = {
	plaza: { panorama: 'canary_wharf', width: 6144, quality: 60, gamma: 1.45, sun: 1.3, exposure: 1.25 },
	meadow: { panorama: 'meadow_2', width: 5120, quality: 42, gamma: 1, sun: 2.5, exposure: 0.5 },
};
const [name, hdrFile, photo] = process.argv.slice(2), settings = SETTINGS[name];
if (!photo || !settings) throw new Error(`usage: node scripts/bake-places.mjs <${Object.keys(SETTINGS).join(' | ')}> <light .hdr> <photo .jpg>`);
const grade = `eq=gamma=${settings.gamma}`;
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../assets/places');
mkdirSync(out, { recursive: true });
const tmp = mkdtempSync(path.join(tmpdir(), 'place-'));

const { width: W, height: H, data } = decodeRGBE(readFileSync(hdrFile));
const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/** The direction of a texel, and the solid angle it covers. */
const dir = (x, y) => {
	const theta = ((y + 0.5) / H) * Math.PI, phi = ((x + 0.5) / W - 0.5) * 2 * Math.PI;
	return [Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi), Math.sin(theta) * (Math.PI / H) * ((2 * Math.PI) / W)];
};

// The sun, or the brightest part of an overcast sky: what is far brighter than the sky's average.
let sky = 0, skyArea = 0;
for (let y = 0; y < H / 2; y++) for (let x = 0; x < W; x++) {
	const i = (y * W + x) * 4, w = dir(x, y)[3];
	sky += Math.min(lum(data[i], data[i + 1], data[i + 2]), 50) * w;
	skyArea += w;
}
const limit = (sky / skyArea) * settings.sun, sun = [0, 0, 0], toward = [0, 0, 0];
for (let y = 0; y < H / 2; y++) for (let x = 0; x < W; x++) {
	const i = (y * W + x) * 4, l = lum(data[i], data[i + 1], data[i + 2]);
	if (l <= limit) continue;
	const d = dir(x, y), over = 1 - limit / l;
	for (let c = 0; c < 3; c++) {
		sun[c] += data[i + c] * over * d[3];
		toward[c] += d[c] * l * over * d[3];
		data[i + c] *= 1 - over;
	}
}
const length = Math.hypot(...toward), at = toward.map((v) => v / length);

// What falls on level ground from the sky without the sun, and how bright the ground (30 to 60 degrees down) is in both images.
const level = [0, 0, 0], ground = [0, 0, 0], seen = [0, 0, 0];
const small = execFileSync('ffmpeg', ['-v', 'error', '-i', photo, '-vf', `scale=${W}:${H}:flags=area,${grade}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 28 });
const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
let area = 0;
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
	const i = (y * W + x) * 4, d = dir(x, y);
	if (d[1] > 0) for (let c = 0; c < 3; c++) level[c] += data[i + c] * d[1] * d[3];
	else if (y / H > 2 / 3 && y / H < 5 / 6) {
		area += d[3];
		for (let c = 0; c < 3; c++) (ground[c] += data[i + c] * d[3]), (seen[c] += linear(small[(y * W + x) * 3 + c] / 255) * d[3]);
	}
}
// ather3d's default tone curve, backwards: the light that shows as `y`.
const untone = (y) => {
	const a = 2.51 - 2.43 * y, b = 0.03 - 0.59 * y, c = -0.14 * y;
	return (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a);
};
const scale = (settings.exposure * untone(lum(...seen) / area)) / (lum(...ground) / area);

// The light image, 128 x 64, as flat RGBE.
const w = 128, h = 64, step = W / w, rgbe = Buffer.alloc(w * h * 4);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
	const sum = [0, 0, 0];
	for (let j = 0; j < step; j++) for (let i = 0; i < step; i++) for (let c = 0; c < 3; c++) sum[c] += data[((y * step + j) * W + x * step + i) * 4 + c];
	const v = sum.map((s) => (s / step / step) * scale), e = Math.ceil(Math.log2(Math.max(...v, 1e-9)) + 1e-6);
	rgbe.set([...v.map((s) => Math.min(255, Math.floor((s / 2 ** e) * 256))), e + 128], (y * w + x) * 4);
}
writeFileSync(path.join(out, `${name}.hdr`), Buffer.concat([Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${h} +X ${w}\n`), rgbe]));

const round = (a) => a.map((v) => +v.toFixed(4));
const light = sun.map((v) => v * scale), sky0 = level.map((v) => v * scale);
// `ground`: what the photo's ground is multiplied by, so that lit by both lights it looks as in the photo.
const info = { sun: round(at), light: round(light), ground: round(light.map((v, c) => Math.PI / (v * Math.max(at[1], 0) + sky0[c]))) };
writeFileSync(path.join(out, `${name}.json`), JSON.stringify(info));

const png = path.join(tmp, 'photo.png');
execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', photo, '-vf', `scale=${settings.width}:-1:flags=lanczos,${grade},format=rgb24`, '-frames:v', '1', png]);
execFileSync('cwebp', ['-quiet', '-m', '6', '-mt', '-q', String(settings.quality), '-noalpha', png, '-o', path.join(out, `${name}.webp`)]);
rmSync(tmp, { recursive: true, force: true });
console.log(name, JSON.stringify(info), 'sky on the ground', round(sky0), 'elevation', ((Math.asin(at[1]) * 180) / Math.PI).toFixed(1), 'exposure', scale.toFixed(3), 'photo', `${(readFileSync(path.join(out, `${name}.webp`)).length / 1024).toFixed(0)} KB`);
