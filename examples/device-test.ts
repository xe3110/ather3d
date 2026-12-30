// The demo site's device test page (/device-test/): runs the GPU check (tests/gpu/check.ts) in whatever browser opens it
// and shows what passed. It is a page and a bundle of its own, so the demos don't load the checks.
//
// ?run=both, ?run=webgpu or ?run=webgl2 starts right away (what the buttons link to: a run needs a fresh page). A phone
// may close a tab that takes too much memory, and then loads it again: the page remembers where a run was, says so, and
// doesn't start over by itself.
import { runChecks, type Backend, type CheckResult, type Report } from '../tests/gpu/check.ts';

const NAMES: Record<Backend, string> = { webgpu: 'WebGPU', webgl2: 'WebGL 2' };
const KEY = 'ather3d-device-test';
const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

/** What the last run in this tab was doing, if it never finished. Storage can be off. */
const memory = {
	get: (): string | null => {
		try {
			return sessionStorage.getItem(KEY);
		} catch {
			return null;
		}
	},
	set: (v: string | null): void => {
		try {
			if (v === null) sessionStorage.removeItem(KEY);
			else sessionStorage.setItem(KEY, v);
		} catch {
			// Then a run that is cut short isn't noticed.
		}
	},
};

function note(text: string): void {
	const p = document.createElement('p');
	p.className = 'note';
	p.textContent = text;
	$('notes').append(p);
}

/** Some browsers (Brave, Firefox and Tor with fingerprinting protection) change pixels that are read back. */
function readsPixelsBack(): boolean {
	const c = document.createElement('canvas');
	c.width = c.height = 32;
	const ctx = c.getContext('2d')!;
	ctx.fillStyle = 'rgb(40, 120, 200)';
	ctx.fillRect(0, 0, 32, 32);
	return ctx.getImageData(0, 0, 32, 32).data.every((v, i) => v === [40, 120, 200, 255][i % 4]);
}

/** What this browser has, as label and value, and the backends it can run. */
async function inspect(): Promise<{ device: Record<string, string>; backends: Backend[] }> {
	const device: Record<string, string> = { Browser: navigator.userAgent, Screen: `${screen.width} × ${screen.height}, ${devicePixelRatio} pixels a point` };
	const backends: Backend[] = [];
	const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
	if (adapter) {
		backends.push('webgpu');
		const { vendor, architecture, description } = (adapter as unknown as { info?: Record<string, string> }).info ?? {};
		device['WebGPU'] = [vendor, architecture, description].filter(Boolean).join(' ') || 'yes';
	} else device['WebGPU'] = isSecureContext ? 'not available' : 'not available (it needs an https:// page, or localhost)';
	const gl = document.createElement('canvas').getContext('webgl2');
	if (gl) {
		backends.push('webgl2');
		const names = gl.getExtension('WEBGL_debug_renderer_info');
		device['WebGL 2'] = `${gl.getParameter(names ? names.UNMASKED_RENDERER_WEBGL : gl.RENDERER)}`;
		device['WebGL 2 limits'] = `${gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)} texture units, textures up to ${gl.getParameter(gl.MAX_TEXTURE_SIZE)}, ${gl.getParameter(gl.MAX_SAMPLES)}× antialiasing`;
		device['Shader integers'] = `${gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.MEDIUM_INT)!.rangeMin + 1} bits by default`;
		device['Shadow maps'] = gl.getExtension('OES_texture_float_linear') ? 'blended by the GPU' : 'blended in the shader';
		gl.getExtension('WEBGL_lose_context')?.loseContext();
	} else device['WebGL 2'] = 'not available';
	return { device, backends };
}

const text = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v));

/** The report as plain text: the device, then what failed. */
function describe(device: Record<string, string>, report: Report, ran: readonly Backend[], seconds: number): string {
	const lines = Object.entries(device).map(([k, v]) => `${k}: ${v}`);
	lines.push('');
	for (const b of ran) {
		const all = Object.entries(report.results[b]);
		const failed = all.filter(([, r]) => !r.ok);
		lines.push(`${NAMES[b]}: ${all.length - failed.length} of ${all.length} checks passed`, ...failed.map(([name, r]) => `  FAILED ${name}: ${text(r.detail)}`));
	}
	lines.push(`Took ${seconds.toFixed(0)} s`);
	const other = otherErrors(report);
	if (other.length) lines.push('', 'Errors:', ...other.map((e) => `  ${e}`));
	return lines.join('\n');
}
/** Shader and validation errors: a failed check's own error is listed with the check. */
const otherErrors = (report: Report): string[] => report.errors.filter((e) => !/ failed: |^fatal: |orthographic fog: /.test(e));

function item(name: string, r: CheckResult): HTMLLIElement {
	const li = document.createElement('li');
	li.textContent = name;
	if (!r.ok) {
		li.className = 'bad';
		const code = document.createElement('code');
		code.textContent = text(r.detail);
		li.append(code);
	}
	return li;
}

async function run(backends: readonly Backend[], device: Record<string, string>): Promise<void> {
	const verdict = $('verdict'), failures = $('failures');
	verdict.hidden = false;
	verdict.innerHTML = '<strong></strong><span></span>';
	const [title, line] = [verdict.children[0]!, verdict.children[1]!];
	title.textContent = 'Running… keep this page open';
	const lists = new Map(backends.map((b) => {
		const d = document.createElement('details');
		d.innerHTML = '<summary></summary><ul></ul>';
		d.firstElementChild!.textContent = NAMES[b];
		$('groups').append(d);
		return [b, { d, passed: 0, failed: 0 }];
	}));
	const total = (k: 'passed' | 'failed'): number => [...lists.values()].reduce((n, l) => n + l[k], 0);
	let stage = '';
	const show = (): void => void (line.textContent = `${stage}: ${total('passed')} passed${total('failed') ? `, ${total('failed')} failed` : ''}`);
	// Keeps a phone's screen on: it would pause the page.
	const wake = await navigator.wakeLock?.request('screen').catch(() => null);
	const start = performance.now();
	const report = await runChecks({
		backends,
		onStage(b, name) {
			stage = `${NAMES[b]}, ${name}`;
			memory.set(`${stage}, before its first check finished`);
			show();
		},
		onResult(b, name, r) {
			const l = lists.get(b)!;
			l[r.ok ? 'passed' : 'failed']++;
			l.d.lastElementChild!.append(item(name, r));
			l.d.firstElementChild!.textContent = `${NAMES[b]}: ${l.passed} of ${l.passed + l.failed} passed`;
			if (!r.ok) (failures.hidden = false), failures.lastElementChild!.append(item(`${NAMES[b]}: ${name}`, r));
			memory.set(`${stage}, after “${name}”`);
			show();
		},
	});
	const seconds = (performance.now() - start) / 1000;
	memory.set(null);
	await wake?.release();
	for (const e of otherErrors(report)) (failures.hidden = false), failures.lastElementChild!.append(item('Shader or GPU error', { ok: false, detail: e }));
	const ok = report.errors.length === 0 && total('failed') === 0;
	verdict.className = ok ? 'pass' : 'fail';
	title.textContent = ok ? 'All checks passed' : total('failed') ? `${total('failed')} ${total('failed') === 1 ? 'check' : 'checks'} failed` : 'The GPU reported errors';
	line.textContent = `${total('passed')} passed on ${backends.map((b) => NAMES[b]).join(' and ')} in ${seconds.toFixed(0)} seconds`;

	const area = $<HTMLTextAreaElement>('report');
	const full = (area.value = describe(device, report, backends, seconds));
	$('share').hidden = false;
	$('copy').onclick = async () => {
		try {
			await navigator.clipboard.writeText(full);
			$('copy').textContent = 'Copied';
		} catch {
			// No clipboard without https: show it to copy by hand.
			area.hidden = false;
			area.select();
		}
	};
	// Opens a filled-in issue to look over and send, or not. Long links are refused, so it is cut there.
	const body = full.length > 4000 ? `${full.slice(0, 4000)}\n… (paste the rest from “Copy report”)` : full;
	$<HTMLAnchorElement>('issue').href = `https://github.com/xe3110/ather3d/issues/new?${new URLSearchParams({ title: `Device test: ${ok ? 'all passed' : `${total('failed')} failed`}`, body: `\`\`\`\n${body}\n\`\`\`` })}`;
	document.documentElement.dataset['done'] = ok ? 'pass' : 'fail';
}

async function start(): Promise<void> {
	const { device, backends } = await inspect();
	for (const [k, v] of Object.entries(device)) {
		const dt = document.createElement('dt'), dd = document.createElement('dd');
		dt.textContent = k;
		dd.textContent = v;
		$('device').append(dt, dd);
	}
	const link = (label: string, value: string, main = false): void => {
		const a = document.createElement('a');
		a.textContent = label;
		a.href = `?run=${value}`;
		if (main) a.className = 'main';
		$('actions').append(a);
	};
	if (backends.length === 2) link('Run all checks', 'both', true);
	for (const b of backends) link(`${backends.length === 2 ? 'Only' : 'Run on'} ${NAMES[b]}`, b, backends.length === 1);
	if (!backends.length) note('This browser has neither WebGPU nor WebGL 2, so ather3d can’t draw here.');
	else if (backends.length === 1) note(`Only ${NAMES[backends[0]!]} can be checked here.`);
	if (!readsPixelsBack()) note('This browser changes the pixels a page reads back, to prevent fingerprinting. Checks will fail even where the picture is right: turn that protection off for this page first.');

	const asked = new URLSearchParams(location.search).get('run');
	const stopped = memory.get();
	memory.set(null);
	if (stopped) note(`The last run didn’t finish. It stopped at ${stopped}. If the page reloaded by itself, the browser probably ran out of memory there: please report that too.`);
	const chosen = backends.filter((b) => asked === 'both' || asked === b);
	if (chosen.length && !stopped) await run(chosen, device);
	else if (asked && !chosen.length && backends.length) note('What this link asks to check isn’t available in this browser.');
}

start().catch((e: unknown) => note(`The test could not run: ${e instanceof Error ? e.message : String(e)}`));
