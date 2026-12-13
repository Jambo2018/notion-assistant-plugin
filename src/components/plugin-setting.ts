import type TypingAsstPlugin from "main";
import { App, PluginSettingTab, Setting, SettingPage, ToggleComponent } from "obsidian";
import type { SettingDefinitionItem } from "obsidian";
import { CMD_CONFIG, HEADING_MENU } from "../constants";
import { icon } from "../editor/icons";
import { MIN_VISIBLE_COMMANDS, normalizeCommandOrder } from "../command-order";
import { DEFAULT_TOOLBAR_ORDER, TOOLBAR_COLUMNS } from "../selection-order";
import type { ToolbarAction } from "../selection-order";
import { isCustomCommandId, newCustomCommandId } from "../custom-command";
import type { CommandId, CustomCommand, CustomCommandId } from "../custom-command";
import { activeLocale, commandLabel, commandSearchTerms, t } from "../i18n";
import type { Messages } from "../i18n/catalog";
import { CustomCommandModal, DeleteCustomCommandModal } from "./custom-command-modal";
import { enableOrderDrag, moveToSlot } from "./order-drag";

const repositoryUrl = 'https://github.com/Jambo2018/notion-assistant-plugin';

export type CMD_TYPE = (typeof HEADING_MENU)[number];
export interface ExamplePluginSettings {
    nonEmptyLineDisabled: boolean;
    showPlaceholder: boolean;
    disableSelectionMenu: boolean;
    selectionToolbarOrder: readonly ToolbarAction[];
    cmdsSorting: CommandId[];
    disabledCmdsSorting: CommandId[];
    commandOrder: CommandId[];
    customCommands: CustomCommand[];
}

function visibilitySummary(settings: ExamplePluginSettings) {
    return t('visibleCommands', { visible: settings.cmdsSorting.length, total: settings.commandOrder.length });
}

type Manager = 'commandsMenu' | 'selectionToolbarOrder';

function addOrderLabel(row: HTMLElement, name: string, iconName: string) {
    icon(row.createSpan({ cls: 'ta-command-setting-grip' }), 'grip-vertical', '⠿');
    icon(row.createSpan({ cls: 'ta-command-setting-icon' }), iconName, name.slice(0, 1));
    row.createSpan({ cls: 'ta-command-name', text: name });
}

function addMoveButtons(row: HTMLElement, name: string, save: () => void) {
    const moves = row.createDiv({ cls: 'ta-command-moves' });
    const moveButton = (direction: 'up' | 'down') => {
        const upwards = direction === 'up';
        const label = t(upwards ? 'moveUp' : 'moveDown', { command: name });
        const button = moves.createEl('button', { attr: { type: 'button', 'aria-label': label } });
        icon(button.createSpan(), 'arrow-' + direction, upwards ? '↑' : '↓');
        button.onclick = () => {
            const neighbor = upwards ? row.previousElementSibling : row.nextElementSibling;
            if (!neighbor || button.disabled) return;
            if (upwards) neighbor.before(row);
            else neighbor.after(row);
            save();
            const opposite = upwards ? down : up;
            (button.disabled ? opposite : button).focus();
            row.scrollIntoView?.({ block: 'nearest' });
        };
        return button;
    };
    const up = moveButton('up');
    const down = moveButton('down');
    return (disabled = false) => {
        up.disabled = disabled || !row.previousElementSibling;
        down.disabled = disabled || !row.nextElementSibling;
    };
}

export class ExampleSettingTab extends PluginSettingTab {
    private stopSorting?: () => void;

    constructor(app: App, private plugin: TypingAsstPlugin) {
        super(app, plugin);
    }

    display(): void {
        this.showPreferences();
    }

    getSettingDefinitions(): SettingDefinitionItem[] {
        const Page = SettingPage;
        if (typeof Page !== 'function') return [];
        const show = (name: Manager, container: HTMLElement, back?: () => void) => this.showManager(name, container, back);
        const hide = () => this.hide();
        const page = (name: Manager) => () => new class extends Page {
            display() {
                const back = this.titlebarEl.querySelector<HTMLElement>('.setting-page-back-button');
                show(name, this.containerEl, back ? () => back.click() : undefined);
            }
            hide() { hide(); }
        }();
        return [
            { type: 'group', heading: t('editorPreferences'), items: this.preferenceDefinitions() },
            {
                type: 'page',
                name: t('commandsMenu'),
                displayValue: () => visibilitySummary(this.plugin.settings),
                page: page('commandsMenu'),
            },
            { type: 'page', name: t('selectionToolbarOrder'), page: page('selectionToolbarOrder') },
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

    private showPreferences(restoreFocus?: Manager) {
        const page = this.createPage();
        const header = page.createDiv({ cls: 'ta-settings-header' });
        this.heading(header, 'Typing Assistant', 2);
        this.heading(page, t('editorPreferences'), 3);
        const basic = page.createDiv({ cls: 'ta-settings-basic' });
        const { settings } = this.plugin;
        for (const definition of this.preferenceDefinitions()) {
            definition.render(new Setting(basic).setName(definition.name).setDesc(definition.desc));
        }

        const addManager = (name: Manager, iconName: string, description?: string) => {
            const manage = page.createEl('button', { cls: 'ta-settings-manage', attr: { type: 'button' } });
            icon(manage.createSpan({ cls: 'ta-settings-menu-icon' }), iconName);
            const label = manage.createSpan();
            label.createEl('strong', { text: t(name) });
            if (description) label.createSpan({ cls: 'ta-settings-count', text: description });
            icon(manage.createSpan({ cls: 'ta-settings-chevron' }), 'chevron-right', '›');
            manage.onclick = () => this.showManager(name, this.containerEl, () => this.showPreferences(name));
            if (restoreFocus === name) manage.focus();
        };
        addManager('commandsMenu', 'list-ordered', visibilitySummary(settings));
        addManager('selectionToolbarOrder', 'layout-grid');

        const support = page.createEl('footer', { cls: 'ta-settings-support' });
        this.heading(support, t('projectCommunity'), 3);
        this.renderSupportLinks(support);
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

    private showManager(name: Manager, container: HTMLElement, goBack?: () => void, focus?: CustomCommandId | 'add') {
        const page = this.createPage(container);
        const showBackButton = container === this.containerEl;
        if (showBackButton && goBack) {
            const back = page.createEl('button', { cls: 'ta-settings-back', attr: { type: 'button' } });
            icon(back.createSpan(), 'chevron-left', '‹');
            back.createSpan({ text: t('backToSettings') });
            back.onclick = goBack;
        }
        const header = showBackButton ? page.createDiv({ cls: 'ta-settings-header' }) : undefined;
        const title = header && this.heading(header, t(name), 2);
        if (title) title.tabIndex = -1;
        let filter: { search: HTMLInputElement; update: () => void } | undefined;
        page.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
            if (!filter?.search.value && !goBack) return;
            event.preventDefault();
            event.stopPropagation();
            if (filter?.search.value) {
                filter.search.value = '';
                filter.update();
                filter.search.focus();
            } else {
                goBack?.();
            }
        });
        if (name === 'selectionToolbarOrder') {
            const grid = this.renderToolbarOrder(page);
            (title ?? grid).focus();
            return;
        }
        const reopen = (target: CustomCommandId | 'add') => {
            if (page.isConnected && container.contains(page)) this.showManager(name, container, goBack, target);
        };
        const count = (header ?? page).createSpan({ cls: 'ta-settings-count', attr: { 'aria-live': 'polite' } });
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
            row: HTMLElement; terms: string[]; toggle: ToggleComponent; updateMoves: (disabled: boolean) => void; edit?: HTMLButtonElement;
        }>();

        const update = () => {
            const query = search.value.trim().normalize('NFC').toLocaleLowerCase();
            let matches = 0;
            for (const [cmd, { row, terms, toggle, updateMoves }] of rows) {
                row.hidden = !terms.some(term => term.includes(query));
                if (!row.hidden) matches++;
                updateMoves(!!query);
                const disabled = visible.size <= MIN_VISIBLE_COMMANDS && visible.has(cmd);
                if (typeof toggle.setDisabled === 'function') toggle.setDisabled(disabled);
                else {
                    toggle.disabled = disabled;
                    toggle.toggleEl.setAttribute('aria-disabled', String(disabled));
                    toggle.toggleEl.classList.toggle('is-disabled', disabled);
                }
                row.classList.toggle('is-hidden-command', !visible.has(cmd));
            }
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
            const row = list.createDiv({ cls: 'ta-command-setting', attr: { role: 'listitem', 'data-cmd': cmd } });
            addOrderLabel(row, name, builtIn ? CMD_CONFIG[builtIn].icon : 'file-text');
            let edit: HTMLButtonElement | undefined;
            if (command) {
                const actions = row.createDiv({ cls: 'ta-custom-command-row-actions' });
                const label = t('editCustomCommand', { command: name });
                edit = actions.createEl('button', {
                    cls: 'ta-edit-custom-command', attr: { type: 'button', 'aria-label': label },
                });
                icon(edit.createSpan(), 'pencil', '✎');
                edit.onclick = () => this.openCustomCommand(page, reopen, command);
                const deleteLabel = t('deleteNamedCustomCommand', { command: name });
                const remove = actions.createEl('button', {
                    cls: 'ta-delete-custom-command', attr: { type: 'button', 'aria-label': deleteLabel },
                });
                icon(remove.createSpan(), 'trash-2', '×');
                remove.onclick = () => new DeleteCustomCommandModal(this.app, name, () => this.saveCustomCommand(command.id), () => reopen('add')).open();
            }
            const updateMoves = addMoveButtons(row, name, save);
            const toggle = new ToggleComponent(row);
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
            rows.set(cmd, { row, updateMoves, toggle, edit, terms: terms.map(term => term.normalize('NFC').toLocaleLowerCase()) });
        }

        this.stopSorting = enableOrderDrag(list, save);
        search.oninput = () => { update(); list.scrollTop = 0; };
        filter = { search, update };
        update();
        const target = focus === 'add' ? add : focus && rows.get(focus)?.edit;
        (target || title || search).focus();
    }

    private renderToolbarOrder(page: HTMLElement) {
        const { settings } = this.plugin;
        const grid = page.createDiv({ cls: 'ta-toolbar-grid', attr: {
            role: 'group', 'aria-label': t('selectionToolbarOrder'), tabindex: '-1',
        } });
        const reset = page.createEl('button', { cls: 'ta-toolbar-reset', text: t('resetToolbarOrder'), attr: { type: 'button' } });
        const buttons = new Map<ToolbarAction, HTMLButtonElement>();
        const updateReset = () => {
            reset.disabled = settings.selectionToolbarOrder.every((id, index) => id === DEFAULT_TOOLBAR_ORDER[index]);
        };
        const save = () => {
            settings.selectionToolbarOrder = Array.from(grid.children, el => (el as HTMLElement).dataset.action as ToolbarAction);
            updateReset();
            this.persist();
        };
        const steps: Record<string, number> = {
            ArrowLeft: -1, ArrowRight: 1, ArrowUp: -TOOLBAR_COLUMNS, ArrowDown: TOOLBAR_COLUMNS,
        };
        for (const id of settings.selectionToolbarOrder) {
            const button = grid.createEl('button', { cls: 'ta-toolbar-item', attr: {
                type: 'button', 'data-action': id, 'aria-keyshortcuts': Object.keys(steps).join(' '),
            } });
            addOrderLabel(button, t(id), id);
            buttons.set(id, button);
            button.onkeydown = event => {
                const step = steps[event.key];
                if (!step || grid.classList.contains('is-reordering')) return;
                event.preventDefault();
                event.stopPropagation();
                const target = grid.children[settings.selectionToolbarOrder.indexOf(id) + step];
                if (!target) return;
                moveToSlot(button, target);
                button.focus();
                save();
            };
        }
        reset.onclick = () => {
            for (const id of DEFAULT_TOOLBAR_ORDER) grid.append(buttons.get(id)!);
            save();
            grid.focus();
        };
        this.stopSorting = enableOrderDrag(grid, save, 'grid');
        updateReset();
        return grid;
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
        this.stopSorting?.();
        this.stopSorting = undefined;
    }
}
