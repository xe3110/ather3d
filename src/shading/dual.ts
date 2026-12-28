// One shader source for both backends: written in the part of GLSL that maps onto WGSL word for word, and turned into WGSL
// here, so an app ships it once rather than once a language.

/**
 * @internal WGSL for `code`: functions that start a line, typed declarations (one a statement, `var`s in WGSL),
 * constructors and `params[i]`. What the languages don't share can't be used: `? :`, `if` and `for` without braces,
 * assigning to a swizzle or a parameter, `min(vec, float)`, and functions with several signatures.
 */
export const toWGSL = (code: string): string =>
	code
		.replace(/\bvec\d/g, '$&f')
		.replace(/\bmat(\d)/g, 'mat$1x$1f')
		.replace(/\bfloat\b/g, 'f32')
		.replace(/\bint\b/g, 'i32')
		.replace(/\bparams\[/g, 'mat.$&')
		.replace(/^(\w+) (\w+)\((.*)\) \{/gm, (_, type: string, name: string, args: string) => `fn ${name}(${args.replace(/(\w+) (\w+)/g, '$2: $1')}) -> ${type} {`)
		.replace(/\b([fi]32|bool|vec\df|mat\dx\df) (\w+)(?= =|;)/g, 'var $2: $1');
