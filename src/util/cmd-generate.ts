import { Editor } from 'obsidian';
import type TypingAsstPlugin from '../../main';
import { CMD_CONFIG, HEADING_MENU } from '../constants';
import { commandLabel, t } from '../i18n';

/** Preserve existing public IDs; execution receives the actual command editor. */
export function loadCommands(this: TypingAsstPlugin) {
    for (const key of HEADING_MENU) {
        const id = CMD_CONFIG[key].cmd.replace(/^typing-assistant:/, '');
        this.addCommand({ id, name: commandLabel(key), editorCallback: (editor: Editor) => this.executeInsert(editor, key) });
    }
    this.addCommand({ id: 'todo-list', name: t('convertTo', { command: t('toDoList') }), editorCallback: editor => this.executeConvert(editor, 'todo') });
    this.addCommand({ id: 'underline', name: t('toggleUnderline'), editorCallback: editor => this.executeUnderline(editor) });
}
