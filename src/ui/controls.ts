// What stands on a panel: boxes, words and buttons.
import type { SceneGraph } from '../core/index.ts';
import type { Renderer } from '../renderer/index.ts';
import { alone, plate, words, type ControlStyle, type PanelControl, type PanelOptions, type ScenePanel } from './panel.ts';

export interface BoxControl extends PanelControl {
	readonly kind: 'box';
	title?: string;
}
/** A framed area. Give it an `x` and `y`, and those of what is to stand on it. */
export const box = (options: ControlStyle & { title?: string } = {}): BoxControl => ({
	...options,
	kind: 'box',
	draw(c, r) {
		plate(c, r, this.radius ?? 10, this.background ?? 'rgba(30, 41, 59, 0.72)', this.border ?? 'rgba(148, 163, 184, 0.3)');
		if (this.title) words(c, r, this.title, this.align ?? 'left', this.color ?? '#cbd5e1', r.y + 20);
	},
});

export interface LabelControl extends PanelControl {
	readonly kind: 'label';
	text: string;
}
/** One line of words. */
export const label = (text: string, options: ControlStyle = {}): LabelControl => ({
	...options,
	kind: 'label',
	text,
	draw(c, r) {
		if (this.background) plate(c, r, this.radius ?? 10, this.background, this.border);
		words(c, r, this.text, this.align ?? 'left', this.color ?? '#f1f5f9');
	},
});

export interface ButtonStyle extends ControlStyle {
	hoverBackground?: string;
	activeBackground?: string;
}
export interface ButtonControl extends PanelControl, ButtonStyle {
	readonly kind: 'button';
	label: string;
	onClick: (button: ButtonControl) => void;
}
export const button = (text: string, onClick: (button: ButtonControl) => void, options: ButtonStyle = {}): ButtonControl => ({
	...options,
	kind: 'button',
	label: text,
	onClick,
	cursor: 'pointer',
	click() {
		this.onClick(this);
	},
	draw(c, r, hovered, pressed) {
		plate(c, r, this.radius ?? 10, pressed ? this.activeBackground ?? '#1d4ed8' : hovered ? this.hoverBackground ?? '#3b82f6' : this.background ?? '#2563eb', this.border ?? 'rgba(255, 255, 255, 0.2)');
		words(c, r, this.label, this.align ?? 'center', this.color ?? '#fff');
	},
});

/** A button on its own in the scene. */
export const createButton = (scene: SceneGraph, renderer: Renderer, text: string, onClick: (button: ButtonControl) => void, options: Omit<PanelOptions, 'controls'> & { readonly style?: ButtonStyle } = {}): ScenePanel =>
	alone(scene, renderer, button(text, onClick, options.style), { width: 1.4, pixelWidth: 280, name: 'Button', ...options });
