import type TypingAsstPlugin from "main";
import { App, PluginSettingTab, Setting, ToggleComponent } from "obsidian";
import Sortable from "sortablejs";
import { CMD_CONFIG, HEADING_MENU } from "../constants";
import { icon } from "../editor/icons";
import { normalizeCommandOrder } from "../command-order";
import { activeLocale, commandLabel, commandSearchTerms, t } from "../i18n";

export type CMD_TYPE = (typeof HEADING_MENU)[number];
export interface ExamplePluginSettings {
    nonEmptyLineDisabled: boolean;
    showPlaceholder: boolean;
    disableSelectionMenu: boolean;
    cmdsSorting: CMD_TYPE[];
    disabledCmdsSorting: CMD_TYPE[];
    commandOrder: CMD_TYPE[];
}

function visibilitySummary(settings: ExamplePluginSettings) {
    return t('visibleCommands', { visible: settings.cmdsSorting.length, total: settings.commandOrder.length });
}

export class ExampleSettingTab extends PluginSettingTab {
    private sortable?: Sortable;

    constructor(app: App, private plugin: TypingAsstPlugin) {
        super(app, plugin);
    }

    display(): void {
        this.showPreferences(false);
    }

    private createPage() {
        this.hide();
        this.containerEl.empty();
        return this.containerEl.createDiv({ cls: 'ta-settings' });
    }

    private showPreferences(restoreFocus: boolean) {
        const page = this.createPage();
        const header = page.createDiv({ cls: 'ta-settings-header' });
        header.createEl('h2', { text: 'Typing Assistant' });
        const contact = header.createEl('a', {
            text: t('contact'),
            href: 'https://github.com/Jambo2018/notion-assistant-plugin',
            attr: { title: t('feedback').trim() },
        });
        icon(contact.createSpan(), 'external-link', '↗');

        page.createEl('h3', { text: t('editorPreferences') });
        const basic = page.createDiv({ cls: 'ta-settings-basic' });
        const { settings } = this.plugin;
        new Setting(basic)
            .setName(t('blankLineOnly'))
            .setDesc(t('blankLineOnlyDescription'))
            .addToggle(toggle => toggle.setValue(settings.nonEmptyLineDisabled).onChange(value => {
                settings.nonEmptyLineDisabled = value;
                return this.plugin.saveSettings();
            }));
        new Setting(basic)
            .setName(t('typingPlaceholder'))
            .setDesc(t('typingPlaceholderDescription'))
            .addToggle(toggle => toggle.setValue(settings.showPlaceholder).onChange(value => {
                settings.showPlaceholder = value;
                return this.plugin.saveSettings();
            }));
        new Setting(basic)
            .setName(t('selectionOptions'))
            .setDesc(t('selectionOptionsDescription'))
            .addToggle(toggle => toggle.setValue(!settings.disableSelectionMenu).onChange(value => {
                settings.disableSelectionMenu = !value;
                return this.plugin.saveSettings();
            }));

        const manage = page.createEl('button', { cls: 'ta-settings-manage', attr: { type: 'button' } });
        icon(manage.createSpan({ cls: 'ta-settings-menu-icon' }), 'list-ordered');
        const label = manage.createSpan();
        label.createEl('strong', { text: t('commandsMenu') });
        label.createSpan({ cls: 'ta-settings-count', text: visibilitySummary(settings) });
        icon(manage.createSpan({ cls: 'ta-settings-chevron' }), 'chevron-right', '›');
        manage.onclick = () => this.showCommands();
        if (restoreFocus) manage.focus();
    }

    private showCommands() {
        const page = this.createPage();
        const back = page.createEl('button', { cls: 'ta-settings-back', attr: { type: 'button' } });
        icon(back.createSpan(), 'chevron-left', '‹');
        back.createSpan({ text: t('backToSettings') });
        back.onclick = () => this.showPreferences(true);

        const header = page.createDiv({ cls: 'ta-settings-header' });
        const title = header.createEl('h2', { text: t('commandsMenu'), attr: { tabindex: '-1' } });
        const count = header.createSpan({ cls: 'ta-settings-count', attr: { 'aria-live': 'polite' } });
        const search = page.createEl('input', {
            cls: 'ta-settings-search',
            attr: { type: 'search', placeholder: t('findCommand'), 'aria-label': t('findCommand') },
        });
        const hint = page.createEl('p', { cls: 'ta-settings-hint' });
        const list = page.createDiv({ cls: 'ta-command-settings-list', attr: { role: 'list', 'aria-label': t('commandsMenu') } });
        const empty = page.createEl('p', { cls: 'ta-settings-empty', text: t('noCommandMatches'), attr: { role: 'status' } });

        const { settings } = this.plugin;
        const visible = new Set(settings.cmdsSorting);
        const locale = activeLocale();
        const rows = new Map<CMD_TYPE, {
            row: HTMLElement; terms: string[]; toggle: ToggleComponent; up: HTMLButtonElement; down: HTMLButtonElement;
        }>();

        const update = () => {
            const query = search.value.trim().toLocaleLowerCase();
            let matches = 0;
            for (const [cmd, { row, terms, toggle, up, down }] of rows) {
                row.hidden = !terms.some(term => term.includes(query));
                if (!row.hidden) matches++;
                up.disabled = !!query || row === list.firstElementChild;
                down.disabled = !!query || row === list.lastElementChild;
                toggle.setDisabled(visible.size <= 5 && visible.has(cmd));
                row.classList.toggle('is-hidden-command', !visible.has(cmd));
            }
            this.sortable?.option('disabled', !!query);
            list.classList.toggle('is-filtered', !!query);
            list.hidden = matches === 0;
            empty.hidden = matches > 0;
            hint.textContent = t(query ? 'clearToReorder' : 'commandsMenuDescription');
            count.textContent = visibilitySummary(settings);
        };

        const save = () => {
            const commandOrder = Array.from(list.children, row => (row as HTMLElement).dataset.cmd as CMD_TYPE);
            Object.assign(settings, normalizeCommandOrder({ commandOrder, cmdsSorting: [...visible] }));
            update();
            return this.plugin.saveSettings();
        };

        for (const cmd of settings.commandOrder) {
            const name = commandLabel(cmd, locale);
            const row = list.createDiv({ cls: 'ta-command-setting', attr: { 'data-cmd': cmd, role: 'listitem' } });
            icon(row.createSpan({ cls: 'ta-command-setting-grip' }), 'grip-vertical', '⠿');
            icon(row.createSpan({ cls: 'ta-command-setting-icon' }), CMD_CONFIG[cmd].icon);
            row.createSpan({ cls: 'ta-command-name', text: name });
            const moves = row.createDiv({ cls: 'ta-command-moves' });
            const moveButton = (direction: 'up' | 'down') => {
                const upwards = direction === 'up';
                const label = t(upwards ? 'moveUp' : 'moveDown', { command: name });
                const button = moves.createEl('button', { attr: { type: 'button', title: label, 'aria-label': label } });
                icon(button.createSpan(), 'arrow-' + direction, upwards ? '↑' : '↓');
                button.onclick = async () => {
                    const neighbor = upwards ? row.previousElementSibling : row.nextElementSibling;
                    if (!neighbor || button.disabled) return;
                    list.insertBefore(row, upwards ? neighbor : neighbor.nextElementSibling);
                    const saved = save();
                    const controls = rows.get(cmd)!;
                    const opposite = upwards ? controls.down : controls.up;
                    (button.disabled ? opposite : button).focus();
                    row.scrollIntoView?.({ block: 'nearest' });
                    await saved;
                };
                return button;
            };
            const up = moveButton('up');
            const down = moveButton('down');
            const toggle = new ToggleComponent(row);
            toggle.setTooltip(t('showInInitialMenu')).setValue(visible.has(cmd)).onChange(value => {
                if (!value && visible.has(cmd) && visible.size <= 5) {
                    toggle.setValue(true);
                    return;
                }
                if (value) visible.add(cmd);
                else visible.delete(cmd);
                return save();
            });
            toggle.toggleEl.setAttribute('aria-label', name + ' · ' + t('showInInitialMenu'));
            rows.set(cmd, { row, up, down, toggle, terms: commandSearchTerms(cmd, locale).map(term => term.toLocaleLowerCase()) });
        }

        this.sortable = new Sortable(list, { handle: '.ta-command-setting-grip', onEnd: save });
        search.oninput = () => { update(); list.scrollTop = 0; };
        page.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            event.stopPropagation();
            if (search.value) {
                search.value = '';
                update();
                search.focus();
            } else {
                this.showPreferences(true);
            }
        });
        update();
        title.focus();
    }

    hide() {
        this.sortable?.destroy();
        this.sortable = undefined;
    }
}
