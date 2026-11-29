import type { EditorView } from '@codemirror/view';
import { t } from '../i18n';
import { icon } from '../editor/icons';

const size = 24;
const gap = 2;
const groupWidth = size * 2 + gap;
const compactWidth = 28;

export class BlockControls {
    readonly element: HTMLDivElement;
    readonly button: HTMLButtonElement;
    readonly grip: HTMLButtonElement;

    constructor(private view: EditorView, open: () => void) {
        const label = t('insertBlock');
        this.element = view.dom.ownerDocument.body.createDiv({ cls: 'ta-block-controls' });
        this.button = this.element.createEl('button', {
            cls: 'ta-block-insert-handle',
            attr: { type: 'button', title: label, 'aria-label': label, 'aria-haspopup': 'listbox', 'aria-expanded': 'false' },
        });
        icon(this.button.createSpan(), 'plus', '+');
        this.button.addEventListener('mousedown', event => event.preventDefault());
        this.button.addEventListener('click', open);
        const dragLabel = t('moveBlock');
        this.grip = this.element.createEl('button', {
            cls: 'ta-block-grip',
            attr: { type: 'button', 'aria-label': dragLabel, 'aria-keyshortcuts': 'ArrowUp ArrowDown' },
        });
        icon(this.grip.createSpan({ cls: 'ta-block-grip-icon' }), 'grip-vertical', '⠿');
        this.grip.createSpan({ cls: 'ta-block-grip-tooltip', text: dragLabel, attr: { 'aria-hidden': 'true' } });
        this.hide();
    }

    place(line: HTMLElement, bounds: DOMRect, movable: boolean): boolean {
        const win = line.ownerDocument.defaultView!;
        const rect = line.getBoundingClientRect();
        const style = win.getComputedStyle(line);
        // Obsidian uses line padding to indent lists. Their markers can sit inside that padding.
        const lineStart = rect.left;
        const gutter = this.view.scrollDOM.querySelector<HTMLElement>('.cm-gutters')?.getBoundingClientRect();
        const fold = line.querySelector<HTMLElement>('.cm-fold-indicator .collapse-indicator')?.getBoundingClientRect();
        const edge = Math.min(lineStart, ...[gutter, fold].flatMap(region =>
            region?.width && region.right > bounds.left && region.left < lineStart ? [region.left] : []));
        const available = edge - bounds.left - 2 - gap;
        const dragVisible = movable && available >= compactWidth;
        const compact = dragVisible && available < groupWidth;
        const width = dragVisible ? compact ? compactWidth : groupWidth : size;
        const left = Math.floor(edge - gap - width);
        // Heading spacing is part of the line box, above the first line of text.
        const paddingTop = parseFloat(style.paddingTop) || 0;
        const paddingBottom = parseFloat(style.paddingBottom) || 0;
        const height = Math.min(rect.height - paddingTop - paddingBottom, parseFloat(style.lineHeight) || size);
        const top = Math.round(rect.top + paddingTop + (height - size) / 2);
        if (left < bounds.left + 2 || left + width + gap > bounds.right || rect.top < bounds.top || top + size > bounds.bottom || height <= 0) {
            this.hide();
            return false;
        }
        this.element.style.left = `${left}px`;
        this.element.style.top = `${Math.max(bounds.top, top)}px`;
        this.element.classList.toggle('is-compact', compact);
        this.grip.hidden = !dragVisible;
        this.element.hidden = false;
        this.button.hidden = false;
        return true;
    }

    inGap(line: HTMLElement, x: number, y: number) {
        const button = this.element.getBoundingClientRect(), rect = line.getBoundingClientRect();
        return !this.element.hidden && x >= button.left && x <= Math.max(button.right + gap, rect.left)
            && y >= Math.min(button.top, rect.top) && y <= Math.max(button.bottom, rect.top + size);
    }

    setExpanded(expanded: boolean) { this.button.setAttribute('aria-expanded', String(expanded)); }
    hide() { this.element.hidden = true; this.button.hidden = true; this.grip.hidden = true; this.setExpanded(false); }
}
