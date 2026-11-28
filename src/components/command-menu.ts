import { CMD_CONFIG } from '../constants';
import type { CMD_TYPE } from './plugin-setting';
import { searchCommands } from '../editor/search';
import { icon } from '../editor/icons';
import { commandLabel, t } from '../i18n';
import type { SlashAction } from '../editor/markdown';

interface MenuEntry {
    id: CMD_TYPE;
    action: SlashAction;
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
    defaultCmds: CMD_TYPE[];
    allCmds: CMD_TYPE[];
    private selected = 0;
    private results: MenuEntry[] = [];
    private rows: HTMLButtonElement[] = [];
    private readonly hint: HTMLDivElement;
    private readonly list: HTMLDivElement;
    constructor(private props: {
        parent: HTMLElement; defaultCmds: CMD_TYPE[]; allCmds: CMD_TYPE[];
        onMenu: (id: CMD_TYPE, action: SlashAction) => void;
        entries: (ids: CMD_TYPE[]) => { results: MenuEntry[]; insertBelow: boolean };
    }) {
        this.defaultCmds = props.defaultCmds;
        this.allCmds = props.allCmds;
        this.menu = props.parent.createDiv({ cls: 'ta-panel ta-command' });
        this.menu.setAttribute('role', 'listbox');
        this.menu.setAttribute('aria-label', t('slashMenu'));
        this.menu.addEventListener('mousedown', e => e.preventDefault());
        this.hint = this.menu.createDiv({ cls: 'ta-command-hint', attr: { 'aria-hidden': 'true' } });
        this.list = this.menu.createDiv({ cls: 'ta-command-results', attr: { role: 'presentation' } });
        this.hide();
    }
    search(query: string) {
        const { results, insertBelow } = this.props.entries(searchCommands(this.allCmds, this.defaultCmds, query));
        this.results = results;
        this.selected = Math.max(0, this.results.findIndex(entry => !entry.reason));
        this.render(insertBelow);
        this.list.scrollTop = 0;
        if (this.selected > 0) this.highlight();
    }
    private render(insertBelow: boolean) {
        this.list.empty();
        const showRowActions = this.results.some(entry => entry.action === 'convert');
        this.hint.hidden = !insertBelow || !this.results.length || showRowActions;
        if (!this.hint.hidden) this.hint.textContent = t('insertBelowAction');
        if (!this.results.length) this.list.createDiv({ cls: 'ta-empty', text: t('noMatches') });
        this.rows = this.results.map(({ id, action, reason }, i) => {
            const command = commandLabel(id);
            const title = t(action === 'convert' ? 'convertTo' : insertBelow ? 'insertBelow' : 'insert', { command });
            const row = this.list.createEl('button', {
                cls: 'ta-command-row',
                attr: {
                    type: 'button', role: 'option', tabindex: '-1', 'data-action': action,
                    'aria-selected': String(i === this.selected), 'aria-disabled': String(!!reason),
                    'aria-label': reason ? `${title}. ${reason}` : title,
                },
            });
            icon(row.createSpan({ cls: 'ta-icon' }), CMD_CONFIG[id].icon);
            const text = row.createSpan({ cls: 'ta-command-text' });
            text.createSpan({ cls: 'ta-command-label', text: command });
            if (showRowActions) {
                text.createSpan({ cls: 'ta-command-action', text: t(action === 'convert' ? 'convertBlockAction' : 'insertBelowAction') });
            }
            if (reason) row.createSpan({ cls: 'ta-command-reason', text: reason });
            row.addEventListener('mousemove', () => { if (this.selected !== i) { this.selected = i; this.highlight(); } });
            row.addEventListener('click', () => { if (!reason) this.props.onMenu(id, action); });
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
            if (entry && !entry.reason) this.props.onMenu(entry.id, entry.action);
            return true;
        }
        return false;
    }
    display() { this.menu.hidden = false; }
    hide() { this.menu.hidden = true; }
    isVisible() { return !this.menu.hidden; }
    remove() { this.menu.remove(); }
}
