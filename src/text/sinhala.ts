// The letters of Sinhala.
import { kinds, STANDS } from './syllables.ts';
import { universal } from './universal.ts';

/** For `shaperOf()`: Sinhala. */
export const sinhala = universal({ Sinh: ['sinh'] }, kinds({ B: '\\u0D85-\\u0DC6\\u0DE6-\\u0DEF\\u{111E1}-\\u{111F4}', H: '\\u0DCA', p: '\\u0DD9\\u0DDB', a: '\\u0DD2\\u0DD3', b: '\\u0DD4\\u0DD6', P: '\\u0DCF-\\u0DD1\\u0DD8\\u0DDF\\u0DF2\\u0DF3', A: '\\u0D81', T: '\\u0D82\\u0D83', G: STANDS }, '-'),
	// Some letters with a sign look like another letter, so a dotted circle tells them apart.
	(text) => text.replace(/\u0D85(?=[\u0DCF-\u0DD1])|[\u0D8B\u0D8F\u0D94](?=\u0DDF)|\u0D8D(?=\u0DD8)|\u0D91(?=[\u0DCA\u0DD9])/g, '$&\u25CC'));
