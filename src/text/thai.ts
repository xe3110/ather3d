// Thai and Lao: what is written as one sign after its letter is two, and the ring of it goes under a tone mark.
import type { Script } from './shape.ts';

/** For `shaperOf()`: Thai and Lao. */
export const thai: Script = {
	names: { Thai: ['thai'], Laoo: ['lao '] },
	prepare: (text) => text.normalize('NFC').replace(/([\u0E31\u0E34-\u0E37\u0E47-\u0E4E\u0EB1\u0EB4-\u0EB7\u0EBB\u0EC7-\u0ECE]*)([\u0E33\u0EB3])/g, (_, marks: string, sign: string) => {
		const code = sign.charCodeAt(0);
		return String.fromCharCode(code + 26) + marks + String.fromCharCode(code - 1);
	}),
	steps: ['ccmp locl rlig calt clig liga rclt'],
};
