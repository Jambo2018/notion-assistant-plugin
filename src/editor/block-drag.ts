import type { EditorView } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import type { BlockControls } from '../components/block-controls';
import { blockDropTarget, blockInsertTarget, moveBlockEdit } from './markdown';
import { blockWithIdEnd, isBlockId } from './obsidian-blocks';
import type { DropSide, Edit } from './markdown';

interface DragSource { node: SyntaxNode; text: string; valid: () => boolean }
interface DragState {
    source: DragSource;
    pointer: number;
    startX: number;
    startY: number;
    x: number;
    y: number;
    dragging: boolean;
    plan?: { from: number; to: number; side: DropSide; edit: Edit | null };
}

const dragThreshold = 5;
const scrollEdge = 36;
const previewOffset = 14;
const previewInset = 8;
const previewLimit = 600;

export class BlockDrag {
    private readonly marker: HTMLDivElement;
    private readonly preview: HTMLDivElement;
    private readonly highlight: HTMLDivElement;
    private readonly document: Document;
    private readonly win: Window;
    private state?: DragState;
    private frame = 0;

    constructor(private view: EditorView, private controls: BlockControls,
        private sourceAtGrip: () => DragSource | undefined, private bounds: () => DOMRect,
        private apply: (edit: Edit) => void) {
        this.document = view.dom.ownerDocument;
        this.win = this.document.defaultView!;
        this.marker = this.document.body.createDiv({ cls: 'ta-block-drop', attr: { 'aria-hidden': 'true' } });
        this.preview = this.document.body.createDiv({ cls: 'ta-block-drag-preview', attr: { 'aria-hidden': 'true' } });
        this.highlight = this.document.body.createDiv({ cls: 'ta-block-drag-source', attr: { 'aria-hidden': 'true' } });
        this.marker.hidden = this.preview.hidden = this.highlight.hidden = true;
        this.controls.grip.addEventListener('pointerdown', this.start);
        this.controls.grip.addEventListener('lostpointercapture', this.cancelPointer);
        this.controls.grip.addEventListener('keydown', this.key);
        this.win.addEventListener('blur', this.cancel);
    }

    get active() { return this.state !== undefined; }

    private key = (event: KeyboardEvent) => {
        if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey
            || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
        const source = this.sourceAtGrip();
        if (!source) return;
        event.preventDefault();
        const earlier = event.key === 'ArrowUp';
        let sibling = earlier ? source.node.prevSibling : source.node.nextSibling;
        if (isBlockId(source.text, sibling)) sibling = earlier ? sibling.prevSibling : sibling.nextSibling;
        const edit = sibling && moveBlockEdit(source.text, source.node, sibling, earlier ? 'before' : 'after');
        if (edit) this.apply(edit);
    };

    private start = (event: PointerEvent) => {
        if (this.state || event.button !== 0 || event.pointerType === 'touch') return;
        const source = this.sourceAtGrip();
        if (!source) return;
        event.preventDefault();
        this.state = { source, pointer: event.pointerId, startX: event.clientX, startY: event.clientY,
            x: event.clientX, y: event.clientY, dragging: false };
        this.controls.grip.classList.add('is-pressed');
        this.document.addEventListener('pointermove', this.move, true);
        this.document.addEventListener('pointerup', this.drop, true);
        this.document.addEventListener('pointercancel', this.cancelPointer, true);
        this.controls.grip.setPointerCapture?.(event.pointerId);
        this.view.focus();
    };

    private move = (event: PointerEvent) => {
        const drag = this.state;
        if (!drag || drag.pointer !== event.pointerId) return;
        if (!drag.source.valid()) { this.cancel(); return; }
        event.preventDefault();
        drag.x = event.clientX;
        drag.y = event.clientY;
        if (!drag.dragging) {
            if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < dragThreshold) return;
            drag.dragging = true;
            this.controls.element.classList.add('is-dragging');
            this.showPreview(drag.source);
        }
        this.reposition();
    };

    private drop = (event: PointerEvent) => {
        const drag = this.state;
        if (!drag || drag.pointer !== event.pointerId) return;
        event.preventDefault();
        drag.x = event.clientX;
        drag.y = event.clientY;
        const edit = drag.dragging && drag.source.valid() ? this.updateTarget(drag, this.bounds()) : null;
        this.cancel();
        if (edit) this.apply(edit);
    };

    private cancelPointer = (event: PointerEvent) => {
        if (this.state?.pointer === event.pointerId) this.cancel();
    };

    reposition() {
        const drag = this.state;
        if (!drag?.dragging) return;
        if (!drag.source.valid()) { this.cancel(); return; }
        const bounds = this.bounds();
        this.positionPreview(drag);
        this.positionHighlight(drag.source, bounds);
        this.updateTarget(drag, bounds);
    }

    private showPreview({ node, text }: DragSource) {
        const heading = /Heading[1-6]$/.test(node.name);
        const from = node.name.startsWith('ATXHeading') ? node.firstChild?.to ?? node.from : node.from;
        const last = node.lastChild;
        const to = heading && last?.name === 'HeaderMark' && last.from > from ? last.from : node.to;
        const excerpt = text.slice(from, Math.min(to, from + previewLimit)).trim() || text.slice(node.from, from);
        this.preview.textContent = excerpt + (to - from > previewLimit ? '…' : '');
        this.preview.classList.toggle('is-heading', heading);
        this.preview.hidden = false;
    }

    private positionPreview(drag: DragState) {
        const width = this.preview.offsetWidth, height = this.preview.offsetHeight;
        const right = this.win.innerWidth - previewInset - width;
        const bottom = this.win.innerHeight - previewInset - height;
        const left = drag.x + previewOffset <= right ? drag.x + previewOffset : drag.x - previewOffset - width;
        const top = drag.y + previewOffset <= bottom ? drag.y + previewOffset : drag.y - previewOffset - height;
        this.preview.style.transform = `translate(${Math.max(previewInset, Math.min(right, left))}px, ${Math.max(previewInset, Math.min(bottom, top))}px)`;
    }

    private positionHighlight({ node, text }: DragSource, bounds: DOMRect) {
        const documentTop = this.view.documentTop;
        const start = this.view.lineBlockAt(node.from);
        const end = this.view.lineBlockAt(Math.max(node.from, blockWithIdEnd(text, node) - 1));
        const startCoords = this.view.coordsAtPos(node.from, 1);
        const content = this.view.contentDOM.getBoundingClientRect();
        const top = Math.max(bounds.top, documentTop + start.top, (startCoords?.top ?? -Infinity) - 2);
        const bottom = Math.min(bounds.bottom, documentTop + end.bottom);
        const left = Math.max(bounds.left, (startCoords?.left ?? content.left) - 6);
        const right = Math.min(bounds.right, content.right);
        if (bottom <= top || right <= left) { this.highlight.hidden = true; return; }
        this.highlight.style.left = `${left}px`;
        this.highlight.style.top = `${top}px`;
        this.highlight.style.width = `${right - left}px`;
        this.highlight.style.height = `${bottom - top}px`;
        this.highlight.hidden = false;
    }

    private updateTarget(drag: DragState, bounds: DOMRect): Edit | null {
        this.marker.hidden = true;
        if (drag.x < bounds.left || drag.x > bounds.right || drag.y < bounds.top || drag.y > bounds.bottom) return null;
        this.scrollAtEdge(drag, bounds);
        const doc = this.view.state.doc, top = this.view.documentTop;
        const visualLine = this.view.lineBlockAtHeight(drag.y - top);
        const line = doc.lineAt(visualLine.from);
        const candidateAt = (position: number) => {
            const target = blockInsertTarget(drag.source.text, position)?.retained;
            return target && blockDropTarget(drag.source.node, target);
        };
        let target = candidateAt(line.from);
        let side: DropSide | undefined;
        if (!target && !line.text.trim()) {
            const above = drag.y - top < (visualLine.top + visualLine.bottom) / 2;
            for (const step of above ? [-1, 1] : [1, -1]) {
                for (let n = line.number + step; n > 0 && n <= doc.lines; n += step) {
                    const nearby = doc.line(n);
                    if (!nearby.text.trim()) continue;
                    target = candidateAt(nearby.from);
                    break;
                }
                if (target) { side = step < 0 ? 'after' : 'before'; break; }
            }
        }
        if (!target) return null;
        const start = this.view.lineBlockAt(target.from);
        const end = this.view.lineBlockAt(Math.max(target.from, target.to - 1));
        side ??= drag.y - top < (start.top + end.bottom) / 2 ? 'before' : 'after';
        const after = blockWithIdEnd(drag.source.text, target);
        const y = top + (side === 'before' ? start.top : this.view.lineBlockAt(after - 1).bottom);
        if (y < bounds.top || y > bounds.bottom) return null;
        const cached = drag.plan;
        if (cached?.from !== target.from || cached.to !== target.to || cached.side !== side) {
            drag.plan = { from: target.from, to: target.to, side, edit: moveBlockEdit(drag.source.text, drag.source.node, target, side) };
        }
        const edit = drag.plan?.edit;
        if (!edit) return null;
        const content = this.view.contentDOM.getBoundingClientRect();
        const left = Math.max(bounds.left + 4, this.view.coordsAtPos(target.from, 1)?.left ?? content.left);
        const width = Math.min(bounds.right - 4, content.right) - left;
        if (width < 12) return null;
        this.marker.style.left = `${left}px`;
        this.marker.style.top = `${y - 1}px`;
        this.marker.style.width = `${width}px`;
        this.marker.hidden = false;
        return edit;
    }

    private scrollAtEdge(drag: DragState, bounds: DOMRect) {
        const distance = (rect: DOMRect) => {
            if (drag.x < rect.left || drag.x > rect.right || drag.y < rect.top || drag.y > rect.bottom) return 0;
            const margin = Math.min(scrollEdge, rect.height / 3);
            return Math.max(0, drag.y - (rect.bottom - margin)) - Math.max(0, rect.top + margin - drag.y);
        };
        if (this.frame || !distance(bounds)) return;
        this.frame = this.win.requestAnimationFrame(() => {
            this.frame = 0;
            if (this.state !== drag || !drag.source.valid()) return;
            const amount = distance(this.bounds());
            if (!amount) return;
            const scroll = this.view.scrollDOM;
            const before = scroll.scrollTop;
            scroll.scrollTop += Math.sign(amount) * Math.max(2, Math.ceil(Math.abs(amount) / 3));
            if (scroll.scrollTop !== before) this.reposition();
        });
    }

    cancel = () => {
        const pointer = this.state?.pointer;
        this.state = undefined;
        this.document.removeEventListener('pointermove', this.move, true);
        this.document.removeEventListener('pointerup', this.drop, true);
        this.document.removeEventListener('pointercancel', this.cancelPointer, true);
        this.win.cancelAnimationFrame(this.frame);
        this.frame = 0;
        if (pointer !== undefined && this.controls.grip.hasPointerCapture?.(pointer)) this.controls.grip.releasePointerCapture(pointer);
        this.controls.grip.classList.remove('is-pressed');
        this.controls.element.classList.remove('is-dragging');
        this.marker.hidden = this.preview.hidden = this.highlight.hidden = true;
        this.preview.textContent = '';
    };

    destroy() {
        this.cancel();
        this.controls.grip.removeEventListener('pointerdown', this.start);
        this.controls.grip.removeEventListener('lostpointercapture', this.cancelPointer);
        this.controls.grip.removeEventListener('keydown', this.key);
        this.win.removeEventListener('blur', this.cancel);
        this.marker.remove();
        this.preview.remove();
        this.highlight.remove();
    }
}
