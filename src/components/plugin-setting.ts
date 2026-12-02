import type TypingAsstPlugin from "main";
import { App, PluginSettingTab, Setting, SettingPage, ToggleComponent } from "obsidian";
import type { SettingDefinitionItem } from "obsidian";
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

interface CommandPageNavigation {
    back?: () => void;
    showBackButton?: boolean;
}

export class ExampleSettingTab extends PluginSettingTab {
    private sortable?: Sortable;

    constructor(app: App, private plugin: TypingAsstPlugin) {
        super(app, plugin);
    }

    display(): void {
        this.showPreferences(false);
    }

    getSettingDefinitions(): SettingDefinitionItem[] {
        const Page = SettingPage;
        if (typeof Page !== 'function') return [];
        const showCommands = (container: HTMLElement, navigation: CommandPageNavigation) => this.showCommands(container, navigation);
        const hideCommands = () => this.hide();
        return [
            { type: 'group', heading: t('editorPreferences'), items: this.preferenceDefinitions() },
            {
                type: 'page',
                name: t('commandsMenu'),
                displayValue: () => visibilitySummary(this.plugin.settings),
                page: () => new class extends Page {
                    display() {
                        const back = this.titlebarEl.querySelector<HTMLElement>('.setting-page-back-button');
                        showCommands(this.containerEl, { back: back ? () => back.click() : undefined });
                    }
                    hide() { hideCommands(); }
                }(),
            },
            {
                type: 'group', heading: t('projectCommunity'), items: [{
                    name: '', searchable: false,
                    render: setting => { this.renderSupportLinks(setting.controlEl); },
                }],
            },
        ];
    }

    private preferenceDefinitions() {
        const preferences: { key: 'nonEmptyLineDisabled' | 'showPlaceholder' | 'disableSelectionMenu'; name: keyof Messages; desc: keyof Messages; inverted?: boolean }[] = [
            { key: 'nonEmptyLineDisabled', name: 'blankLineOnly', desc: 'blankLineOnlyDescription' },
            { key: 'showPlaceholder', name: 'typingPlaceholder', desc: 'typingPlaceholderDescription' },
            { key: 'disableSelectionMenu', name: 'selectionOptions', desc: 'selectionOptionsDescription', inverted: true },
        ];
        return preferences.map(({ key, name, desc, inverted = false }) => ({
            name: t(name),
            desc: t(desc),
            render: (setting: Setting) => {
                const { settings } = this.plugin;
                setting.addToggle(toggle => toggle.setValue(settings[key] !== inverted).onChange(value => {
                    settings[key] = value !== inverted;
                    this.persist();
                }));
            },
        }));
    }

    private persist() {
        void this.plugin.saveSettings().catch(error => console.error('Typing Assistant could not save its settings.', error));
    }

    private heading(parent: HTMLElement, name: string, level: 2 | 3) {
        const setting = new Setting(parent).setName(name).setHeading();
        setting.settingEl.classList.add(level === 2 ? 'ta-settings-title' : 'ta-settings-section');
        setting.nameEl.setAttribute('role', 'heading');
        setting.nameEl.setAttribute('aria-level', String(level));
        return setting.nameEl;
    }

    private createPage(container = this.containerEl) {
        this.hide();
        container.empty();
        return container.createDiv({ cls: 'ta-settings' });
    }

    private showPreferences(restoreFocus: boolean) {
        const page = this.createPage();
        const header = page.createDiv({ cls: 'ta-settings-header' });
        this.heading(header, 'Typing Assistant', 2);
        this.heading(page, t('editorPreferences'), 3);
        const basic = page.createDiv({ cls: 'ta-settings-basic' });
        const { settings } = this.plugin;
        for (const definition of this.preferenceDefinitions()) {
            definition.render(new Setting(basic).setName(definition.name).setDesc(definition.desc));
        }

        const manage = page.createEl('button', { cls: 'ta-settings-manage', attr: { type: 'button' } });
        icon(manage.createSpan({ cls: 'ta-settings-menu-icon' }), 'list-ordered');
        const label = manage.createSpan();
        label.createEl('strong', { text: t('commandsMenu') });
        label.createSpan({ cls: 'ta-settings-count', text: visibilitySummary(settings) });
        icon(manage.createSpan({ cls: 'ta-settings-chevron' }), 'chevron-right', '›');
        manage.onclick = () => this.showCommands(this.containerEl, { back: () => this.showPreferences(true), showBackButton: true });

        const support = page.createEl('footer', { cls: 'ta-settings-support' });
        this.heading(support, t('projectCommunity'), 3);
        this.renderSupportLinks(support);
        if (restoreFocus) manage.focus();
    }

    private renderSupportLinks(parent: HTMLElement) {
        const links = parent.createDiv({ cls: 'ta-settings-support-links' });
        const feedback = links.createEl('a', { href: repositoryUrl + '/issues', attr: { target: '_blank', rel: 'noopener noreferrer' } });
        icon(feedback.createSpan(), 'message-square', '💬');
        feedback.createSpan({ text: t('shareFeedback') });
        icon(feedback.createSpan(), 'external-link', '↗');
        const star = links.createEl('a', { href: repositoryUrl, attr: { target: '_blank', rel: 'noopener noreferrer' } });
        icon(star.createSpan(), 'star', '☆');
        star.createSpan({ text: t('starOnGitHub') });
        icon(star.createSpan(), 'external-link', '↗');
    }

    private showCommands(container: HTMLElement, navigation: CommandPageNavigation, focus?: CustomCommandId | 'add') {
        const page = this.createPage(container);
        const { back: goBack, showBackButton } = navigation;
        if (showBackButton && goBack) {
            const back = page.createEl('button', { cls: 'ta-settings-back', attr: { type: 'button' } });
            icon(back.createSpan(), 'chevron-left', '‹');
            back.createSpan({ text: t('backToSettings') });
            back.onclick = goBack;
        }
        const header = page.createDiv({ cls: 'ta-settings-header' });
        const title = showBackButton ? this.heading(header, t('commandsMenu'), 2) : undefined;
        if (title) title.tabIndex = -1;
        const reopen = (target: CustomCommandId | 'add') => {
            if (page.isConnected && container.contains(page)) this.showCommands(container, navigation, target);
        };
        const count = header.createSpan({ cls: 'ta-settings-count', attr: { 'aria-live': 'polite' } });
        const controls = page.createDiv({ cls: 'ta-command-controls' });
        const search = controls.createEl('input', {
            cls: 'ta-settings-search',
            attr: { type: 'search', placeholder: t('findCommand'), 'aria-label': t('findCommand') },
        });
        const add = controls.createEl('button', { cls: 'ta-add-custom-command', text: t('addCustomCommand'), attr: { type: 'button' } });
        add.onclick = () => this.openCustomCommand(page, reopen);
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
                const disabled = visible.size <= MIN_VISIBLE_COMMANDS && visible.has(cmd);
                if (typeof toggle.setDisabled === 'function') toggle.setDisabled(disabled);
                else {
                    toggle.disabled = disabled;
                    toggle.toggleEl.setAttribute('aria-disabled', String(disabled));
                    toggle.toggleEl.classList.toggle('is-disabled', disabled);
                }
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
            this.persist();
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
                edit.onclick = () => this.openCustomCommand(page, reopen, command);
                const deleteLabel = t('deleteNamedCustomCommand', { command: name });
                const remove = actions.createEl('button', {
                    cls: 'ta-delete-custom-command', attr: { type: 'button', title: deleteLabel, 'aria-label': deleteLabel },
                });
                icon(remove.createSpan(), 'trash-2', '×');
                remove.onclick = () => new DeleteCustomCommandModal(this.app, name, () => this.saveCustomCommand(command.id), () => reopen('add')).open();
            }
            const moves = row.createDiv({ cls: 'ta-command-moves' });
            const moveButton = (direction: 'up' | 'down') => {
                const upwards = direction === 'up';
                const label = t(upwards ? 'moveUp' : 'moveDown', { command: name });
                const button = moves.createEl('button', { attr: { type: 'button', title: label, 'aria-label': label } });
                icon(button.createSpan(), 'arrow-' + direction, upwards ? '↑' : '↓');
                button.onclick = () => {
                    const neighbor = upwards ? row.previousElementSibling : row.nextElementSibling;
                    if (!neighbor || button.disabled) return;
                    list.insertBefore(row, upwards ? neighbor : neighbor.nextElementSibling);
                    save();
                    const controls = rows.get(cmd)!;
                    const opposite = upwards ? controls.down : controls.up;
                    (button.disabled ? opposite : button).focus();
                    row.scrollIntoView?.({ block: 'nearest' });
                };
                return button;
            };
            const up = moveButton('up');
            const down = moveButton('down');
            const toggle = new ToggleComponent(row);
            const tooltip = t('showInInitialMenu');
            if (typeof toggle.setTooltip === 'function') toggle.setTooltip(tooltip);
            else toggle.toggleEl.title = tooltip;
            toggle.setValue(visible.has(cmd)).onChange(value => {
                if (!value && visible.has(cmd) && visible.size <= MIN_VISIBLE_COMMANDS) {
                    toggle.setValue(true);
                    return;
                }
                if (value) visible.add(cmd);
                else visible.delete(cmd);
                save();
            });
            toggle.toggleEl.setAttribute('aria-label', name + ' · ' + t('showInInitialMenu'));
            const terms = builtIn ? commandSearchTerms(builtIn, locale) : [name];
            rows.set(cmd, { row, up, down, toggle, edit, terms: terms.map(term => term.normalize('NFC').toLocaleLowerCase()) });
        }

        this.sortable = new Sortable(list, { handle: '.ta-command-setting-grip', onEnd: save });
        search.oninput = () => { update(); list.scrollTop = 0; };
        page.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
            if (!search.value && !goBack) return;
            event.preventDefault();
            event.stopPropagation();
            if (search.value) {
                search.value = '';
                update();
                search.focus();
            } else {
                goBack?.();
            }
        });
        update();
        const target = focus === 'add' ? add : focus && rows.get(focus)?.edit;
        (target || title || search).focus();
    }

    private openCustomCommand(page: HTMLElement, reopen: (target: CustomCommandId) => void, command?: CustomCommand) {
        const id = command?.id ?? newCustomCommandId(page.ownerDocument.defaultView);
        new CustomCommandModal(this.app, command, draft => this.saveCustomCommand(id, draft), () => reopen(id)).open();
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
