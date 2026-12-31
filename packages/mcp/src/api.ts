// The engine's API in small pieces: agents read what they need of it, not all of it.
import { API_SCHEMA } from '../generated/api-schema.ts';

interface Entry { readonly module: string; readonly name: string; readonly text: string }
const modules = API_SCHEMA.modules as Readonly<Record<string, { readonly declarations: string | null }>>, recipes = API_SCHEMA.recipes as readonly { readonly name: string; readonly about: string; readonly modules: readonly string[]; readonly code: string }[];

let entries: readonly Entry[] | undefined;
/** Every export with its documentation. */
function all(): readonly Entry[] {
	if (entries) return entries;
	const out: Entry[] = [];
	for (const [module, { declarations }] of Object.entries(modules)) {
		// The root exports the others' again.
		if (module === API_SCHEMA.package) continue;
		let doc: string[] = [], body: string[] = [], inDoc = false;
		const end = (): void => {
			const text = body.join('\n'), name = /^export (?:declare )?(?:abstract )?(?:async )?(?:function|class|interface|type|const|let|enum) ([\w$]+)/.exec(text)?.[1];
			if (name && !doc.some((l) => l.includes('@internal'))) out.push({ module, name, text: [...doc, text].join('\n') });
			doc = [], body = [];
		};
		// tsc writes one statement after another, each from the first column to a `}` or `;`.
		for (const line of (declarations ?? '').split('\n')) {
			if (!body.length && (inDoc || line.startsWith('/**'))) {
				if (!inDoc) doc = [];
				doc.push(line);
				inDoc = !line.includes('*/');
				continue;
			}
			// Between statements: what file they are from.
			if (!body.length && (!line || line.startsWith('//'))) continue;
			body.push(line);
			if (/^(\}|\S.*;$)/.test(line)) end();
		}
	}
	return (entries = out);
}

export function moduleList(): { readonly package: string; readonly version: string; readonly modules: Readonly<Record<string, readonly string[]>>; readonly examples: readonly string[] } {
	const list: Record<string, string[]> = {};
	for (const { module, name, text } of all()) if (!/^(\/\*[\s\S]*?\*\/\s*)?export (declare )?(type|interface)/.test(text)) (list[module] ??= []).push(name);
	return { package: API_SCHEMA.package, version: API_SCHEMA.version, modules: list, examples: recipes.map((r) => `${r.name}: ${r.about}`) };
}

const recipeText = (r: (typeof recipes)[number]): string => `// Example: ${r.about}\n${r.code}`;
/** One module's declarations and examples; `null` where there is no such module. */
export function moduleApi(name: string): string | null {
	const module = `${API_SCHEMA.package}/${name}`, own = modules[module]?.declarations;
	return own ? [own, ...recipes.filter((r) => r.modules.includes(module)).map(recipeText)].join('\n') : null;
}

/** `createLiveLight` → create, live, light. */
const words = (s: string): string[] => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);
const stem = (w: string): string => w.replace(/(ing|es|s)$/, '');

export interface ApiSearch {
	readonly version: string;
	readonly results: readonly { readonly module: string; readonly name: string; readonly declaration: string }[];
	readonly examples: readonly { readonly name: string; readonly code: string }[];
	readonly more: number;
}

/** The declarations that fit `query` best, and the examples. Long ones are cut. */
export function searchApi(query: string, module?: string, limit = 8): ApiSearch {
	const asked = [...new Set(words(query).map(stem))].filter(Boolean), exact = query.toLowerCase().split(/[^\w$]+/).filter(Boolean);
	const only = module && (module.startsWith(API_SCHEMA.package) ? module : `${API_SCHEMA.package}/${module}`);
	const score = (name: string, where: string, text: string): number => {
		const own = words(name).map(stem), low = text.toLowerCase(), hits = asked.map((w) => (own.includes(w) ? 6 : own.some((o) => o.startsWith(w)) ? 4 : where.includes(w) ? 3 : low.includes(w) ? 1 : 0));
		// Every word counts, and all of them together most.
		return hits.reduce((s: number, h) => s + h, 0) * (hits.every(Boolean) ? 2 : 1) - own.length * 0.1 + (exact.includes(name.toLowerCase()) ? 40 : 0);
	};
	const found = all().filter((e) => !only || e.module === only).map((e) => [score(e.name, e.module, e.text) + (/^export (declare )?function|^export declare function/m.test(e.text) ? 0.5 : 0), e] as const).filter(([s]) => s > 0.9).sort((a, b) => b[0] - a[0]);
	const examples = recipes.filter((r) => !only || r.modules.includes(only)).map((r) => [score(r.name, r.modules.join(), `${r.about} ${r.code}`), r] as const).filter(([s]) => s >= 3).sort((a, b) => b[0] - a[0]);
	let room = 12_000;
	const results: ApiSearch['results'][number][] = [];
	for (const [, { module: from, name, text }] of found.slice(0, limit)) {
		const declaration = text.length > 4000 ? `${text.slice(0, 4000)}\n… (${text.length} characters: read ather3d://schema/api/${from.split('/')[1]})` : text;
		if ((room -= declaration.length) < 0 && results.length) break;
		results.push({ module: from, name, declaration });
	}
	return { version: API_SCHEMA.version, results, examples: examples.slice(0, 2).map(([, r]) => ({ name: r.name, code: recipeText(r) })), more: found.length - results.length };
}
