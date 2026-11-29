import type TypingAsstPlugin from "main";
import { App, PluginSettingTab, Setting, ToggleComponent } from "obsidian";
import Sortable from "sortablejs";
import { CMD_CONFIG, HEADING_MENU } from "../constants";
import { icon } from "../editor/icons";
import { MIN_VISIBLE_COMMANDS, normalizeCommandOrder } from "../command-order";
import { isCustomCommandId, newCustomCommandId } from "../custom-command";
import type { CommandId, CustomCommand, CustomCommandId } from "../custom-command";
import { activeLocale, commandLabel, commandSearchTerms, t } from "../i18n";
import type { Messages } from "../i18n/catalog";
import { CustomCommandModal, DeleteCustomCommandModal } from "./custom-command-modal";

const repositoryUrl = 'https://github.com/Jambo2018/notion-assistant-plugin';

export type CMD_TYPE = (typeof HEADING_MENU)[number];
export interface ExamplePluginSettings {
    nonEmptyLineDisabled: boolean;
    showPlaceholder: boolean;
    disableSelectionMenu: boolean;
    cmdsSorting: CommandId[];
    disabledCmdsSorting: CommandId[];
    commandOrder: CommandId[];
    customCommands: CustomCommand[];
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

        const support = page.createEl('footer', { cls: 'ta-settings-support' });
        support.createEl('h3', { text: t('projectCommunity') });
        const links = support.createDiv({ cls: 'ta-settings-support-links' });
        const feedback = links.createEl('a', { href: repositoryUrl + '/issues', attr: { target: '_blank', rel: 'noopener noreferrer' } });
        icon(feedback.createSpan(), 'message-square', '💬');
        feedback.createSpan({ text: t('shareFeedback') });
        icon(feedback.createSpan(), 'external-link', '↗');
        const star = links.createEl('a', { href: repositoryUrl, attr: { target: '_blank', rel: 'noopener noreferrer' } });
        icon(star.createSpan(), 'star', '☆');
        star.createSpan({ text: t('starOnGitHub') });
        icon(star.createSpan(), 'external-link', '↗');
        if (restoreFocus) manage.focus();
    }

    private showCommands(focus?: CustomCommandId | 'add') {
        const page = this.createPage();
        const back = page.createEl('button', { cls: 'ta-settings-back', attr: { type: 'button' } });
        icon(back.createSpan(), 'chevron-left', '‹');
        back.createSpan({ text: t('backToSettings') });
        back.onclick = () => this.showPreferences(true);

        const header = page.createDiv({ cls: 'ta-settings-header' });
        const title = header.createEl('h2', { text: t('commandsMenu'), attr: { tabindex: '-1' } });
        const count = header.createSpan({ cls: 'ta-settings-count', attr: { 'aria-live': 'polite' } });
        const controls = page.createDiv({ cls: 'ta-command-controls' });
        const search = controls.createEl('input', {
            cls: 'ta-settings-search',
            attr: { type: 'search', placeholder: t('findCommand'), 'aria-label': t('findCommand') },
        });
        const add = controls.createEl('button', { cls: 'ta-add-custom-command', text: t('addCustomCommand'), attr: { type: 'button' } });
        add.onclick = () => this.openCustomCommand(page);
        const hint = page.createEl('p', { cls: 'ta-settings-hint' });
        const list = page.createDiv({ cls: 'ta-command-settings-list', attr: { role: 'list', 'aria-label': t('commandsMenu') } });
        const empty = page.createEl('p', { cls: 'ta-settings-empty', text: t('noCommandMatches'), attr: { role: 'status' } });

        const { settings } = this.plugin;
        const visible = new Set(settings.cmdsSorting);
        const locale = activeLocale();
        const custom = new Map(settings.customCommands.map(command => [command.id, command]));
        const rows = new Map<CommandId, {
            row: HTMLElement; terms: string[]; toggle: ToggleComponent; up: HTMLButtonElement; down: HTMLButtonElement; edit?: HTMLButtonElement;
        }>();

        const update = () => {
            const query = search.value.trim().normalize('NFC').toLocaleLowerCase();
            let matches = 0;
            for (const [cmd, { row, terms, toggle, up, down }] of rows) {
                row.hidden = !terms.some(term => term.includes(query));
                if (!row.hidden) matches++;
                up.disabled = !!query || row === list.firstElementChild;
                down.disabled = !!query || row === list.lastElementChild;
                toggle.setDisabled(visible.size <= MIN_VISIBLE_COMMANDS && visible.has(cmd));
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
            const commandOrder = Array.from(list.children, row => (row as HTMLElement).dataset.cmd as CommandId);
            Object.assign(settings, normalizeCommandOrder({ commandOrder, cmdsSorting: [...visible] }, settings.customCommands));
            update();
            return this.plugin.saveSettings();
        };

        for (const cmd of settings.commandOrder) {
            const builtIn = isCustomCommandId(cmd) ? undefined : cmd;
            const command = isCustomCommandId(cmd) ? custom.get(cmd) : undefined;
            if (!builtIn && !command) continue;
            const name = builtIn ? commandLabel(builtIn, locale) : command!.name;
            const row = list.createDiv({ cls: 'ta-command-setting', attr: { 'data-cmd': cmd, role: 'listitem' } });
            icon(row.createSpan({ cls: 'ta-command-setting-grip' }), 'grip-vertical', '⠿');
            icon(row.createSpan({ cls: 'ta-command-setting-icon' }), builtIn ? CMD_CONFIG[builtIn].icon : 'file-text');
            row.createSpan({ cls: 'ta-command-name', text: name });
            let edit: HTMLButtonElement | undefined;
            if (command) {
                const actions = row.createDiv({ cls: 'ta-custom-command-row-actions' });
                const label = t('editCustomCommand', { command: name });
                edit = actions.createEl('button', {
                    cls: 'ta-edit-custom-command', attr: { type: 'button', title: label, 'aria-label': label },
                });
                icon(edit.createSpan(), 'pencil', '✎');
                edit.onclick = () => this.openCustomCommand(page, command);
                const deleteLabel = t('deleteNamedCustomCommand', { command: name });
                const remove = actions.createEl('button', {
                    cls: 'ta-delete-custom-command', attr: { type: 'button', title: deleteLabel, 'aria-label': deleteLabel },
                });
                icon(remove.createSpan(), 'trash-2', '×');
                remove.onclick = () => new DeleteCustomCommandModal(this.app, name, () => this.saveCustomCommand(command.id), () => {
                    if (this.containerEl.contains(page)) this.showCommands('add');
                }).open();
            }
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
                if (!value && visible.has(cmd) && visible.size <= MIN_VISIBLE_COMMANDS) {
                    toggle.setValue(true);
                    return;
                }
                if (value) visible.add(cmd);
                else visible.delete(cmd);
                return save();
            });
            toggle.toggleEl.setAttribute('aria-label', name + ' · ' + t('showInInitialMenu'));
            const terms = builtIn ? commandSearchTerms(builtIn, locale) : [name];
            rows.set(cmd, { row, up, down, toggle, edit, terms: terms.map(term => term.normalize('NFC').toLocaleLowerCase()) });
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
        const target = focus === 'add' ? add : focus && rows.get(focus)?.edit;
        (target || title).focus();
    }

    private openCustomCommand(page: HTMLElement, command?: CustomCommand) {
        const id = command?.id ?? newCustomCommandId();
        new CustomCommandModal(this.app, command, draft => this.saveCustomCommand(id, draft), () => {
            if (this.containerEl.contains(page)) this.showCommands(id);
        }).open();
    }

    private async saveCustomCommand(id: CustomCommandId, draft?: Pick<CustomCommand, 'name' | 'text'>): Promise<keyof Messages | undefined> {
        const { settings } = this.plugin;
        if (!draft && settings.cmdsSorting.includes(id) && settings.cmdsSorting.length <= MIN_VISIBLE_COMMANDS) {
            return 'customCommandDeleteBlocked';
        }
        const nameKey = (name: string) => name.normalize('NFC').toLowerCase();
        if (draft && settings.customCommands.some(command => command.id !== id && nameKey(command.name) === nameKey(draft.name))) {
            return 'customCommandDuplicate';
        }
        const previous = {
            customCommands: settings.customCommands, commandOrder: settings.commandOrder,
            cmdsSorting: settings.cmdsSorting, disabledCmdsSorting: settings.disabledCmdsSorting,
        };
        const customCommands = settings.customCommands.filter(command => command.id !== id);
        if (draft) customCommands.push({ id, ...draft });
        const next = { customCommands, ...normalizeCommandOrder(settings, customCommands) };
        Object.assign(settings, next);
        try {
            await this.plugin.saveSettings();
        } catch (error) {
            if (settings.customCommands === next.customCommands && settings.commandOrder === next.commandOrder) {
                Object.assign(settings, previous);
                this.plugin.refreshSettings();
            }
            throw error;
        }
    }

    hide() {
        this.sortable?.destroy();
        this.sortable = undefined;
    }
}
