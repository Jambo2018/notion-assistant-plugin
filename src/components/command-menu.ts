import { CMD_CONFIG } from '../constants';
import type { CMD_TYPE } from './plugin-setting';
import { searchCommands } from '../editor/search';
import { icon } from '../editor/icons';
import { t } from '../i18n';
import type { SlashAction } from '../editor/markdown';

interface MenuEntry {
    id: CMD_TYPE;
    action: SlashAction;
    title: string;
    reason?: string;
}

export function placePanel(menu: HTMLElement, rect: { top: number; bottom: number; left: number }, viewport: DOMRect, above = false) {
    menu.style.maxWidth = `${Math.max(100, viewport.width - 16)}px`;
    menu.style.maxHeight = `${Math.min(400, Math.max(64, viewport.height - 16))}px`;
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
    constructor(private props: {
        parent: HTMLElement; defaultCmds: CMD_TYPE[]; allCmds: CMD_TYPE[];
        onMenu: (id: CMD_TYPE, action: SlashAction) => void;
        entries: (ids: CMD_TYPE[]) => MenuEntry[];
    }) {
        this.defaultCmds = props.defaultCmds;
        this.allCmds = props.allCmds;
        this.menu = props.parent.createDiv({ cls: 'ta-panel ta-command' });
        this.menu.setAttribute('role', 'listbox');
        this.menu.setAttribute('aria-label', t('slashMenu'));
        this.menu.addEventListener('mousedown', e => e.preventDefault());
        this.hide();
    }
    search(query: string) {
        this.results = this.props.entries(searchCommands(this.allCmds, this.defaultCmds, query));
        this.selected = Math.max(0, this.results.findIndex(entry => !entry.reason));
        this.render();
        this.menu.scrollTop = 0;
        if (this.selected > 0) this.highlight();
    }
    private render() {
        this.menu.empty();
        if (!this.results.length) this.menu.createDiv({ cls: 'ta-empty', text: t('noMatches') });
        this.results.forEach(({ id, action, title, reason }, i) => {
            const row = this.menu.createEl('button', { cls: 'ta-command-row', attr: { type: 'button', role: 'option', tabindex: '-1', 'data-action': action, 'aria-selected': String(i === this.selected), 'aria-disabled': String(!!reason) } });
            row.title = reason ?? title;
            icon(row.createSpan({ cls: 'ta-icon' }), CMD_CONFIG[id].icon);
            row.createSpan({ cls: 'ta-command-label', text: title });
            if (reason) row.createSpan({ cls: 'ta-command-reason', text: reason });
            row.addEventListener('mousemove', () => { if (this.selected !== i) { this.selected = i; this.highlight(); } });
            row.addEventListener('click', () => { if (!reason) this.props.onMenu(id, action); });
        });
    }
    private highlight() {
        Array.from(this.menu.children).forEach((el, i) => el.setAttribute('aria-selected', String(i === this.selected)));
        // Only scroll the result list, never the editor or the document.
        const row = this.menu.children[this.selected] as HTMLElement;
        if (row) {
            if (row.offsetTop < this.menu.scrollTop) this.menu.scrollTop = row.offsetTop;
            if (row.offsetTop + row.offsetHeight > this.menu.scrollTop + this.menu.clientHeight) this.menu.scrollTop = row.offsetTop + row.offsetHeight - this.menu.clientHeight;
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
