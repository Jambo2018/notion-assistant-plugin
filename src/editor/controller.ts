import { App, editorInfoField, editorLivePreviewField, editorViewField, MarkdownFileInfo, Notice, Platform } from 'obsidian';
import { Decoration, EditorView, ViewUpdate, ViewPlugin } from '@codemirror/view';
import type { DecorationSet } from '@codemirror/view';
import { Prec } from '@codemirror/state';
import type { Annotation, Text } from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';
import { CommandMenu, placePanel } from '../components/command-menu';
import type { MenuEntry } from '../components/command-menu';
import { BlockControls } from '../components/block-controls';
import { SelectionBtns, SelectionModel } from '../components/selection-menu';
import { InsertLinkModal } from '../components/link-input-modal';
import type { ExamplePluginSettings, CMD_TYPE } from '../components/plugin-setting';
import { isCustomCommandId } from '../custom-command';
import { CMD_CONFIG } from '../constants';
import { activeLocale, commandLabel, t } from '../i18n';
import { blockAt, blockCommands, blockConversionOptions, blockInsertTarget, BlockType, convertBlock, Edit, editSelectionLink, Format, formatState, lineRange, selectionLink, SlashAction, slashHasContent, slashTextEdit, slashTrigger, toggleFormat, toggleUnderline, Trigger } from './markdown';
import type { BlockInsertTarget } from './markdown';
import { bookmarkTemplate, insertBlockEdit, insertEdit } from './commands';
import { searchCommands } from './search';
import { linkParse } from '../util/util';
import { BlockDrag } from './block-drag';
import { formulaInserted, formulaHistory } from './formula-history';

interface HoveredBlock {
    line: HTMLElement;
    path: string;
    doc: Text;
    target: BlockInsertTarget;
}

const emptyLineMark = Decoration.line({ class: 'ta-empty-line' });
function markEmptyLines(view: EditorView): DecorationSet {
    const positions = new Set<number>();
    for (const range of view.state.selection.ranges) {
        const line = view.state.doc.lineAt(range.head);
        if (line.length === 0) positions.add(line.from);
    }
    return Decoration.set([...positions].map(from => emptyLineMark.range(from)), true);
}

export class EditorController {
    readonly commands: CommandMenu;
    readonly selection: SelectionBtns;
    trigger?: Trigger;
    private destroyed = false;
    private triggerPath?: string;
    private selectionDismissed = false;
    private frame = 0;
    private modal?: InsertLinkModal;
    private blockHandle?: BlockControls;
    private blockDrag?: BlockDrag;
    private hoveredBlock?: HoveredBlock;
    private blockMenu?: HoveredBlock;
    private pointerDown: (event: PointerEvent) => void;
    constructor(readonly view: EditorView, private app: App, private settings: () => ExamplePluginSettings) {
        const parent = view.dom.ownerDocument.body;
        this.commands = new CommandMenu({ parent,
            onMenu: (id, action, blockInsert) => blockInsert ? this.runBlockInsert(id) : this.run(id, true, action),
            dismissBlock: restoreFocus => {
                this.close();
                if (restoreFocus) this.view.focus();
            },
            layout: () => this.measure(),
            entries: query => this.menuEntries(query) });
        this.selection = new SelectionBtns(parent, (action, block) => this.selectionAction(action, block), () => { this.selectionDismissed = true; this.selection.hide(); this.view.focus(); }, () => this.measure(), () => this.blur());
        this.updateBlockControls();
        this.pointerDown = e => {
            const target = e.target as Node;
            if (!view.dom.contains(target) && !this.blockHandle?.element.contains(target) && !this.commands.menu.contains(target) && !this.selection.contains(target)) this.close();
            else if (this.blockMenu && view.dom.contains(target)) this.close();
        };
        view.dom.ownerDocument.addEventListener('pointerdown', this.pointerDown);
        this.refreshEmptyLineHint();
    }
    info(): MarkdownFileInfo | undefined {
        const field = editorInfoField ?? editorViewField;
        return field ? this.view.state.field(field, false) : undefined;
    }
    private live() { return !!editorLivePreviewField && this.view.state.field(editorLivePreviewField, false) === true; }
    private updateBlockGutter() {
        this.view.dom.classList.toggle('ta-editor-block-gutter',
            !!this.blockHandle && this.live() && !!this.info()?.file && !this.view.state.readOnly);
    }
    private updateBlockControls() {
        if (Platform.isMobile || !this.settings().enableBlockControls) {
            this.removeBlockControls();
            return;
        }
        if (this.blockHandle) return;
        const handle = new BlockControls(this.view, () => {
            if (this.blockHandle === handle) this.openBlockInsert();
        });
        this.blockHandle = handle;
        this.blockDrag = new BlockDrag(this.view, handle, () => {
            const block = this.hoveredBlock;
            const node = block?.target.retained;
            if (!block || !node || this.blockMenu || this.trigger || this.modal || !this.currentBlock(block)
                || !this.view.contentDOM.contains(block.line) || handle.grip.hidden) return;
            return { node, text: block.doc.toString(), valid: () => this.currentBlock(block) };
        }, () => this.bounds(), edit => { this.close(); this.apply(edit); });
        this.view.dom.addEventListener('pointermove', this.blockPointerMove);
        this.view.dom.addEventListener('pointerup', this.blockPointerMove);
        this.view.dom.addEventListener('pointerleave', this.blockPointerLeave);
        handle.element.addEventListener('pointerleave', this.blockPointerLeave);
        this.updateBlockGutter();
    }
    private removeBlockControls() {
        if (!this.blockHandle) return;
        if (this.blockMenu) {
            this.blockMenu = undefined;
            this.commands.hide();
        }
        this.blockDrag?.destroy();
        this.blockDrag = undefined;
        this.hideBlockHandle();
        this.view.dom.removeEventListener('pointermove', this.blockPointerMove);
        this.view.dom.removeEventListener('pointerup', this.blockPointerMove);
        this.view.dom.removeEventListener('pointerleave', this.blockPointerLeave);
        this.blockHandle.element.removeEventListener('pointerleave', this.blockPointerLeave);
        this.blockHandle.element.remove();
        this.blockHandle = undefined;
        this.view.dom.classList.remove('ta-editor-block-gutter');
    }
    private placeBlockHandle(line: HTMLElement, target: BlockInsertTarget, bounds = this.bounds()) {
        return this.blockHandle?.place(line, bounds, !!target.retained);
    }
    private text() { return this.view.state.doc.toString(); }
    private bounds() {
        const r = this.view.scrollDOM.getBoundingClientRect(), w = this.view.dom.ownerDocument.defaultView!;
        return new w.DOMRect(Math.max(0, r.left), Math.max(0, r.top), Math.max(0, Math.min(w.innerWidth, r.right) - Math.max(0, r.left)), Math.max(0, Math.min(w.innerHeight, r.bottom) - Math.max(0, r.top)));
    }
    private currentBlock(block: HoveredBlock) {
        return this.live() && !this.view.state.readOnly && this.view.state.selection.ranges.length === 1
            && this.view.state.doc === block.doc && this.info()?.file?.path === block.path;
    }
    private blockPointerMove = (event: PointerEvent) => {
        if (!this.blockHandle || this.blockMenu || this.blockDrag?.active) return;
        const path = this.info()?.file?.path, state = this.view.state;
        if (event.pointerType === 'touch' || event.buttons || !path || !this.live() || state.readOnly
            || state.selection.ranges.length !== 1 || !state.selection.main.empty || this.trigger || this.modal) {
            this.hideBlockHandle();
            return;
        }
        const win = this.view.dom.ownerDocument.defaultView!;
        const line = event.target instanceof win.Element ? event.target.closest<HTMLElement>('.cm-line') : null;
        if (!line || !this.view.contentDOM.contains(line)) {
            if (!this.hoveredBlock || !this.blockHandle.inGap(this.hoveredBlock.line, event.clientX, event.clientY)) this.hideBlockHandle();
            return;
        }
        if (this.hoveredBlock?.line === line && this.currentBlock(this.hoveredBlock)) return;
        const target = blockInsertTarget(this.text(), this.view.posAtDOM(line));
        if (!target || !this.placeBlockHandle(line, target)) { this.hideBlockHandle(); return; }
        this.hoveredBlock = { line, target, path, doc: state.doc };
    };
    private blockPointerLeave = (event: PointerEvent) => {
        if (!this.blockHandle || this.blockMenu || this.blockDrag?.active) return;
        const target = event.relatedTarget;
        if (target instanceof this.view.dom.ownerDocument.defaultView!.Node && this.blockHandle.element.contains(target)) return;
        this.hideBlockHandle();
    };
    private hideBlockHandle() {
        this.hoveredBlock = undefined;
        this.blockHandle?.hide();
    }
    private openBlockInsert() {
        if (this.blockMenu) { this.close(); this.view.focus(); return; }
        const block = this.hoveredBlock;
        if (!this.blockHandle || !block || !this.currentBlock(block) || !this.view.contentDOM.contains(block.line)) { this.close(); return; }
        this.blockMenu = block;
        this.trigger = undefined;
        this.selection.hide();
        this.blockHandle.setExpanded(true);
        this.commands.showBlocks();
    }
    private menuEntries(query: string) {
        if (this.blockMenu) {
            const target = this.blockMenu.target;
            const { commandOrder, cmdsSorting } = this.settings();
            const text = this.text(), locale = activeLocale();
            const results = searchCommands(commandOrder, cmdsSorting, query).flatMap((id): MenuEntry[] => {
                if (isCustomCommandId(id)
                    || !insertBlockEdit(text, target, id, id === 'bookmark' ? bookmarkTemplate() : undefined)) return [];
                return [{ id, name: commandLabel(id, locale), iconName: CMD_CONFIG[id].icon, action: 'insert' }];
            });
            return { results, insertBelow: !!target.before };
        }
        const trigger = this.trigger;
        if (!trigger) return { results: [], insertBelow: false };
        const { commandOrder, cmdsSorting, customCommands } = this.settings();
        const ids = searchCommands(commandOrder, cmdsSorting, query, customCommands);
        const text = this.text(), hasContent = slashHasContent(text, trigger);
        const showConversions = hasContent && trigger.query.length > 0;
        const locale = activeLocale();
        const custom = new Map(customCommands.map(command => [command.id, command]));
        const describe = (id: CMD_TYPE, action: SlashAction): MenuEntry => {
            const edit = insertEdit(text, trigger.from, trigger.to, id, trigger, id === 'bookmark' ? bookmarkTemplate() : undefined, action);
            return { id, name: commandLabel(id, locale), iconName: CMD_CONFIG[id].icon, action,
                reason: edit ? undefined : t(action === 'convert' ? 'unsupportedConversion' : 'insertUnsupported') };
        };
        const results = ids.flatMap((id): MenuEntry[] => {
            if (isCustomCommandId(id)) {
                const command = custom.get(id);
                if (!command) return [];
                const reason = slashTextEdit(text, trigger, command.text) ? undefined : t('insertUnsupported');
                return [{ id, name: command.name, iconName: 'file-text', action: 'insert', atCursor: true, reason }];
            }
            return showConversions && blockCommands[id] ? [describe(id, 'insert'), describe(id, 'convert')] : [describe(id, 'insert')];
        });
        return { results, insertBelow: hasContent };
    }
    update(update: ViewUpdate) {
        // An editor transaction can explicitly set an unchanged selection.
        const selectionChanged = !update.startState.selection.eq(update.state.selection);
        this.updateBlockGutter();
        if (selectionChanged) this.selectionDismissed = false;
        if (!this.live() || !this.info()?.file || update.state.readOnly || update.state.selection.ranges.length !== 1) { this.close(); return; }
        if (this.blockDrag?.active) {
            if (!selectionChanged && this.hoveredBlock && this.currentBlock(this.hoveredBlock)) return;
            this.close();
        }
        if (this.blockMenu) {
            if (!selectionChanged && this.currentBlock(this.blockMenu)) { this.measure(); return; }
            this.close();
        } else if (this.hoveredBlock && (!update.state.selection.main.empty || !this.currentBlock(this.hoveredBlock))) this.hideBlockHandle();
        const range = update.state.selection.main;
        if (this.trigger && this.triggerPath !== this.info()?.file?.path) this.close();
        if (this.trigger) {
            this.trigger.from = update.changes.mapPos(this.trigger.from, -1);
            const start = this.trigger.from, text = this.text();
            if (!range.empty || text[start] !== '/' || range.head <= start || lineRange(text, start).to !== range.head || /[\s/]/.test(text.slice(start + 1, range.head))) this.trigger = undefined;
            else this.trigger = { from: start, to: range.head, query: text.slice(start + 1, range.head) };
        } else if (update.docChanged && range.empty && update.transactions.some(t => t.isUserEvent('input') && !t.isUserEvent('input.paste'))) {
            let slashInserted = false;
            update.changes.iterChanges((_a, _b, _c, _d, inserted) => { if (inserted.toString() === '/') slashInserted = true; });
            if (slashInserted) {
                this.trigger = slashTrigger(this.text(), range.head, this.settings().nonEmptyLineDisabled) ?? undefined;
                this.triggerPath = this.info()?.file?.path;
            }
        }
        if (this.trigger && this.view.hasFocus) {
            this.selection.hide();
            // Show the list before search resets its scroll position.
            this.commands.display();
            this.commands.search(this.trigger.query);
        } else {
            this.commands.hide();
            const toolbarFocused = this.selection.contains(this.view.dom.ownerDocument.activeElement);
            if (range.empty || this.settings().disableSelectionMenu || this.selectionDismissed || this.modal || !(this.view.hasFocus || toolbarFocused)) this.selection.hide();
            else if (update.docChanged || selectionChanged || !this.selection.isVisible()) this.selection.display(this.selectionModel());
        }
        this.measure();
    }
    refresh() {
        this.updateBlockControls();
        this.refreshEmptyLineHint();
        if (this.blockMenu) this.commands.refreshBlocks();
        else if (this.trigger) this.commands.search(this.trigger.query);
        if (this.settings().disableSelectionMenu) this.selection.hide();
    }
    private refreshEmptyLineHint() {
        const { scrollDOM } = this.view;
        scrollDOM.classList.toggle('ta-show-empty-hint', this.settings().showPlaceholder);
        scrollDOM.style.setProperty('--ta-empty-line-hint', JSON.stringify(t('emptyLineHint')));
    }
    reposition() {
        if (this.blockDrag?.active) { this.blockDrag.reposition(); return; }
        if (this.blockMenu) this.close();
        else if (this.hoveredBlock) this.hideBlockHandle();
        this.measure();
    }
    private measure() {
        const w = this.view.dom.ownerDocument.defaultView!;
        w.cancelAnimationFrame(this.frame);
        this.frame = w.requestAnimationFrame(() => {
            if (this.destroyed) return;
            if (this.blockDrag?.active) return;
            if (this.blockMenu) {
                const { line, target } = this.blockMenu, bounds = this.bounds();
                if (!this.blockHandle || !this.view.contentDOM.contains(line) || !this.placeBlockHandle(line, target, bounds)) { this.close(); return; }
                const { right, top, bottom } = this.blockHandle.element.getBoundingClientRect();
                placePanel(this.commands.menu, { left: right + 4, top, bottom }, bounds, false, 300);
                return;
            }
            if (!this.commands.isVisible() && !this.selection.isVisible()) {
                if (this.hoveredBlock) {
                    const { line, target } = this.hoveredBlock;
                    if (!this.view.contentDOM.contains(line) || !this.placeBlockHandle(line, target)) this.hideBlockHandle();
                }
                return;
            }
            const range = this.view.state.selection.main;
            const rect = this.view.coordsAtPos(this.trigger ? this.trigger.from : range.head);
            if (!rect) { this.close(); return; }
            const bounds = this.bounds();
            if (rect.bottom < bounds.top || rect.top > bounds.bottom) { this.close(); return; }
            if (this.commands.isVisible()) placePanel(this.commands.menu, rect, bounds, false, 300);
            if (this.selection.isVisible()) this.selection.place(rect, bounds);
        });
    }
    key(event: KeyboardEvent) {
        if (event.isComposing || event.keyCode === 229 || this.view.composing) return false;
        if (this.blockDrag?.active && event.key === 'Escape') { this.close(); return true; }
        if (event.key === 'Escape' && (this.commands.isVisible() || this.selection.isVisible())) {
            if (this.selection.dismissSubmenu()) return true;
            this.selectionDismissed = true; this.close(); return true;
        }
        if (this.trigger && this.commands.isVisible()) {
            if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Tab'].includes(event.key)) { this.close(); return false; }
            return this.commands.key(event.key);
        }
        return false;
    }
    blur() {
        const doc = this.view.dom.ownerDocument;
        queueMicrotask(() => { if (!this.destroyed && !this.view.hasFocus && !this.blockHandle?.element.contains(doc.activeElement)
            && !this.selection.contains(doc.activeElement) && !this.commands.menu.contains(doc.activeElement)) this.close(); });
    }
    close() {
        this.blockDrag?.cancel();
        this.trigger = undefined;
        this.blockMenu = undefined;
        this.hideBlockHandle();
        this.commands.hide();
        this.selection.hide();
    }
    apply(edit: Edit, options: { focus?: boolean; command?: string } = {}) {
        if (this.destroyed || edit.from < 0 || edit.to > this.view.state.doc.length || this.view.state.readOnly) return;
        const range = this.view.state.selection.main;
        if (this.view.state.sliceDoc(edit.from, edit.to) !== edit.insert || range.anchor !== edit.anchor || range.head !== edit.head) {
            const annotations: Annotation<unknown>[] = [isolateHistory.of('full')];
            if (options.command === 'insert-math') annotations.push(formulaInserted.of(true));
            this.view.dispatch({ changes: { from: edit.from, to: edit.to, insert: edit.insert }, selection: { anchor: edit.anchor, head: edit.head }, annotations });
        }
        if (options.focus !== false) this.view.focus();
    }
    run(id: string, slash = false, action: SlashAction = 'insert') {
        if (this.destroyed || this.view.state.readOnly || this.view.state.selection.ranges.length !== 1) return;
        const range = this.view.state.selection.main, text = this.text(), trigger = slash ? this.trigger : undefined;
        if (slash && !trigger) return;
        if (isCustomCommandId(id)) {
            if (!trigger || action !== 'insert' || !range.empty || range.head !== trigger.to || this.triggerPath !== this.info()?.file?.path) return;
            const command = this.settings().customCommands.find(command => command.id === id);
            const edit = command && slashTextEdit(text, trigger, command.text);
            if (!edit) { new Notice(t('actionUnsupported')); return; }
            // CodeMirror counts a line break as one position even when the snippet uses CRLF.
            const cursor = edit.from + this.view.state.toText(edit.insert).length;
            this.close(); this.apply({ ...edit, anchor: cursor, head: cursor });
            return;
        }
        if (!trigger && blockAt(text, range.from).reason) { new Notice(t('insertUnsupported')); return; }
        const isBookmark = id === 'bookmark' || id === 'insert-bookmark';
        const edit = insertEdit(text, range.from, range.to, id, trigger, isBookmark ? bookmarkTemplate() : undefined, action);
        if (!edit) { new Notice(t('actionUnsupported')); return; }
        if (isBookmark) { this.bookmark(template => insertEdit(text, range.from, range.to, 'bookmark', trigger, template)); return; }
        this.close(); this.apply(edit, { command: id });
    }
    private runBlockInsert(id: string) {
        const block = this.blockMenu;
        if (!block || !this.currentBlock(block) || !this.view.contentDOM.contains(block.line)) { this.close(); return; }
        const text = this.text();
        const build = (template?: string) => insertBlockEdit(text, block.target, id, template);
        if (id === 'bookmark') { this.bookmark(build); return; }
        const edit = build();
        this.close();
        if (edit) this.apply(edit, { command: id });
    }
    private selectionModel(): SelectionModel {
        const { from, to } = this.view.state.selection.main, text = this.text();
        const conversion = blockConversionOptions(text, from, to);
        const formats = {} as SelectionModel['formats'];
        for (const f of ['bold', 'italic', 'strike', 'code', 'highlight', 'underline', 'math'] as Format[]) formats[f] = { state: formatState(text, from, to, f), enabled: !!toggleFormat(text, from, to, f) };
        const link = selectionLink(text, from, to);
        return { blockType: conversion.type,
            reason: conversion.reason && t(conversion.reason), targets: conversion.targets, formats,
            link: { state: link?.url !== undefined ? 'on' : 'off', enabled: !!link } };
    }
    private snapshot() {
        const state = this.view.state, path = this.info()?.file?.path, range = state.selection.main;
        return () => !this.destroyed && !this.view.state.readOnly && this.info()?.file?.path === path && this.view.state.doc.eq(state.doc) && this.view.state.selection.eq(state.selection) && this.view.state.selection.ranges.length === 1 && range.from <= this.view.state.doc.length;
    }
    private selectionAction(action: Format | 'link' | BlockType, block: boolean) {
        const { from, to } = this.view.state.selection.main, text = this.text();
        if (this.view.state.readOnly || this.view.state.selection.ranges.length !== 1) return;
        if (action === 'link' && !block) { this.link(); return; }
        const edit = block ? convertBlock(text, from, to, action as BlockType) : toggleFormat(text, from, to, action as Format);
        if (edit) this.apply(edit);
        else new Notice(t('selectionUnsupported'));
    }
    underline() {
        if (this.view.state.selection.ranges.length !== 1) return;
        const { from, to } = this.view.state.selection.main;
        const edit = toggleUnderline(this.text(), from, to);
        if (edit) this.apply(edit);
    }
    convert(target: BlockType) { this.selectionAction(target, true); }
    private link() {
        const { from, to } = this.view.state.selection.main, text = this.text();
        const target = selectionLink(text, from, to);
        if (!target) return;
        const valid = this.snapshot();
        this.close();
        const finish = () => { this.modal = undefined; if (!this.destroyed) this.view.focus(); };
        this.modal = new InsertLinkModal(this.app, url => {
            finish();
            if (!valid()) { new Notice(t('linkTargetChanged')); return; }
            const edit = editSelectionLink(text, target, url);
            if (edit) this.apply(edit);
            else new Notice(t('selectionUnsupported'));
        }, { initial: target.url, onCancel: finish });
        this.modal.open();
    }
    private bookmark(build: (template: string) => Edit | null) {
        const valid = this.snapshot();
        this.close();
        const finish = () => { this.modal = undefined; if (!this.destroyed) this.view.focus(); };
        this.modal = new InsertLinkModal(this.app, url => {
            finish();
            void linkParse(url).then(result => {
                if (!valid()) { new Notice(t('bookmarkTargetChanged')); return; }
                const fields = Object.entries(result).map(([key, value]) => `${key}:${String(value).replace(/[\r\n`]/g, ' ')}`).join('\n');
                const edit = build(bookmarkTemplate(fields));
                // The user may have moved to another pane while metadata was loading.
                if (edit) this.apply(edit, { focus: false });
            }).catch(error => {
                console.error('Typing Assistant could not insert the bookmark.', error);
                if (!this.destroyed) new Notice(t('actionUnsupported'));
            });
        }, { bookmark: true, onCancel: finish });
        this.modal.open();
    }
    destroy() {
        if (this.destroyed) return;
        this.destroyed = true;
        this.view.dom.ownerDocument.defaultView!.cancelAnimationFrame(this.frame);
        this.view.dom.ownerDocument.removeEventListener('pointerdown', this.pointerDown);
        this.view.scrollDOM.classList.remove('ta-show-empty-hint');
        this.view.scrollDOM.style.removeProperty('--ta-empty-line-hint');
        this.removeBlockControls();
        this.modal?.close(); this.commands.remove(); this.selection.remove();
    }
}

/** Run before the host's editor keymaps so Enter applies the open menu. */
export function createEditorExtension(app: App, settings: () => ExamplePluginSettings, editors: Set<EditorController>) {
    const plugin = Prec.highest(ViewPlugin.fromClass(class {
        controller: EditorController;
        emptyLines: DecorationSet;
        constructor(view: EditorView) {
            this.emptyLines = markEmptyLines(view);
            this.controller = new EditorController(view, app, settings);
            editors.add(this.controller);
        }
        update(update: ViewUpdate) {
            if (update.docChanged || update.selectionSet) this.emptyLines = markEmptyLines(update.view);
            this.controller.update(update);
        }
        destroy() { editors.delete(this.controller); this.controller.destroy(); }
    }, { decorations: plugin => plugin.emptyLines, eventHandlers: {
        keydown(event) { return this.controller.key(event); },
        blur() { this.controller.blur(); },
        scroll() { this.controller.reposition(); },
    } }));
    return [plugin, formulaHistory()];
}
