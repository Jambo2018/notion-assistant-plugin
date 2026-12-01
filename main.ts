import { Editor, Plugin, Platform } from 'obsidian';
import { normalizeCommandOrder } from './src/command-order';
import { normalizeCustomCommands } from './src/custom-command';
import { CODE_LAN } from './src/constants';
import { ExamplePluginSettings, ExampleSettingTab } from './src/components/plugin-setting';
import { generateBookMark } from './src/util/link-bookmark';
import { loadCommands } from './src/util/cmd-generate';
import { EditorController, createEditorExtension } from './src/editor/controller';
import { insertEdit } from './src/editor/commands';
import { BlockType, convertBlock, toggleUnderline, blockAt } from './src/editor/markdown';
import { t } from './src/i18n';

export default class TypingAsstPlugin extends Plugin {
    settings: ExamplePluginSettings;
    private editors = new Set<EditorController>();
    private pendingSettingsWrite = Promise.resolve();
    async loadSettings() {
        const saved = await this.loadData() ?? {};
        const customCommands = normalizeCustomCommands(saved.customCommands);
        this.settings = Object.assign({ nonEmptyLineDisabled: false, showPlaceholder: true, disableSelectionMenu: Platform.isMobile },
            saved, { customCommands }, normalizeCommandOrder(saved, customCommands));
    }
    saveSettings(): Promise<void> {
        this.refreshSettings();
        const snapshot = { ...this.settings };
        const write = this.pendingSettingsWrite.then(() => this.saveData(snapshot));
        this.pendingSettingsWrite = write.catch(() => {});
        return write;
    }
    refreshSettings() {
        document.documentElement.style.setProperty('--show-empty-prompt', this.settings.showPlaceholder ? 'block' : 'none');
        document.documentElement.style.setProperty('--ta-empty-line-hint', JSON.stringify(t('emptyLineHint')));
        for (const editor of this.editors) editor.refresh();
    }
    async onload() {
        await this.loadSettings();
        this.addSettingTab(new ExampleSettingTab(this.app, this));
        loadCommands.call(this);
        this.registerEditorExtension(createEditorExtension(this.app, () => this.settings, this.editors));
        this.registerMarkdownCodeBlockProcessor(CODE_LAN, (source, el) => { el.appendChild(generateBookMark(source, el.ownerDocument)); });
        this.refreshSettings();
    }
    executeInsert(editor: Editor, id: string) {
        const controller = [...this.editors].find(c => c.info()?.editor === editor);
        if (controller) { controller.run(id); return; }
        // Legacy editor fallback uses only the public Editor API, with no slash inference.
        if (editor.listSelections().length !== 1 || id === 'bookmark') return;
        const text = editor.getValue(), from = editor.posToOffset(editor.getCursor('from')), to = editor.posToOffset(editor.getCursor('to'));
        if (blockAt(text, from).reason) return;
        const edit = insertEdit(text, from, to, id);
        if (edit) {
            const updated = text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
            const position = (offset: number) => { const parts = updated.slice(0, offset).split('\n'); return { line: parts.length - 1, ch: parts[parts.length - 1].length }; };
            editor.transaction({ changes: [{ from: editor.offsetToPos(edit.from), to: editor.offsetToPos(edit.to), text: edit.insert }], selection: { from: position(edit.anchor), to: position(edit.head) } });
        }
    }
    executeUnderline(editor: Editor) {
        const controller = [...this.editors].find(c => c.info()?.editor === editor);
        if (controller) { controller.underline(); return; }
        if (editor.listSelections().length !== 1) return;
        const from = editor.posToOffset(editor.getCursor('from')), to = editor.posToOffset(editor.getCursor('to'));
        const edit = toggleUnderline(editor.getValue(), from, to);
        if (edit) editor.transaction({ changes: [{ from: editor.offsetToPos(edit.from), to: editor.offsetToPos(edit.to), text: edit.insert }] });
    }
    executeConvert(editor: Editor, target: BlockType) {
        const controller = [...this.editors].find(c => c.info()?.editor === editor);
        if (controller) { controller.convert(target); return; }
        if (editor.listSelections().length !== 1) return;
        const from = editor.posToOffset(editor.getCursor('from')), to = editor.posToOffset(editor.getCursor('to'));
        const edit = convertBlock(editor.getValue(), from, to, target);
        if (edit) editor.transaction({ changes: [{ from: editor.offsetToPos(edit.from), to: editor.offsetToPos(edit.to), text: edit.insert }] });
    }
    onunload() {
        for (const editor of this.editors) editor.destroy();
        this.editors.clear();
        document.documentElement.style.removeProperty('--show-empty-prompt');
        document.documentElement.style.removeProperty('--ta-empty-line-hint');
    }
}
