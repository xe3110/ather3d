// A line to type in. In a page, a hidden field of it does the typing, so the phone's keyboard, other languages' input
// and the clipboard all work; this shows what the field holds.
import type { SceneGraph } from '../core/index.ts';
import type { Renderer } from '../renderer/index.ts';
import { alone, plate, type ControlStyle, type PanelControl, type PanelOptions, type ScenePanel } from './panel.ts';

export interface TextBoxOptions extends ControlStyle {
	value?: string;
	placeholder?: string;
	maxLength?: number;
	focusBorder?: string;
	onChange?: (value: string, box: TextBoxControl) => void;
	/** Enter. */
	onSubmit?: (value: string, box: TextBoxControl) => void;
}
export interface TextBoxControl extends PanelControl, TextBoxOptions {
	readonly kind: 'textbox';
	value: string;
}

export function textBox(options: TextBoxOptions = {}): TextBoxControl {
	// What is selected (the caret, when both are one), how far its words are moved to keep that in sight, and the page's field.
	let from = Infinity, to = Infinity, shift = 0, field: HTMLInputElement | undefined, font = '';
	const ends = (): [number, number] => [Math.min(from, box.value.length), Math.min(to, box.value.length)];
	/** Puts `text` in the place of `a` to `b`. */
	const put = (a: number, b: number, text: string): boolean => {
		const { value: v, maxLength: most = Infinity } = box, added = text.slice(0, Math.max(0, most - v.length + b - a));
		if (a === b && !added) return false;
		box.value = v.slice(0, a) + added + v.slice(b);
		from = to = a + added.length;
		if (field) (field.value = box.value), field.setSelectionRange(from, to);
		box.onChange?.(box.value, box);
		return true;
	};
	const box: TextBoxControl = {
		...options,
		value: options.value ?? '',
		kind: 'textbox',
		cursor: 'text',
		draw(c, r, hovered, _pressed, focused) {
			plate(c, r, this.radius ?? 10, this.background ?? 'rgba(15, 23, 42, 0.95)', focused ? this.focusBorder ?? '#38bdf8' : this.border ?? (hovered ? '#94a3b8' : 'rgba(148, 163, 184, 0.4)'), focused ? 2.5 : 1.5);
			const [a, b] = ends(), x = (n: number): number => c.measureText(this.value.slice(0, n)).width, room = r.width - 30, y = r.y + r.height / 2, tall = Math.min(r.height - 14, 26);
			font = c.font;
			c.beginPath(), c.rect(r.x + 12, r.y, room + 6, r.height), c.clip();
			shift = focused ? Math.max(0, Math.min(Math.max(shift, x(b) - room), x(b))) : 0;
			const left = r.x + 14 - shift;
			c.textAlign = 'left';
			if (focused) (c.fillStyle = a === b ? '#38bdf8' : 'rgba(56, 189, 248, 0.4)'), c.fillRect(left + x(a), y - tall / 2, Math.max(2, x(b) - x(a)), tall);
			c.fillStyle = this.value ? this.color ?? '#f8fafc' : 'rgba(148, 163, 184, 0.7)';
			c.fillText(this.value || (this.placeholder ?? ''), left, y);
		},
		place(c, x) {
			if (!c) return;
			c.save(), (c.font = font);
			const wide = (n: number): number => c.measureText(this.value.slice(0, n)).width, at = x - 14 + shift;
			let n = 0;
			while (n < this.value.length && (wide(n) + wide(n + 1)) / 2 < at) n++;
			c.restore();
			from = to = n;
			field?.setSelectionRange(n, n);
		},
		type(text) {
			return put(...ends(), text);
		},
		key(key) {
			const [a, b] = ends(), v = this.value, step = (n: number, by: number): number => (/[\uDC00-\uDFFF]/.test(v[by < 0 ? n - 1 : n + 1] ?? '') ? n + by * 2 : n + by);
			if (key === 'Enter') return this.onSubmit?.(v, this), true;
			if (key === 'Backspace') return put(a === b ? Math.max(0, step(a, -1)) : a, b, '');
			if (key === 'Delete') return put(a, a === b ? Math.min(v.length, step(b, 1)) : b, '');
			const next = { ArrowLeft: step(a, -1), ArrowRight: step(b, 1), Home: 0, End: v.length }[key];
			if (next !== undefined) {
				from = to = Math.max(0, Math.min(v.length, next));
				field?.setSelectionRange(from, to);
				return true;
			}
			return [...key].length === 1 && put(a, b, key);
		},
		open(x, y, changed, done) {
			const f = (field = document.createElement('input'));
			f.value = this.value;
			if (this.maxLength !== undefined) f.maxLength = this.maxLength;
			f.setAttribute('aria-label', this.placeholder ?? this.id ?? 'Text');
			// Where it was tapped, so the page doesn't scroll; 16 pixels, so phones don't zoom in.
			f.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:1px;height:1px;opacity:0;border:0;padding:0;font-size:16px;pointer-events:none`;
			document.body.append(f);
			const sync = (): void => {
				(from = f.selectionStart ?? Infinity), (to = f.selectionEnd ?? Infinity);
				if (f.value !== this.value) (this.value = f.value), this.onChange?.(f.value, this);
				changed();
			};
			f.oninput = sync;
			f.onkeydown = (e) => {
				// Keys of the page's own stay with it, and words still being composed end with Enter too.
				e.stopPropagation();
				if (e.key === 'Enter' && !e.isComposing) this.onSubmit?.(this.value, this), changed();
				if (e.key === 'Escape') done();
			};
			f.onblur = done;
			const [a, b] = ends();
			f.focus({ preventScroll: true });
			f.setSelectionRange(a, b);
			document.addEventListener('selectionchange', sync);
			return () => {
				document.removeEventListener('selectionchange', sync);
				(f.onblur = null), (field = undefined);
				f.remove();
			};
		},
	};
	return box;
}

/** A text box on its own in the scene. */
export const createTextBox = (scene: SceneGraph, renderer: Renderer, options: Omit<PanelOptions, 'controls'> & { readonly box?: TextBoxOptions } = {}): ScenePanel => alone(scene, renderer, textBox(options.box), { pixelWidth: 400, name: 'TextBox', ...options });
