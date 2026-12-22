/** JSON Schema (draft 2020-12 subset) used for MCP tool `inputSchema`s and server-side argument validation. */
export interface JsonSchema {
	readonly type?: JsonType | readonly JsonType[];
	readonly description?: string;
	readonly properties?: Readonly<Record<string, JsonSchema>>;
	readonly required?: readonly string[];
	readonly additionalProperties?: boolean | JsonSchema;
	readonly items?: JsonSchema;
	readonly minItems?: number;
	readonly maxItems?: number;
	readonly minimum?: number;
	readonly maximum?: number;
	readonly exclusiveMinimum?: number;
	readonly minLength?: number;
	readonly maxLength?: number;
	readonly pattern?: string;
	readonly enum?: readonly unknown[];
	readonly const?: unknown;
	readonly oneOf?: readonly JsonSchema[];
	readonly anyOf?: readonly JsonSchema[];
	readonly default?: unknown;
}

type JsonType = 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array' | 'null';

const typeOf = (v: unknown): JsonType => {
	if (v === null) return 'null';
	if (Array.isArray(v)) return 'array';
	if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
	return typeof v as JsonType;
};

/** Returns human-readable violations (empty when valid). */
export function validate(schema: JsonSchema, value: unknown, at = '$'): string[] {
	const errors: string[] = [];
	if (schema.type !== undefined) {
		const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
		const actual = typeOf(value);
		const ok = allowed.some((t) => t === actual || (t === 'number' && actual === 'integer'));
		if (!ok) return [`${at}: expected ${allowed.join(' | ')}, got ${actual}`];
		if (typeof value === 'number' && !Number.isFinite(value)) return [`${at}: must be finite`];
	}
	if (schema.const !== undefined && value !== schema.const) errors.push(`${at}: must be ${JSON.stringify(schema.const)}`);
	if (schema.enum && !schema.enum.includes(value)) errors.push(`${at}: must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}`);
	if (typeof value === 'number') {
		if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${at}: must be ≥ ${schema.minimum}`);
		if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${at}: must be ≤ ${schema.maximum}`);
		if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) errors.push(`${at}: must be > ${schema.exclusiveMinimum}`);
	}
	if (typeof value === 'string') {
		if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${at}: shorter than ${schema.minLength}`);
		if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${at}: longer than ${schema.maxLength}`);
		if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) errors.push(`${at}: must match /${schema.pattern}/`);
	}
	if (Array.isArray(value)) {
		if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${at}: needs ≥ ${schema.minItems} items`);
		if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${at}: allows ≤ ${schema.maxItems} items`);
		if (schema.items) {
			for (let i = 0; i < value.length && errors.length < 20; i++) errors.push(...validate(schema.items, value[i], `${at}[${i}]`));
		}
	}
	if (typeOf(value) === 'object') {
		const obj = value as Record<string, unknown>;
		for (const key of schema.required ?? []) if (!(key in obj)) errors.push(`${at}: missing required "${key}"`);
		for (const [key, v] of Object.entries(obj)) {
			const prop = schema.properties?.[key];
			if (prop) errors.push(...validate(prop, v, `${at}.${key}`));
			else if (schema.additionalProperties === false) errors.push(`${at}: unknown property "${key}"`);
			else if (typeof schema.additionalProperties === 'object') errors.push(...validate(schema.additionalProperties, v, `${at}.${key}`));
		}
	}
	if (schema.oneOf) {
		const results = schema.oneOf.map((s) => validate(s, value, at));
		const passing = results.filter((r) => r.length === 0).length;
		if (passing !== 1) {
			errors.push(passing === 0 ? `${at}: matches none of the allowed shapes (${results.map((r) => r[0]).join(' / ')})` : `${at}: ambiguous (matches ${passing} shapes)`);
		}
	}
	if (schema.anyOf && !schema.anyOf.some((s) => validate(s, value, at).length === 0)) errors.push(`${at}: matches none of the allowed shapes`);
	return errors;
}
