import type { CommandId } from '../custom-command';
import { icon } from '../editor/icons';
import { t } from '../i18n';
import type { SlashAction } from '../editor/markdown';

export interface MenuEntry {
    id: CommandId;
    name: string;
    iconName: string;
    action: SlashAction;
    atCursor?: boolean;
    reason?: string;
}

export function placePanel(menu: HTMLElement, rect: { top: number; bottom: number; left: number }, viewport: DOMRect, above = false, maxHeight = 400) {
    menu.style.maxWidth = `${Math.max(100, viewport.width - 16)}px`;
    menu.style.maxHeight = `${Math.min(maxHeight, Math.max(64, viewport.height - 16))}px`;
    const width = menu.offsetWidth, height = menu.offsetHeight;
    const left = Math.max(viewport.left + 8, Math.min(rect.left, viewport.right - width - 8));
    const roomAbove = rect.top - viewport.top, roomBelow = viewport.bottom - rect.bottom;
    const useAbove = above ? roomAbove >= height + 8 || roomAbove > roomBelow : roomBelow < height + 8 && roomAbove > roomBelow;
    const top = useAbove ? rect.top - height - 6 : rect.bottom + 6;
    menu.style.left = `${left}px`;
    menu.style.top = `${Math.max(viewport.top + 8, Math.min(top, viewport.bottom - height - 8))}px`;
}
/** Focus remains in the editor. This class owns presentation only. */
export class CommandMenu {
    menu: HTMLDivElement;
    private selected = 0;
    private results: MenuEntry[] = [];
    private rows: HTMLButtonElement[] = [];
    private readonly hint: HTMLDivElement;
    private readonly list: HTMLDivElement;
    private blockInsert = false;
    constructor(private props: {
        parent: HTMLElement;
        onMenu: (id: CommandId, action: SlashAction, blockInsert: boolean) => void;
        entries: (query: string) => { results: MenuEntry[]; insertBelow: boolean };
    }) {
        this.menu = props.parent.createDiv({ cls: 'ta-panel ta-command' });
        this.menu.setAttribute('role', 'listbox');
        this.menu.setAttribute('aria-label', t('slashMenu'));
        this.menu.addEventListener('mousedown', e => e.preventDefault());
        this.hint = this.menu.createDiv({ cls: 'ta-command-hint', attr: { 'aria-hidden': 'true' } });
        this.list = this.menu.createDiv({ cls: 'ta-command-results', attr: { role: 'presentation' } });
        this.hide();
    }
    search(query: string, blockInsert = false) {
        const { results, insertBelow } = this.props.entries(query);
        this.blockInsert = blockInsert;
        this.results = results;
        this.selected = Math.max(0, this.results.findIndex(entry => !entry.reason));
        this.menu.setAttribute('aria-label', t(blockInsert ? 'insertBlock' : 'slashMenu'));
        this.render(insertBelow, blockInsert);
        this.list.scrollTop = 0;
        if (this.selected > 0) this.highlight();
    }
    private render(insertBelow: boolean, blockInsert: boolean) {
        this.list.empty();
        const showRowActions = this.results.some(entry => entry.action === 'convert' || (insertBelow && entry.atCursor));
        this.hint.hidden = !insertBelow || !this.results.length || showRowActions;
        if (!this.hint.hidden) this.hint.textContent = t('insertBelowAction');
        if (!this.results.length) this.list.createDiv({ cls: 'ta-empty', text: t(blockInsert ? 'noBlockInsertions' : 'noMatches') });
        this.rows = this.results.map(({ id, action, name: command, iconName, atCursor, reason }, i) => {
            const title = t(atCursor ? 'insertAtCursor' : action === 'convert' ? 'convertTo' : insertBelow ? 'insertBelow' : 'insert', { command });
            const row = this.list.createEl('button', {
                cls: 'ta-command-row',
                attr: {
                    type: 'button', role: 'option', tabindex: '-1', 'data-action': action,
                    'aria-selected': String(i === this.selected), 'aria-disabled': String(!!reason),
                    'aria-label': reason ? `${title}. ${reason}` : title,
                },
            });
            icon(row.createSpan({ cls: 'ta-icon' }), iconName);
            const text = row.createSpan({ cls: 'ta-command-text' });
            text.createSpan({ cls: 'ta-command-label', text: command });
            if (atCursor || showRowActions) {
                const actionLabel = atCursor ? 'insertAtCursorAction' : action === 'convert' ? 'convertBlockAction' : 'insertBelowAction';
                text.createSpan({ cls: 'ta-command-action', text: t(actionLabel) });
            }
            if (reason) row.createSpan({ cls: 'ta-command-reason', text: reason });
            row.addEventListener('mousemove', () => { if (this.selected !== i) { this.selected = i; this.highlight(); } });
            row.addEventListener('click', () => { if (!reason) this.props.onMenu(id, action, blockInsert); });
            return row;
        });
    }
    private highlight() {
        this.rows.forEach((row, i) => row.setAttribute('aria-selected', String(i === this.selected)));
        // Only scroll the result list, never the editor or the document.
        const row = this.rows[this.selected];
        if (row) {
            const bottom = row.offsetTop + row.offsetHeight;
            if (row.offsetTop < this.list.scrollTop) this.list.scrollTop = row.offsetTop;
            else if (bottom > this.list.scrollTop + this.list.clientHeight) this.list.scrollTop = bottom - this.list.clientHeight;
        }
    }
    key(key: string) {
        if (key === 'ArrowUp' || key === 'ArrowDown') {
            if (this.results.length) this.selected = (this.selected + (key === 'ArrowUp' ? -1 : 1) + this.results.length) % this.results.length;
            this.highlight(); return true;
        }
        if (key === 'Enter') {
            const entry = this.results[this.selected];
            if (entry && !entry.reason) this.props.onMenu(entry.id, entry.action, this.blockInsert);
            return true;
        }
        return false;
    }
    display() { this.menu.hidden = false; }
    hide() { this.menu.hidden = true; }
    isVisible() { return !this.menu.hidden; }
    remove() { this.menu.remove(); }
}
