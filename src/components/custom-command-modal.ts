import { App, Menu, Modal, setIcon } from 'obsidian';
import type { CustomCommand } from '../custom-command';
import { t } from '../i18n';
import type { Messages } from '../i18n/catalog';

type Draft = Pick<CustomCommand, 'name' | 'text'>;
const paragraphIndent = '\u200c\u3000\u3000';
const fullWidthSpace = '\u3000';
const characterPresets = [
    { label: 'indentCharacters', shortcutLabel: () => t('paragraphIndentName'), value: paragraphIndent },
    { label: 'fullWidthSpace', value: fullWidthSpace },
    { label: 'tabCharacter', shortcutLabel: () => 'Tab', value: '\t' },
    { label: 'nonBreakingSpace', value: '\u00a0' },
] as const;
let nextTextFieldId = 0;

export class CustomCommandModal extends Modal {
    private characterMenu?: Menu;
    private characterToolsObserver?: ResizeObserver;

    constructor(
        app: App,
        private command: CustomCommand | undefined,
        private save: (draft: Draft) => Promise<keyof Messages | undefined>,
        private done: () => void,
    ) { super(app); }

    onOpen() {
        this.modalEl.classList.add('ta-custom-command-dialog');
        const form = this.contentEl.createDiv({ cls: 'ta-custom-command-form' });
        const header = form.createEl('header', { cls: 'ta-custom-command-header' });
        header.createEl('h2', { text: t(this.command ? 'editCustomCommandTitle' : 'addCustomCommand') });
        header.createEl('p', { cls: 'ta-custom-command-intro', text: t('customCommandIntro') });
        const nameLabel = form.createEl('label', { text: t('customCommandName') });
        const name = nameLabel.createEl('input', { attr: { type: 'text' } });
        name.value = this.command?.name ?? '';
        const textField = form.createDiv({ cls: 'ta-custom-command-text-field' });
        const textTools = textField.createDiv({ cls: 'ta-custom-command-text-tools' });
        const textId = `ta-custom-command-text-${++nextTextFieldId}`;
        const textLabel = textTools.createEl('label', { text: t('customCommandText'), attr: { for: textId } });
        const shortcuts = textTools.createDiv({ cls: 'ta-custom-command-character-shortcuts' });
        const insertCharacters = textTools.createEl('button', {
            text: t('insertSpecialCharacters'),
            attr: { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
        });
        insertCharacters.hidden = true;
        setIcon(insertCharacters.createSpan({ attr: { 'aria-hidden': 'true' } }), 'chevron-down');
        const text = textField.createEl('textarea', { attr: { id: textId, rows: '4', spellcheck: 'false' } });
        text.value = this.command?.text ?? '';
        const characterStatus = textField.createDiv({ cls: 'ta-custom-command-character-status', attr: { role: 'status' } });
        const updateCharacterStatus = () => {
            const withoutIndent = text.value.split(paragraphIndent).join('');
            const labels = characterPresets
                .filter(({ value }) => (value === fullWidthSpace ? withoutIndent : text.value).includes(value))
                .map(({ label }) => t(label));
            characterStatus.textContent = labels.length ? t('customCommandCharactersPresent', { characters: labels.join(' · ') }) : '';
            characterStatus.hidden = !labels.length;
        };
        text.addEventListener('input', updateCharacterStatus);
        const insertCharacter = (value: string) => {
            const isIndent = value === paragraphIndent;
            if (!isIndent || text.value !== paragraphIndent) {
                text.setRangeText(value, text.selectionStart, text.selectionEnd, 'end');
            }
            if (isIndent && !name.value.trim()) name.value = t('paragraphIndentName');
            updateCharacterStatus();
            text.focus();
        };
        const shortcutButtons = characterPresets.map(preset => {
            const label = t(preset.label);
            const button = shortcuts.createEl('button', {
                text: 'shortcutLabel' in preset ? preset.shortcutLabel() : label,
                attr: { type: 'button', title: label },
            });
            button.onclick = () => insertCharacter(preset.value);
            return button;
        });
        insertCharacters.onclick = (event) => {
            if (this.characterMenu) {
                this.characterMenu.hide();
                return;
            }
            const menu = new Menu();
            this.characterMenu = menu;
            menu.setNoIcon?.();
            menu.setParentElement?.(insertCharacters);
            for (const { label, value } of characterPresets) {
                menu.addItem(item => item.setTitle(t(label)).onClick(() => insertCharacter(value)));
            }
            menu.onHide(() => {
                if (this.characterMenu !== menu) return;
                this.characterMenu = undefined;
                insertCharacters.setAttribute('aria-expanded', 'false');
            });
            const { left, bottom } = insertCharacters.getBoundingClientRect();
            insertCharacters.setAttribute('aria-expanded', 'true');
            if (typeof menu.showAtPosition === 'function') {
                menu.showAtPosition({ x: left, y: bottom }, insertCharacters.ownerDocument);
            } else {
                menu.showAtMouseEvent(event);
            }
        };
        const document = textTools.ownerDocument;
        const hostWindow = document.defaultView;
        if (hostWindow) {
            const updateCharacterLayout = () => {
                if (!textTools.clientWidth) return;
                shortcuts.hidden = false;
                const gap = parseFloat(hostWindow.getComputedStyle(textTools).columnGap) || 0;
                const requiredWidth = Math.ceil(textLabel.getBoundingClientRect().width + shortcuts.getBoundingClientRect().width + gap);
                this.modalEl.style.setProperty('--ta-custom-command-toolbar-width', `${requiredWidth}px`);
                const compact = textTools.clientWidth < Math.max(360, requiredWidth);
                shortcuts.hidden = compact;
                insertCharacters.hidden = !compact;
                if (!compact) this.characterMenu?.hide();
            };
            updateCharacterLayout();
            if (hostWindow.ResizeObserver) {
                this.characterToolsObserver = new hostWindow.ResizeObserver(updateCharacterLayout);
                this.characterToolsObserver.observe(textTools);
            }
            void document.fonts?.ready.then(() => {
                if (textTools.isConnected) updateCharacterLayout();
            });
        }
        updateCharacterStatus();
        const feedback = form.createEl('p', { attr: { role: 'status' } });
        feedback.hidden = true;
        const show = (message: keyof Messages) => {
            feedback.textContent = t(message);
            feedback.hidden = false;
        };
        const actions = form.createDiv({ cls: 'ta-custom-command-actions' });
        const cancel = actions.createEl('button', { text: t('cancel'), attr: { type: 'button' } });
        const submit = actions.createEl('button', { text: t('save'), cls: 'mod-cta', attr: { type: 'button' } });
        const controls = [name, text, ...shortcutButtons, insertCharacters, cancel, submit];
        submit.onclick = async () => {
            const label = name.value.trim();
            if (!label) { show('customCommandNameRequired'); name.focus(); return; }
            // An invisible or whitespace-only snippet is valid.
            if (!text.value.length) { show('customCommandTextRequired'); text.focus(); return; }
            for (const control of controls) control.disabled = true;
            try {
                const error = await this.save({ name: label, text: text.value });
                if (error) { show(error); return; }
                this.close();
                this.done();
            } catch {
                show('customCommandSaveFailed');
            } finally {
                for (const control of controls) control.disabled = false;
            }
        };
        cancel.onclick = () => this.close();
        name.focus();
    }

    onClose() {
        this.characterToolsObserver?.disconnect();
        this.characterToolsObserver = undefined;
        const menu = this.characterMenu;
        this.characterMenu = undefined;
        menu?.hide();
        this.contentEl.empty();
    }
}

export class DeleteCustomCommandModal extends Modal {
    constructor(
        app: App,
        private name: string,
        private remove: () => Promise<keyof Messages | undefined>,
        private done: () => void,
    ) { super(app); }

    onOpen() {
        const content = this.contentEl.createDiv({ cls: 'ta-custom-command-form' });
        content.createEl('h2', { text: t('deleteCustomCommand') });
        content.createEl('p', { cls: 'ta-custom-command-delete-prompt', text: t('confirmCustomCommandDelete', { command: this.name }) });
        const errorMessage = content.createEl('p', { attr: { role: 'status' } });
        errorMessage.hidden = true;
        const actions = content.createDiv({ cls: 'ta-custom-command-actions' });
        const cancel = actions.createEl('button', { text: t('cancel'), attr: { type: 'button' } });
        const confirm = actions.createEl('button', { text: t('deleteCustomCommand'), cls: 'mod-warning', attr: { type: 'button' } });
        cancel.onclick = () => this.close();
        confirm.onclick = async () => {
            confirm.disabled = cancel.disabled = true;
            let error: keyof Messages | undefined;
            try {
                error = await this.remove();
            } catch {
                error = 'customCommandSaveFailed';
            }
            if (error) {
                errorMessage.textContent = t(error);
                errorMessage.hidden = false;
                confirm.disabled = cancel.disabled = false;
                return;
            }
            this.close();
            this.done();
        };
        cancel.focus();
    }

    onClose() { this.contentEl.empty(); }
}
