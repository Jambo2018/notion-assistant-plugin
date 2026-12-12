import { App, Modal, Setting, Notice } from 'obsidian';
import { t } from '../i18n';
import { bookmarkPageUrl } from '../util/link-bookmark';

export function validLink(url: string, bookmark = false) {
    if (!url || /[\s<>()[\]\\]/.test(url) || Array.from(url).some(char => char.charCodeAt(0) < 32)) return false;
    if (/^(?:javascript|data|vbscript):/i.test(url)) return false;
    return bookmark ? !!bookmarkPageUrl(url) : !/^[a-z][\w+.-]*:/i.test(url) || /^(https?|mailto|obsidian):/i.test(url);
}
export class InsertLinkModal extends Modal {
    private submitted = false;
    constructor(app: App, private submit: (url: string) => void, private options: { initial?: string; bookmark?: boolean; onCancel?: () => void } = {}) { super(app); }
    onOpen() {
        let value = this.options.initial ?? '';
        this.modalEl.classList.add('ta-link-dialog');
        this.contentEl.classList.add('ta-link-content');
        this.contentEl.createEl('h2', { text: t(this.options.bookmark ? 'addBookmark' : this.options.initial ? 'editLink' : 'addLink') });
        const apply = () => {
            if (this.submitted) return;
            const url = value.trim();
            if (!validLink(url, this.options.bookmark)) { new Notice(t('invalidUrl')); return; }
            this.submitted = true; this.close(); this.submit(url);
        };
        new Setting(this.contentEl).setName(t('linkUrl')).addText(input => {
            input.setValue(value).onChange(v => value = v);
            input.inputEl.addEventListener('keydown', e => {
                if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); apply(); }
            });
        });
        new Setting(this.contentEl).addButton(b => b.setButtonText(t('save')).setCta().onClick(apply));
    }
    onClose() {
        this.modalEl.classList.remove('ta-link-dialog');
        this.contentEl.empty();
        if (!this.submitted) this.options.onCancel?.();
    }
}
