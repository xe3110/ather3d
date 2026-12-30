// The letters of Tibetan, which stand on each other.
import { kinds, STANDS } from './syllables.ts';
import { universal } from './universal.ts';

const order = (sign: string): number => ('\u0F39\u0F71\u0F74'.indexOf(sign) + 4) % 4;

/** For `shaperOf()`: Tibetan, Dzongkha and Ladakhi. */
export const tibetan = universal({ Tibt: ['tibt'] }, kinds({ S: '\\u0F8D-\\u0F97\\u0F99-\\u0FBC', N: '\\u0F39\\u0F71', p: '\\u0F3F', a: '\\u0F74\\u0F77\\u0F79', b: '\\u0F18\\u0F19\\u0F72\\u0F7A-\\u0F7D\\u0F80\\u0F84', P: '\\u0F3E', A: '\\u0F7E\\u0F82\\u0F83\\u0F86\\u0F87', D: '\\u0F35\\u0F37\\u0FC6', B: '\\u0F00-\\u0FFF', G: STANDS }, '-'),
	// Signs that touch the letters come before others: the mark on them, the long sign, the one for U, then those above.
	(text) => text.replace(/[\u0F39\u0F71\u0F72\u0F74\u0F7A-\u0F7D\u0F80]{2,}/g, (signs) => [...signs].sort((a, b) => order(a) - order(b)).join('')));
