// import ExamplePlugin from "./main";
import TypingAsstPlugin from "main";
import { App, PluginSettingTab, Setting, ToggleComponent } from "obsidian";
import Sortable from "sortablejs";
import { CMD_CONFIG, HEADING_MENU } from "src/constants";
import { icon } from "../editor/icons";
import { normalizeCommandOrder } from "src/command-order";
import { commandLabel, t } from "../i18n";

export type CMD_TYPE = (typeof HEADING_MENU)[number]
export interface ExamplePluginSettings {
    nonEmptyLineDisabled: boolean;
    showPlaceholder: boolean;
    disableSelectionMenu: boolean;
    cmdsSorting: CMD_TYPE[];
    disabledCmdsSorting: CMD_TYPE[];
    commandOrder: CMD_TYPE[];
}
export class ExampleSettingTab extends PluginSettingTab {
    plugin: TypingAsstPlugin;
    hasChanged: boolean;

    constructor(app: App, plugin: TypingAsstPlugin) {
        super(app, plugin);
        this.plugin = plugin;
        this.hasChanged = false;
    }

    display(): void {
        const { containerEl } = this;

        containerEl.empty();

        containerEl.createEl("h2", { text: "Typing Assistant" });

        containerEl.createEl("p", { text: t('feedback') }).createEl("a", {
            text: t('contact'),
            href: "https://github.com/Jambo2018/notion-assistant-plugin",
        });

        new Setting(containerEl)
            .setName(t('blankLineOnly'))
            .setDesc(t('blankLineOnlyDescription'))
            .addToggle((component) =>
                component
                    .setValue(this.plugin.settings.nonEmptyLineDisabled)
                    .onChange(async (value) => {
                        this.hasChanged = true;
                        this.plugin.settings.nonEmptyLineDisabled = value;
                        await this.plugin.saveSettings();
                    })
            );

        new Setting(containerEl)
            .setName(t('typingPlaceholder'))
            .setDesc(t('typingPlaceholderDescription'))
            .addToggle((component) =>
                component
                    .setValue(this.plugin.settings.showPlaceholder)
                    .onChange(async (value) => {
                        this.hasChanged = true;
                        this.plugin.settings.showPlaceholder = value;
                        await this.plugin.saveSettings();
                    })
            );

        new Setting(containerEl)
            .setName(t('selectionOptions'))
            .setDesc(t('selectionOptionsDescription'))
            .addToggle((component) =>
                component
                    .setValue(!this.plugin.settings.disableSelectionMenu)
                    .onChange(async (value) => {
                        this.plugin.settings.disableSelectionMenu = !value;
                        await this.plugin.saveSettings();
                    })
            );


        new Setting(containerEl)
            .setName(t('commandsMenu'))
            .setDesc(t('commandsMenuDescription'))

        const CmdSettings = containerEl.createDiv({ cls: "heading-config" })

        const enabledSet = new Set(this.plugin.settings.cmdsSorting)
        const cmdsAll = this.plugin.settings.commandOrder
        const toggleMap = new Map<CMD_TYPE, ToggleComponent>()

        const getCmdsFromContainer = (container: HTMLElement): CMD_TYPE[] => {
            return Array.from(container.children)
                .map((item) => item.getAttribute("data-cmd") as CMD_TYPE)
                .filter((cmd): cmd is CMD_TYPE => Boolean(cmd && HEADING_MENU.includes(cmd)))
        }

        const updateToggleDisabledStates = () => {
            for (const [cmd, toggle] of toggleMap.entries()) {
                toggle.setDisabled(enabledSet.size <= 5 && enabledSet.has(cmd))
            }
        }

        const updateAndSaveOrder = async () => {
            const order = normalizeCommandOrder({
                commandOrder: getCmdsFromContainer(CmdSettings),
                cmdsSorting: [...enabledSet],
            })
            Object.assign(this.plugin.settings, order)
            updateToggleDisabledStates()
            this.hasChanged = true
            await this.plugin.saveSettings()
        }

        for (let i = 0; i < cmdsAll.length; i++) {
            const cmd = cmdsAll[i]
            const isChecked = enabledSet.has(cmd)
            const HeaderItem = CmdSettings.createDiv({
                cls: isChecked ? 'heading-item' : 'heading-item is-hidden-command',
                attr: { 'data-cmd': cmd },
            })
            const IconDiv = HeaderItem.createDiv({ cls: 'heading-item-icon' })
            icon(IconDiv, CMD_CONFIG[cmd].icon);
            new Setting(HeaderItem)
                .setName(commandLabel(cmd))
                .addToggle((component) => {
                    toggleMap.set(cmd, component)
                    component.setValue(isChecked)
                        .setTooltip(t('showInInitialMenu'))
                        .onChange(async (visible) => {
                            if (!visible && enabledSet.has(cmd) && enabledSet.size <= 5) {
                                component.setValue(true)
                                return
                            }
                            if (visible) {
                                enabledSet.add(cmd)
                                HeaderItem.removeClass('is-hidden-command')
                            } else {
                                enabledSet.delete(cmd)
                                HeaderItem.addClass('is-hidden-command')
                            }
                            await updateAndSaveOrder()
                        })
                })
        }
        updateToggleDisabledStates()

        new Sortable(CmdSettings, {
            filter: '.setting-item-control',
            preventOnFilter: false,
            onEnd: async () => {
                await updateAndSaveOrder()
            },
        })
    }

    hide() {
        if (this.hasChanged) {
            (this.app as any).commands.executeCommandById("app:reload");
        }
    }
}
