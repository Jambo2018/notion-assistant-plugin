import { blockTypes, BlockType, Format, FormatState } from '../editor/markdown';
import { icon } from '../editor/icons';
import { blockLabel, t } from '../i18n';
import { placePanel } from './command-menu';

export interface SelectionModel {
    blockType: BlockType; reason?: string; targets: readonly BlockType[];
    formats: Record<Format, { state: FormatState; enabled: boolean }>;
    link: { state: FormatState; enabled: boolean };
}
const SUBMENU_CLOSE_DELAY_MS = 450;
let menuId = 0;

/** A separate surface keeps the conversion list from stretching or clipping the toolbar. */
export function placeBlockMenu(menu: HTMLElement, anchor: DOMRect, viewport: DOMRect) {
    const inset = 8, gap = 4;
    menu.style.maxWidth = `${Math.max(0, viewport.width - inset * 2)}px`;
    menu.style.maxHeight = `${Math.max(0, viewport.height - inset * 2)}px`;
    const width = menu.offsetWidth, height = menu.offsetHeight;
    const right = viewport.right - anchor.right, left = anchor.left - viewport.left;
    const useLeft = right < width + gap + inset && left > right;
    const x = useLeft ? anchor.left - width - gap : anchor.right + gap;
    menu.style.left = `${Math.max(viewport.left + inset, Math.min(x, viewport.right - width - inset))}px`;
    menu.style.top = `${Math.max(viewport.top + inset, Math.min(anchor.top - 6, viewport.bottom - height - inset))}px`;
    menu.dataset.side = useLeft ? 'left' : 'right';
}

export class SelectionBtns {
    readonly menu: HTMLDivElement;
    readonly submenu: HTMLDivElement;
    private typeButton?: HTMLButtonElement;
    private readonly hostWindow: Window;
    private submenuCloseTimer?: number;
    constructor(parent: HTMLElement, private action: (action: Format | 'link' | BlockType, block: boolean) => void, private close: () => void, private layout: () => void, onBlur: () => void) {
        this.hostWindow = parent.ownerDocument.defaultView ?? window;
        this.menu = parent.createDiv({ cls: 'ta-panel ta-selection', attr: { role: 'toolbar', 'aria-label': t('selectionToolbar') } });
        this.submenu = parent.createDiv({ cls: 'ta-panel ta-block-options', attr: { id: `ta-block-menu-${++menuId}`, role: 'menu', 'aria-label': t('convertBlockType') } });
        this.submenu.addEventListener('pointerenter', () => this.cancelSubmenuClose());
        this.submenu.addEventListener('pointerleave', e => this.scheduleSubmenuClose(e));
        for (const panel of [this.menu, this.submenu]) {
            // Mouse actions keep the editor selection. Keyboard users can still focus buttons.
            panel.addEventListener('mousedown', e => e.preventDefault());
            panel.addEventListener('focusout', onBlur);
        }
        this.menu.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                e.preventDefault();
                if (!this.dismissSubmenu()) this.close();
                return;
            }
            if (e.target === this.typeButton && (e.key === 'ArrowRight' || e.key === 'ArrowDown')) {
                e.preventDefault(); this.openSubmenu(true); return;
            }
            if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
            const buttons = Array.from(this.menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
            const index = buttons.indexOf(this.menu.ownerDocument.activeElement as HTMLButtonElement);
            buttons[(index + (e.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length]?.focus();
            e.preventDefault();
        });
        this.submenu.addEventListener('keydown', e => {
            if (e.key === 'Escape' || e.key === 'ArrowLeft' || e.key === 'Tab') {
                this.dismissSubmenu(true);
                // Let Tab continue through the toolbar after returning to its trigger.
                if (e.key !== 'Tab') e.preventDefault();
                return;
            }
            const buttons = Array.from(this.submenu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
            const index = buttons.indexOf(this.submenu.ownerDocument.activeElement as HTMLButtonElement);
            let next: number;
            if (e.key === 'ArrowDown') next = (index + 1) % buttons.length;
            else if (e.key === 'ArrowUp') next = (index - 1 + buttons.length) % buttons.length;
            else if (e.key === 'Home') next = 0;
            else if (e.key === 'End') next = buttons.length - 1;
            else return;
            e.preventDefault(); this.focusOption(buttons[next]);
        });
        this.hide();
    }
    display(model: SelectionModel) {
        this.dismissSubmenu();
        this.menu.empty(); this.submenu.empty();
        const typeButton = this.typeButton = this.menu.createEl('button', { cls: 'ta-block-button', attr: {
            type: 'button', 'aria-label': model.reason ?? t('convertBlockType'), 'aria-haspopup': 'menu', 'aria-controls': this.submenu.id, 'aria-expanded': 'false',
        } });
        icon(typeButton.createSpan({ cls: 'ta-icon' }), model.blockType, 'T');
        typeButton.createSpan({ cls: 'ta-block-label', text: model.reason ? t('unsupportedBlockType') : blockLabel(model.blockType) });
        icon(typeButton.createSpan({ cls: 'ta-icon ta-chevron' }), 'chevron-right', '›');
        typeButton.disabled = !!model.reason;
        const explanation = this.menu.createDiv({ cls: 'ta-selection-hint', text: model.reason ?? '' });
        explanation.hidden = !model.reason;
        typeButton.addEventListener('click', e => this.openSubmenu(e.detail === 0));
        typeButton.addEventListener('pointerenter', e => { if (e.pointerType !== 'touch') this.openSubmenu(); });
        typeButton.addEventListener('pointerleave', e => this.scheduleSubmenuClose(e));
        for (const type of blockTypes) {
            const current = type === model.blockType;
            const label = blockLabel(type);
            const enabled = model.targets.includes(type);
            const button = this.submenu.createEl('button', { cls: 'ta-block-option', attr: {
                type: 'button', role: 'menuitemradio', tabindex: '-1',
                'aria-label': enabled ? label : `${label} · ${t('unsupportedConversion')}`, 'aria-checked': String(current),
            } });
            button.disabled = !enabled;
            icon(button.createSpan({ cls: 'ta-icon' }), type, type.startsWith('heading') ? `H${type.slice(-1)}` : 'T');
            button.createSpan({ cls: 'ta-block-label', text: label });
            if (current) icon(button.createSpan({ cls: 'ta-icon ta-block-check' }), 'check', '✓');
            button.addEventListener('click', () => { this.dismissSubmenu(); this.action(type, true); });
        }
        const formats = this.menu.createDiv({ cls: 'ta-formats' });
        const rows: { id: Format | 'link'; icon: string }[][] = [
            [{ id: 'highlight', icon: 'highlighter' }, { id: 'bold', icon: 'bold' }, { id: 'italic', icon: 'italic' }, { id: 'underline', icon: 'underline' }],
            [{ id: 'link', icon: 'link' }, { id: 'strike', icon: 'strikethrough' }, { id: 'code', icon: 'code' }, { id: 'math', icon: 'math' }],
        ];
        for (const actions of rows) {
            const row = formats.createDiv({ cls: 'ta-format-row' });
            for (const a of actions) {
                const label = t(a.id);
                const value = a.id === 'link' ? model.link : model.formats[a.id];
                // Obsidian uses aria-label for hover tips. A title would add a second one.
                const tooltip = !value.enabled ? t('disabledFormat', { format: label })
                    : value.state === 'mixed' ? t('mixedFormat', { format: label }) : label;
                const button = row.createEl('button', { cls: 'ta-format-button', attr: { type: 'button', 'aria-label': tooltip, 'aria-pressed': value.state === 'mixed' ? 'mixed' : String(value.state === 'on') } });
                button.disabled = !value.enabled;
                icon(button.createSpan({ cls: 'ta-icon' }), a.icon, label.slice(0, 1));
                button.addEventListener('click', () => this.action(a.id, false));
            }
        }
        this.menu.hidden = false;
    }
    private focusOption(button?: HTMLButtonElement) {
        button?.focus({ preventScroll: true });
        if (!button) return;
        if (button.offsetTop < this.submenu.scrollTop) this.submenu.scrollTop = button.offsetTop;
        if (button.offsetTop + button.offsetHeight > this.submenu.scrollTop + this.submenu.clientHeight) this.submenu.scrollTop = button.offsetTop + button.offsetHeight - this.submenu.clientHeight;
    }
    private openSubmenu(focus = false) {
        if (!this.typeButton || this.typeButton.disabled || !this.isVisible()) return;
        this.cancelSubmenuClose();
        this.submenu.hidden = false;
        this.typeButton.setAttribute('aria-expanded', 'true');
        this.layout();
        if (focus) this.focusOption(this.submenu.querySelector<HTMLButtonElement>('[aria-checked="true"]:not(:disabled)') ?? this.submenu.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? undefined);
    }
    private scheduleSubmenuClose(event: PointerEvent) {
        if (event.pointerType === 'touch' || this.submenu.hidden) return;
        this.cancelSubmenuClose();
        this.submenuCloseTimer = this.hostWindow.setTimeout(() => {
            this.submenuCloseTimer = undefined;
            if (!this.submenu.contains(this.submenu.ownerDocument.activeElement)) this.dismissSubmenu();
        }, SUBMENU_CLOSE_DELAY_MS);
    }
    private cancelSubmenuClose() {
        this.hostWindow.clearTimeout(this.submenuCloseTimer);
        this.submenuCloseTimer = undefined;
    }
    dismissSubmenu(focus = false) {
        this.cancelSubmenuClose();
        const wasOpen = !this.submenu.hidden;
        this.submenu.hidden = true;
        delete this.menu.dataset.submenuSide;
        this.typeButton?.setAttribute('aria-expanded', 'false');
        if (wasOpen && focus) this.typeButton?.focus({ preventScroll: true });
        return wasOpen;
    }
    place(rect: { top: number; bottom: number; left: number }, viewport: DOMRect) {
        placePanel(this.menu, rect, viewport, true);
        if (!this.submenu.hidden) {
            placeBlockMenu(this.submenu, this.menu.getBoundingClientRect(), viewport);
            this.menu.dataset.submenuSide = this.submenu.dataset.side;
        }
    }
    contains(node: Node | null) { return this.menu.contains(node) || this.submenu.contains(node); }
    hide() { this.menu.hidden = true; this.dismissSubmenu(); }
    isVisible() { return !this.menu.hidden; }
    remove() { this.cancelSubmenuClose(); this.menu.remove(); this.submenu.remove(); }
}
