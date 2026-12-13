const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');
const { StateField, StateEffect, EditorState, Transaction, Compartment, EditorSelection, Prec } = require('@codemirror/state');
const { history, undo, redo, defaultKeymap } = require('@codemirror/commands');
const dom = new JSDOM('<html><body></body></html>', { pretendToBeVisual: true });
for (const name of ['window', 'document', 'navigator', 'MutationObserver', 'HTMLElement', 'Node', 'Window']) global[name] = dom.window[name];
global.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
global.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
dom.window.Range.prototype.getClientRects = () => [];
dom.window.Range.prototype.getBoundingClientRect = () => new dom.window.DOMRect();
const { EditorView, ViewPlugin, keymap } = require('@codemirror/view');
const Sortable = require('sortablejs');
function element(tag, options = {}) {
    const el = document.createElement(tag);
    if (options.cls) el.className = options.cls;
    if (options.text) el.textContent = options.text;
    if (options.href) el.setAttribute('href', options.href);
    for (const [name, value] of Object.entries(options.attr ?? {})) el.setAttribute(name, value);
    return el;
}
HTMLElement.prototype.createEl = function(tag, options) { return this.appendChild(element(tag, options)); };
HTMLElement.prototype.createDiv = function(options) { return this.createEl('div', options); };
HTMLElement.prototype.createSpan = function(options) { return this.createEl('span', options); };
HTMLElement.prototype.empty = function() { this.replaceChildren(); };
const infoEffect = StateEffect.define();
const editorInfoField = StateField.define({ create: () => ({ file: { path: 'original.md' }, editor: {} }), update: (value, tr) => tr.effects.find(e => e.is(infoEffect))?.value ?? value });
const editorLivePreviewField = StateField.define({ create: () => true, update: v => v });
const notices = [], modals = [], menus = [], requests = [];
class Modal {
    constructor() {
        this.modalEl = document.createElement('div');
        this.contentEl = this.modalEl.createDiv();
    }
    open() { modals.push(this); this.onOpen(); }
    close() { this.onClose(); }
}
class Menu {
    constructor() { this.items = []; }
    setNoIcon() {}
    addItem(configure) {
        const hide = () => this.hide();
        const item = {
            setTitle(title) { this.title = title; return this; },
            onClick(run) { this.run = () => { run(); hide(); }; return this; },
        };
        this.items.push(item);
        configure(item);
    }
    onHide(handle) { this.handleHide = handle; }
    showAtPosition() { this.visible = true; menus.push(this); }
    hide() {
        if (!this.visible) return;
        this.visible = false;
        this.handleHide();
    }
}
class ToggleComponent {
    constructor(el) { this.toggleEl = el.createEl('input', { attr: { type: 'checkbox' } }); }
    setValue(value) { this.toggleEl.checked = value; return this; }
    setDisabled(disabled) { this.toggleEl.disabled = disabled; return this; }
    setTooltip() { return this; }
    onChange(cb) { this.toggleEl.addEventListener('change', () => cb(this.toggleEl.checked)); return this; }
}
class Setting {
    constructor(el) {
        this.settingEl = el.createDiv({ cls: 'setting-item' });
        this.nameEl = this.settingEl.createDiv({ cls: 'setting-item-name' });
        this.controlEl = this.settingEl.createDiv({ cls: 'setting-item-control' });
    }
    setName(value) { this.nameEl.textContent = value; return this; }
    setDesc() { return this; }
    setHeading() { this.settingEl.classList.add('setting-item-heading'); return this; }
    addToggle(fn) { fn(new ToggleComponent(this.controlEl)); return this; }
    addText(fn) {
        const inputEl = this.controlEl.createEl('input');
        const text = { inputEl, setValue(v) { inputEl.value = v; return text; }, onChange(cb) { inputEl.addEventListener('input', () => cb(inputEl.value)); return text; } };
        fn(text); return this;
    }
    addButton(fn) {
        const el = this.controlEl.createEl('button');
        const b = { setButtonText(v) { el.textContent = v; return b; }, setCta() { return b; }, onClick(cb) { el.onclick = cb; return b; } };
        fn(b); return this;
    }
}
class PluginSettingTab {
    constructor(app) { this.app = app; this.containerEl = element('div'); }
}
class SettingPage {
    constructor() {
        this.titlebarEl = element('div');
        this.containerEl = element('div');
    }
}
const obsidian = { Plugin: class {}, Platform: { isMobile: false }, getLanguage: () => 'zh', editorInfoField, editorViewField: editorInfoField, editorLivePreviewField, Menu, Modal, Setting, ToggleComponent, PluginSettingTab, Notice: class { constructor(text) { notices.push(text); } }, setIcon() {}, request: () => new Promise(resolve => requests.push(resolve)) };
const cache = new Map();
function load(file) {
    const full = path.resolve(__dirname, '..', file.endsWith('.ts') ? file : file + '.ts');
    if (cache.has(full)) return cache.get(full).exports;
    const m = { exports: {} }; cache.set(full, m);
    const js = ts.transpileModule(fs.readFileSync(full, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018, esModuleInterop: true } }).outputText;
    new Function('require', 'module', 'exports', js)(id => id === 'obsidian' ? obsidian : id.startsWith('.') ? load(path.resolve(path.dirname(full), id)) : require(id), m, m.exports);
    return m.exports;
}
const { createEditorExtension } = load('src/editor/controller');
const { normalizeCommandOrder } = load('src/command-order');
const { ExampleSettingTab } = load('src/components/plugin-setting');
const { validLink } = load('src/components/link-input-modal');
const { generateBookMark: renderBookMark } = load('src/util/link-bookmark');
const generateBookMark = (source, doc) => renderBookMark(source, doc.createElement('div'));
const controllers = [];
function editor(doc = '', preferences = {}) {
    const mode = new Compartment(), instances = new Set();
    const settings = { nonEmptyLineDisabled: false, showPlaceholder: true, disableSelectionMenu: false, enableBlockControls: false, customCommands: [], ...normalizeCommandOrder({}), ...preferences };
    const plugin = createEditorExtension({}, () => settings, instances);
    const view = new EditorView({ parent: document.body, state: EditorState.create({ doc, extensions: [EditorState.allowMultipleSelections.of(true), history(), editorInfoField, mode.of(editorLivePreviewField), Prec.high(keymap.of(defaultKeymap)), plugin] }) });
    view.coordsAtPos = () => new dom.window.DOMRect(20, 20, 1, 16);
    view.focus(); controllers.push(view);
    return { view, controller: [...instances][0], settings, mode };
}
function type(view, value) {
    const { from, to } = view.state.selection.main;
    view.dispatch({ changes: { from, to, insert: value }, selection: { anchor: from + value.length }, annotations: Transaction.userEvent.of('input.type') });
}
function press(view, key, options = {}) { const event = new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }); view.contentDOM.dispatchEvent(event); return event; }
function select(view, from, to) { view.dispatch({ selection: { anchor: from, head: to } }); }
function submit(url) {
    const modal = modals.at(-1), input = modal.contentEl.querySelector('input');
    input.value = url; input.dispatchEvent(new dom.window.Event('input'));
    modal.contentEl.querySelector('button').click();
}
function text(view) { return view.state.doc.toString(); }
function hoverLine(view, lineNumber, margin = 40) {
    view.scrollDOM.getBoundingClientRect = () => new dom.window.DOMRect(10, 10, 480, 280);
    const line = view.contentDOM.querySelectorAll('.cm-line')[lineNumber - 1];
    line.style.paddingLeft = '0';
    line.getBoundingClientRect = () => new dom.window.DOMRect(10 + margin, 25 + lineNumber * 24, 400, 24);
    line.dispatchEvent(new dom.window.MouseEvent('pointermove', { bubbles: true, clientX: 10 + margin, clientY: 35 + lineNumber * 24 }));
}
function pressSearch(input, key, options = {}) {
    const event = new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options });
    input.dispatchEvent(event);
    return event;
}
function filterBlocks(input, value, inputType = 'insertText') {
    input.value = value;
    input.dispatchEvent(new dom.window.InputEvent('input', { bubbles: true, inputType }));
}
test.afterEach(() => { while (controllers.length) controllers.pop().destroy(); });

test('rapid preference edits refresh immediately and save in order after a failed write', async () => {
    const Plugin = load('main').default;
    const plugin = new Plugin();
    const writes = [];
    const refreshed = [];
    let failFirst;
    plugin.settings = { showPlaceholder: true };
    plugin.refreshSettings = () => refreshed.push(plugin.settings.showPlaceholder);
    plugin.saveData = snapshot => {
        writes.push(snapshot.showPlaceholder);
        if (writes.length === 1) return new Promise((resolve, reject) => { failFirst = reject; });
        return Promise.resolve();
    };
    const first = plugin.saveSettings();
    plugin.settings.showPlaceholder = false;
    const second = plugin.saveSettings();
    assert.deepEqual(refreshed, [true, false]);
    await Promise.resolve();
    assert.deepEqual(writes, [true]);
    failFirst(new Error('write failed'));
    await assert.rejects(first, /write failed/);
    await second;
    assert.deepEqual(writes, [true, false]);
});

test('preferences apply immediately and the command manager preserves global order across searches and navigation', async (ctx) => {
    const settings = { nonEmptyLineDisabled: false, showPlaceholder: true, disableSelectionMenu: false, enableBlockControls: false, customCommands: [], ...normalizeCommandOrder({}) };
    const order = [...settings.commandOrder];
    let saves = 0;
    const tab = new ExampleSettingTab({}, { settings, async saveSettings() { saves++; } });
    const page = document.body.appendChild(tab.containerEl);
    ctx.after(() => { tab.hide(); page.remove(); });
    assert.deepEqual(tab.getSettingDefinitions(), []);
    tab.display();
    const support = page.querySelector('.ta-settings-support');
    assert.equal(support.querySelector('[role=heading]').textContent, '一起改进');
    assert.equal(support.querySelector('p'), null);
    const [feedback, star] = support.querySelectorAll('a');
    assert.match(feedback.textContent, /建议与反馈/);
    assert.match(star.textContent, /在 GitHub 点 Star/);
    assert.equal(star.getAttribute('href'), 'https://github.com/Jambo2018/notion-assistant-plugin');
    assert.equal(feedback.getAttribute('href'), star.getAttribute('href') + '/issues');
    const switches = page.querySelectorAll('input[type=checkbox]');
    assert.deepEqual([...switches].map(s => s.checked), [false, true, true, false]);
    for (const control of switches) control.click();
    assert.equal(settings.enableBlockControls, true);
    assert.deepEqual([settings.nonEmptyLineDisabled, settings.showPlaceholder, settings.disableSelectionMenu], [true, false, true]);
    assert.equal(page.querySelector('[data-cmd]'), null);

    page.querySelector('.ta-settings-manage').click();
    const list = page.querySelector('[role=list]');
    const sorter = Sortable.get(list);
    const search = page.querySelector('input[type=search]');
    const filter = text => { search.value = text; search.dispatchEvent(new dom.window.Event('input')); };
    const escape = () => search.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const queryRow = (cmd) => list.querySelector('[data-cmd="' + cmd + '"]');
    filter('checkbox');
    assert.equal(sorter.option('disabled'), true);
    const todo = queryRow('insert-todo');
    assert.equal(todo.hidden, false);
    assert.equal(queryRow('insert-heading1').hidden, true);
    const checkbox = todo.querySelector('input');
    const previous = checkbox.checked;
    checkbox.click();
    assert.equal(settings.cmdsSorting.includes('insert-todo'), !previous);
    assert.deepEqual(settings.commandOrder, order);
    filter('nonexistent-command');
    assert.equal(page.querySelector('[role=status]').hidden, false);
    escape();
    assert.equal(search.value, '');
    assert.equal(sorter.option('disabled'), false);
    assert.equal(page.querySelector('[role=status]').hidden, true);

    const first = list.firstElementChild;
    const second = first.nextElementSibling;
    assert.equal(first.querySelector('button').disabled, true);
    const moveUp = second.querySelector('button');
    moveUp.focus();
    moveUp.click();
    assert.equal(list.firstElementChild, second);
    assert.deepEqual(settings.commandOrder.slice(0, 2), [second.dataset.cmd, first.dataset.cmd]);
    assert.equal(document.activeElement, second.querySelectorAll('button')[1]);
    list.insertBefore(first, second);
    await sorter.option('onEnd')();
    assert.deepEqual(settings.commandOrder, order);

    for (const checked of list.querySelectorAll('input:checked')) checked.click();
    assert.equal(settings.cmdsSorting.length, 5);
    assert.equal(list.querySelectorAll('input:checked:disabled').length, 5);
    escape();
    assert.equal(Sortable.get(list), null);
    assert.equal(document.activeElement, page.querySelector('.ta-settings-manage'));
    assert.match(page.querySelector('.ta-settings-count').textContent, /5 \/ /);
    const savedBeforeNavigation = saves;
    page.querySelector('.ta-settings-manage').click();
    assert.deepEqual([...page.querySelectorAll('[data-cmd]')].map(r => r.dataset.cmd), order);
    page.querySelector('.ta-settings-back').click();
    tab.hide();
    assert.equal(saves, savedBeforeNavigation);
});

test('searchable settings keep the same values and command manager on newer Obsidian', t => {
    obsidian.SettingPage = SettingPage;
    t.after(() => { delete obsidian.SettingPage; });
    const settings = {
        nonEmptyLineDisabled: false, showPlaceholder: true, disableSelectionMenu: false, enableBlockControls: false,
        customCommands: [], ...normalizeCommandOrder({}),
    };
    const saves = [];
    const tab = new ExampleSettingTab({}, { settings, async saveSettings() { saves.push({ ...settings }); } });
    document.body.appendChild(tab.containerEl);
    t.after(() => tab.containerEl.remove());
    const [preferences, commands, community] = tab.getSettingDefinitions();
    assert.equal(preferences.items.length, 4);
    assert.equal(preferences.items[3].name, '块插入与拖动');
    assert(preferences.items.every(item => item.name && item.desc));
    assert.equal(tab.containerEl.childElementCount, 0);
    for (const definition of preferences.items) {
        const row = new Setting(tab.containerEl);
        definition.render(row);
        row.controlEl.querySelector('input').click();
    }
    assert.deepEqual([settings.nonEmptyLineDisabled, settings.showPlaceholder, settings.disableSelectionMenu], [true, false, true]);
    assert.equal(saves.length, 4);
    assert.equal(saves[3].enableBlockControls, true);
    const nativePage = commands.page();
    const container = document.body.appendChild(nativePage.containerEl);
    t.after(() => { nativePage.hide(); container.remove(); });
    assert.equal(commands.name, '命令菜单');
    let nativeBack = 0;
    nativePage.titlebarEl.createEl('button', { cls: 'setting-page-back-button' }).onclick = () => { nativeBack++; };
    nativePage.display();
    const list = container.querySelector('.ta-command-settings-list');
    assert.deepEqual([...list.children].map(row => row.dataset.cmd), settings.commandOrder);
    assert(container.querySelector('.ta-add-custom-command'));
    assert.equal(container.querySelector('.ta-settings-back'), null);
    const search = container.querySelector('.ta-settings-search');
    const escape = () => search.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    search.value = 'no matching command';
    escape();
    assert.equal(search.value, '');
    assert.equal(nativeBack, 0);
    escape();
    assert.equal(nativeBack, 1);
    assert.equal(community.items[0].searchable, false);
    nativePage.hide();
    assert.equal(Sortable.get(list), null);
});

test('block controls default off and migrate the drag-only choice without losing other preferences', async () => {
    const Plugin = load('main').default;
    const plugin = new Plugin();
    let persisted;
    plugin.loadData = async () => persisted;
    plugin.saveData = async value => { persisted = JSON.parse(JSON.stringify(value)); };
    for (const [saved, expected] of [
        [null, false], [{ showPlaceholder: false }, false],
        [{ enableBlockDragging: true }, true], [{ enableBlockDragging: false }, false],
        [{ enableBlockDragging: 'true' }, false], [{ enableBlockControls: 'true' }, false],
        [{ enableBlockDragging: true, enableBlockControls: false }, false],
        [{ enableBlockDragging: false, enableBlockControls: true }, true],
    ]) {
        persisted = saved;
        await plugin.loadSettings();
        assert.equal(plugin.settings.enableBlockControls, expected);
        assert(!Object.hasOwn(plugin.settings, 'enableBlockDragging'));
    }
    persisted = { showPlaceholder: false, enableBlockDragging: true };
    await plugin.loadSettings();
    for (const value of [true, false]) {
        plugin.settings.enableBlockControls = value;
        await plugin.saveSettings();
        assert(!Object.hasOwn(persisted, 'enableBlockDragging'));
        await plugin.loadSettings();
        assert.equal(plugin.settings.enableBlockControls, value);
        assert.equal(plugin.settings.showPlaceholder, false);
    }
});

test('mobile keeps the desktop block preference without offering a handle or switch', ctx => {
    obsidian.Platform.isMobile = true;
    ctx.after(() => { obsidian.Platform.isMobile = false; });
    const { view, controller, settings } = editor('第一段\n\n第二段', { enableBlockControls: true });
    const tab = new ExampleSettingTab({}, { settings });
    tab.display();
    assert.equal(tab.containerEl.querySelectorAll('input[type=checkbox]').length, 3);
    assert(!tab.containerEl.textContent.includes('块插入与拖动'));
    hoverLine(view, 1);
    assert.equal(controller.blockHandle, undefined);
    assert(!view.dom.classList.contains('ta-editor-block-gutter'));
    assert.equal(controller.blockDrag, undefined);
    assert.equal(settings.enableBlockControls, true);
});

test('the empty line hint follows the cursor and applies preferences per editor', () => {
    const { view, controller, settings } = editor('正文\n\n其他');
    const hintLine = () => view.contentDOM.querySelector('.ta-empty-line');
    assert.equal(hintLine(), null);
    select(view, 3, 3);
    assert(hintLine()?.matches('.cm-line'));
    assert(view.scrollDOM.classList.contains('ta-show-empty-hint'));
    settings.showPlaceholder = false;
    controller.refresh();
    assert(!view.scrollDOM.classList.contains('ta-show-empty-hint'));
    settings.showPlaceholder = true;
    controller.refresh();
    assert(view.scrollDOM.classList.contains('ta-show-empty-hint'));
    type(view, 'a');
    assert.equal(hintLine(), null);
    assert(undo(view));
    assert(hintLine());
    select(view, 4, 4);
    assert.equal(hintLine(), null);
});

test('the command manager persists custom commands and reuses their ordering and visibility', async ctx => {
    const Plugin = load('main').default;
    const plugin = new Plugin();
    const legacy = normalizeCommandOrder({});
    let persisted = legacy;
    let failWrite = false;
    plugin.loadData = async () => persisted;
    plugin.saveData = async snapshot => {
        if (failWrite) throw new Error('write failed');
        persisted = JSON.parse(JSON.stringify(snapshot));
    };
    await plugin.loadSettings();
    assert.deepEqual(plugin.settings.commandOrder, legacy.commandOrder);
    const tab = new ExampleSettingTab({}, plugin);
    const page = document.body.appendChild(tab.containerEl);
    ctx.after(() => { tab.hide(); page.remove(); });
    tab.display();
    page.querySelector('.ta-settings-manage').click();
    const add = () => page.querySelector('.ta-add-custom-command').click();
    const modalButton = label => [...modals.at(-1).contentEl.querySelectorAll('button')].find(button => button.textContent === label);
    const openEdit = id => page.querySelector(`[data-cmd="${id}"] .ta-edit-custom-command`).click();
    const deleteButton = id => page.querySelector(`[data-cmd="${id}"] .ta-delete-custom-command`);
    const afterWrite = () => new Promise(resolve => setImmediate(resolve));
    const snippet = '\u200c\u3000\u3000';
    add();
    const form = modals.at(-1).contentEl;
    assert.match(form.querySelector('.ta-custom-command-intro').textContent, /在笔记中输入 \/ 并搜索该名称/);
    const shortcuts = form.querySelector('.ta-custom-command-character-shortcuts');
    const insertIndent = () => modalButton('段落缩进').click();
    const textLabel = shortcuts.previousElementSibling;
    assert.equal(textLabel.textContent, '插入文本');
    const snippetInput = form.querySelector('textarea');
    assert.equal(textLabel.htmlFor, snippetInput.id);
    const characterStatus = form.querySelector('.ta-custom-command-character-status');
    assert.equal(snippetInput.nextElementSibling, characterStatus);
    assert(characterStatus.hidden);
    insertIndent();
    assert.equal(form.querySelector('input').value, '段落缩进');
    assert.equal(form.querySelector('textarea').value, snippet);
    assert(!characterStatus.hidden);
    assert.equal(characterStatus.textContent, '文本包含：缩进字符（两格）');
    insertIndent();
    assert.equal(form.querySelector('textarea').value, snippet);
    form.querySelector('input').value = '保留原名称';
    snippetInput.value = '甲说明乙';
    snippetInput.setSelectionRange(1, 3);
    insertIndent();
    assert.equal(snippetInput.value, '甲' + snippet + '乙');
    assert.equal(form.querySelector('input').value, '保留原名称');
    snippetInput.select();
    insertIndent();
    form.querySelector('input').value = '  段落缩进  ';
    failWrite = true;
    modalButton('保存').click();
    await afterWrite();
    assert.match(form.textContent, /保存失败/);
    assert.equal(form.querySelector('textarea').value, snippet);
    assert.deepEqual(plugin.settings.customCommands, []);
    failWrite = false;
    modalButton('保存').click();
    await afterWrite();
    const [command] = persisted.customCommands;
    assert.deepEqual(command, { id: command.id, name: '段落缩进', text: snippet });
    assert.deepEqual(persisted.commandOrder, [...legacy.commandOrder, command.id]);
    assert(!persisted.cmdsSorting.includes(command.id));

    const list = page.querySelector('[role=list]');
    assert.equal(deleteButton('insert-text'), null);
    const row = list.lastElementChild;
    const search = page.querySelector('input[type=search]');
    const filter = query => { search.value = query; search.dispatchEvent(new dom.window.Event('input')); };
    filter('缩进');
    assert.equal(row.hidden, false);
    assert.equal(row.querySelector('.ta-command-moves button').disabled, true);
    row.querySelector('input').click();
    await afterWrite();
    assert(persisted.cmdsSorting.includes(command.id));
    filter('');
    row.querySelector('.ta-command-moves button').click();
    await afterWrite();
    assert.equal(persisted.commandOrder.at(-2), command.id);

    openEdit(command.id);
    modals.at(-1).contentEl.querySelector('input').value = '自定义缩进';
    modalButton('保存').click();
    await afterWrite();
    await plugin.loadSettings();
    assert.deepEqual(plugin.settings.customCommands, [{ ...command, name: '自定义缩进' }]);
    assert.equal(plugin.settings.commandOrder.at(-2), command.id);
    assert(plugin.settings.cmdsSorting.includes(command.id));

    openEdit(command.id);
    assert.equal(modalButton('删除'), undefined);
    modalButton('取消').click();
    assert.equal(deleteButton(command.id).getAttribute('aria-label'), '删除自定义缩进');
    deleteButton(command.id).click();
    assert.match(modals.at(-1).contentEl.textContent, /删除「自定义缩进」/);
    modalButton('取消').click();
    assert.equal(persisted.customCommands.length, 1);
    deleteButton(command.id).click();
    modalButton('删除').click();
    await afterWrite();
    assert.deepEqual(persisted.customCommands, []);
    assert(!persisted.commandOrder.includes(command.id));
    assert(!persisted.cmdsSorting.includes(command.id));
    assert.equal(page.querySelector(`[data-cmd="${command.id}"]`), null);
});

test('special character presets switch layouts and preserve literal text', async ctx => {
    const { CustomCommandModal } = load('src/components/custom-command-modal');
    let resizeToolbar;
    let observerDisconnected = false;
    dom.window.ResizeObserver = class {
        constructor(update) { this.update = update; }
        observe(toolbar) {
            toolbar.querySelector('label').getBoundingClientRect = () => new dom.window.DOMRect(0, 0, 50, 25);
            toolbar.querySelector('.ta-custom-command-character-shortcuts').getBoundingClientRect = () => new dom.window.DOMRect(0, 0, 300, 25);
            resizeToolbar = width => {
                Object.defineProperty(toolbar, 'clientWidth', { configurable: true, value: width });
                this.update();
            };
        }
        disconnect() { observerDisconnected = true; }
    };
    let draft;
    const modal = new CustomCommandModal({}, undefined, async value => { draft = value; }, () => {});
    const parent = document.body.appendChild(modal.modalEl);
    ctx.after(() => {
        delete dom.window.ResizeObserver;
        parent.remove();
    });
    modal.open();
    const form = modal.contentEl;
    const name = form.querySelector('input');
    const snippet = form.querySelector('textarea');
    const button = form.querySelector('[aria-haspopup=menu]');
    const shortcuts = form.querySelector('.ta-custom-command-character-shortcuts');
    const inlineButtons = [...shortcuts.querySelectorAll('button')];
    const status = form.querySelector('.ta-custom-command-character-status');
    const presets = [
        ['缩进字符（两格）', '\u200c\u3000\u3000'],
        ['全角空格', '\u3000'],
        ['制表符（Tab）', '\t'],
        ['不换行空格', '\u00a0'],
    ];
    assert(!shortcuts.hidden);
    assert(button.hidden);
    assert.deepEqual(inlineButtons.map(option => option.textContent), ['段落缩进', '全角空格', 'Tab', '不换行空格']);
    assert.deepEqual(inlineButtons.map(option => option.title), presets.map(([label]) => label));

    resizeToolbar(300);
    assert(shortcuts.hidden);
    assert(!button.hidden);
    button.click();
    assert.deepEqual(menus.at(-1).items.map(item => item.title), presets.map(([label]) => label));
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    button.click();
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.equal(snippet.value, '');

    const insertFromMenu = label => {
        button.click();
        menus.at(-1).items.find(item => item.title === label).run();
    };
    for (const [label, value] of presets.slice(1)) {
        snippet.value = '甲替换乙';
        snippet.setSelectionRange(1, 3);
        insertFromMenu(label);
        assert.equal(snippet.value, '甲' + value + '乙');
        assert.equal(snippet.selectionStart, 1 + value.length);
        assert.equal(snippet.selectionEnd, snippet.selectionStart);
        assert.equal(document.activeElement, snippet);
        assert.equal(name.value, '');
        assert.equal(button.getAttribute('aria-expanded'), 'false');
        assert.equal(status.textContent, '文本包含：' + label);
    }
    button.click();
    resizeToolbar(480);
    assert(button.hidden);
    assert(!shortcuts.hidden);
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert(!menus.at(-1).visible);
    snippet.value = '甲替换乙';
    snippet.setSelectionRange(1, 3);
    inlineButtons[2].click();
    assert.equal(snippet.value, '甲\t乙');
    assert.equal(document.activeElement, snippet);

    snippet.value = presets.map(([, value]) => value).join('');
    snippet.dispatchEvent(new dom.window.Event('input'));
    assert.equal(status.textContent, '文本包含：' + presets.map(([label]) => label).join(' · '));
    snippet.value = '  \n';
    snippet.dispatchEvent(new dom.window.Event('input'));
    assert(status.hidden);
    snippet.value = '\t\u00a0  \n';
    name.value = '难输入字符';
    [...form.querySelectorAll('button')].find(control => control.textContent === '保存').click();
    await Promise.resolve();
    assert.deepEqual(draft, { name: '难输入字符', text: '\t\u00a0  \n' });
    assert(observerDisconnected);
});

test('custom slash commands preserve literal whitespace, adjacent text and undo history', () => {
    for (const [prefix, snippet, suffix, inserted] of [
        ['', '\u200c\u3000\u3000', '', '\u200c\u3000\u3000'],
        ['保留原文', '  第一行  \n\t第二行\n\u3000\u3000\n', '\n\n下文', '  第一行  \n\t第二行\n\u3000\u3000\n'],
        ['  ', '甲\r\n  乙', '', '甲\n  乙'],
    ]) {
        const { view, controller, settings } = editor(prefix + suffix);
        const command = { id: 'custom:indent', name: '段落缩进', text: snippet };
        settings.customCommands = [command];
        Object.assign(settings, normalizeCommandOrder(settings, settings.customCommands));
        select(view, prefix.length, prefix.length);
        type(view, '/');
        assert(!controller.commands.menu.textContent.includes(command.name));
        type(view, '缩进');
        const [row] = controller.commands.menu.querySelectorAll('.ta-command-row');
        assert.equal(row.getAttribute('aria-label'), '在光标处插入段落缩进');
        assert.equal(row.dataset.action, 'insert');
        const before = view.state.selection.main.head;
        assert(press(view, 'Enter').defaultPrevented);
        assert.equal(text(view), prefix + inserted + suffix);
        assert.equal(view.state.selection.main.head, prefix.length + inserted.length);
        assert(undo(view));
        assert.equal(text(view), prefix + '/缩进' + suffix);
        assert.equal(view.state.selection.main.head, before);
        assert(redo(view));
        assert.equal(text(view), prefix + inserted + suffix);
    }
});

test('the first formula undo skips only the host refresh, including at the start of a note', () => {
    for (const version of ['1.15.1', '0.15.9']) {
        for (const source of ['', '正文', '/math']) {
            obsidian.apiVersion = version;
            const { view, controller } = editor(source === '/math' ? '' : source);
            delete obsidian.apiVersion;
            if (source === '/math') {
                type(view, '/'); type(view, 'math');
                assert(press(view, 'Enter').defaultPrevented);
            } else {
                select(view, source.length, source.length);
                controller.run('insert-math');
            }
            const formula = text(view);
            assert.equal(formula, (source === '正文' ? '正文\n' : '') + '$$\n\n$$');
            if (version === '0.15.9') {
                view.dispatch({ changes: { from: 0, insert: ' ' } });
                assert.equal(text(view), ' ' + formula);
                view.dispatch({ changes: { from: 0, to: 1 } });
            } else {
                view.dispatch({ changes: { from: 0, to: 1, insert: formula[0] }, userEvent: 'set' });
            }
            assert.equal(text(view), formula);
            assert(undo(view)); assert.equal(text(view), source);
            assert(redo(view)); assert.equal(text(view), formula);
            assert(undo(view)); assert.equal(text(view), source);
        }
    }
});

test('formula refresh handling keeps actual edits, other panes and user spaces undoable', () => {
    for (const version of ['1.15.1', '0.15.9']) {
        obsidian.apiVersion = version;
        const { view, controller } = editor();
        const other = editor('隔壁段落');
        delete obsidian.apiVersion;
        controller.run('insert-math');
        const formula = text(view);
        other.view.dispatch({ changes: { from: 0, insert: ' ' } });
        assert(undo(other.view)); assert.equal(text(other.view), '隔壁段落');
        view.dispatch({ changes: { from: 0, insert: ' ' }, userEvent: 'input.type' });
        assert(undo(view)); assert.equal(text(view), formula);
        assert(undo(view)); assert.equal(text(view), '');
        controller.run('insert-math');
        view.dispatch({ changes: { from: 0, to: 1, insert: '新' }, userEvent: 'set' });
        assert.equal(text(view), '新' + formula.slice(1));
        assert(undo(view)); assert.equal(text(view), formula);
        type(view, 'x');
        assert.equal(text(view), '$$\nx\n$$');
        assert(undo(view)); assert.equal(text(view), formula);
    }
});

test('typing focus, no-results recovery, IME Enter, explicit range and Escape do not swallow input', () => {
    const { view, controller } = editor();
    type(view, '/'); type(view, 'nonesuch');
    assert(controller.commands.isVisible()); assert(controller.commands.menu.textContent.includes('没有匹配项'));
    assert.equal(document.activeElement, view.contentDOM);
    view.dispatch({ changes: { from: 1, to: view.state.doc.length }, selection: { anchor: 1 } }); type(view, '复选框');
    assert(controller.commands.menu.querySelector('[aria-label="插入待办"]'));
    assert.equal(controller.key({ key: 'Enter', isComposing: true }), false);
    assert.equal(text(view), '/复选框');
    assert(press(view, 'Enter').defaultPrevented); assert.equal(text(view), '- [ ] ');
    assert(undo(view)); assert.equal(text(view), '/复选框');
    assert(redo(view)); assert.equal(text(view), '- [ ] ');
    select(view, 0, view.state.doc.length); type(view, '/');
    press(view, 'Escape'); assert.equal(text(view), '/'); assert(!controller.commands.isVisible());
    type(view, '复选框'); assert(!controller.commands.isVisible());
});
test('deleting the slash closes; two editors never share trigger or write target', () => {
    const a = editor(), b = editor('另一个笔记');
    a.view.focus(); type(a.view, '/'); type(a.view, '复选框');
    assert(a.controller.trigger); assert(!b.controller.trigger);
    press(a.view, 'Enter'); assert.equal(text(a.view), '- [ ] '); assert.equal(text(b.view), '另一个笔记');
    select(a.view, 0, a.view.state.doc.length); type(a.view, '/');
    a.view.dispatch({ changes: { from: 0, to: 1 } });
    assert(!a.controller.commands.isVisible());
});

test('the settings switch adds just the plus to a blank line between tasks and inserts at that line', ctx => {
    const source = '- [ ] 甲\n- [ ] 乙\n\n\n- [ ] ';
    const { view, controller, settings } = editor(source);
    const tab = new ExampleSettingTab({}, { settings, async saveSettings() { controller.refresh(); } });
    document.body.appendChild(tab.containerEl);
    ctx.after(() => { tab.hide(); tab.containerEl.remove(); });
    tab.display();
    const toggle = tab.containerEl.querySelectorAll('input[type=checkbox]')[3];
    const position = view.state.doc.line(3).from;
    select(view, position, position);
    hoverLine(view, 3);
    assert(view.contentDOM.querySelector('.ta-empty-line'));
    assert.equal(controller.blockHandle, undefined);
    toggle.click();
    hoverLine(view, 2);
    const { button, grip } = controller.blockHandle;
    assert(!button.hidden && !grip.hidden);
    hoverLine(view, 3);
    assert(!button.hidden && grip.hidden);
    assert(view.scrollDOM.classList.contains('ta-show-empty-hint'));
    button.click();
    const input = controller.commands.menu.querySelector('.ta-block-search');
    filterBlocks(input, '复选框');
    assert(pressSearch(input, 'Enter').defaultPrevented);
    assert.equal(text(view), '- [ ] 甲\n- [ ] 乙\n- [ ] \n\n- [ ] ');
    assert.equal(view.state.selection.main.head, position + '- [ ] '.length);
    assert(undo(view));
    assert.equal(text(view), source);
    toggle.click();
    hoverLine(view, 3);
    assert.equal(controller.blockHandle, undefined);
    assert(view.contentDOM.querySelector('.ta-empty-line'));
});

test('the left plus opens the existing menu for the hovered block and inserts in one undo step', () => {
    const original = '保留光标所在段落\n\n> 引用\n> 续行';
    const { view, controller, settings } = editor(original, { enableBlockControls: true });
    const command = { id: 'custom:snippet', name: '文本片段', text: '片段' };
    settings.customCommands = [command];
    settings.commandOrder = [command.id, 'insert-heading2', ...settings.commandOrder.filter(id => id !== 'insert-heading2')];
    settings.cmdsSorting = [command.id, 'insert-heading2', 'insert-todo'];
    const button = controller.blockHandle.button;
    hoverLine(view, 4);
    assert(!button.hidden);
    assert(!button.hasAttribute('title'));
    assert.equal(button.getAttribute('aria-label'), '插入块');
    assert(!controller.blockHandle.grip.hidden);
    assert.equal(parseFloat(controller.blockHandle.element.style.left) + 28, 48);
    button.click();
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    assert.equal(controller.commands.menu.getAttribute('aria-label'), '插入块');
    assert.deepEqual([...controller.commands.menu.querySelectorAll('.ta-command-label')].map(row => row.textContent), ['标题 2', '待办']);
    assert.equal(text(view), original);
    assert.equal(controller.trigger, undefined);
    assert.equal(view.state.selection.main.head, 0);
    const input = controller.commands.menu.querySelector('input[type=search]');
    assert.equal(document.activeElement, input);
    assert(pressSearch(input, 'Enter').defaultPrevented);
    assert.equal(document.activeElement, view.contentDOM);
    assert.equal(text(view), original + '\n## ');
    assert.equal(view.state.selection.main.head, text(view).length);
    assert(undo(view));
    assert.equal(text(view), original);
    assert.equal(view.state.selection.main.head, 0);
});

test('block search keeps typing, paste and IME in the menu and inserts only at the hovered block', async () => {
    const source = '旧段落\n\n目标';
    const { view, controller, settings } = editor(source, { enableBlockControls: true });
    select(view, 1, 1);
    settings.cmdsSorting = ['insert-heading1', 'insert-heading2'];
    hoverLine(view, 3);
    controller.blockHandle.button.click();
    await Promise.resolve(); // editor blur must leave the search open
    const menu = controller.commands.menu;
    const input = menu.querySelector('.ta-block-search');
    const list = menu.querySelector('.ta-command-results');
    assert.equal(document.activeElement, input);
    assert.equal(input.getAttribute('aria-controls'), list.id);
    assert.equal(list.getAttribute('role'), 'listbox');
    const down = new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true });
    input.dispatchEvent(down);
    assert(!down.defaultPrevented);
    const selected = () => list.querySelector('[aria-selected=true]');
    assert.equal(input.getAttribute('aria-activedescendant'), selected().id);
    Object.defineProperty(list, 'clientHeight', { value: 32 });
    Object.defineProperties(list.children[1], { offsetTop: { value: 32 }, offsetHeight: { value: 32 } });
    assert(pressSearch(input, 'ArrowDown').defaultPrevented);
    assert.equal(list.scrollTop, 32);
    assert.equal(selected().querySelector('.ta-command-label').textContent, '标题 2');
    assert.equal(input.getAttribute('aria-activedescendant'), selected().id);
    assert(pressSearch(input, 'ArrowUp').defaultPrevented);
    assert.equal(list.scrollTop, 0);
    assert(!pressSearch(input, 'ArrowLeft').defaultPrevented);
    const oldRow = selected();
    list.scrollTop = 140;
    filterBlocks(input, 'todo');
    assert(list.textContent.includes('待办提示块'));
    assert.equal(list.scrollTop, 0);
    filterBlocks(input, '不存在的命令', 'insertFromPaste');
    assert(list.textContent.includes('没有匹配项'));
    assert(!input.hasAttribute('aria-activedescendant'));
    assert(pressSearch(input, 'Enter').defaultPrevented);
    oldRow.click();
    filterBlocks(input, '复选框', 'insertCompositionText');
    assert(!pressSearch(input, 'Enter', { isComposing: true }).defaultPrevented);
    assert(!pressSearch(input, 'Enter', { keyCode: 229 }).defaultPrevented);
    assert(!pressSearch(input, 'Escape', { isComposing: true }).defaultPrevented);
    controller.refresh();
    assert.equal(input.value, '复选框');
    assert.equal(selected().querySelector('.ta-command-label').textContent, '待办');
    assert.equal(text(view), source);
    assert.equal(view.state.selection.main.head, 1);
    assert.equal(document.activeElement, input);
    assert(pressSearch(input, 'Enter').defaultPrevented);
    assert.equal(text(view), source + '\n- [ ] ');
    assert.equal(document.activeElement, view.contentDOM);
    assert(undo(view));
    assert.equal(text(view), source);
    assert.equal(view.state.selection.main.head, 1);
    assert(redo(view));
    assert.equal(text(view), source + '\n- [ ] ');
});

test('block search can find hidden built-ins with only snippets visible and dismiss without editing', () => {
    const { view, controller, settings } = editor('正文', { enableBlockControls: true });
    settings.customCommands = Array.from({ length: 5 }, (_, i) => ({ id: 'custom:q' + i, name: '片段' + i, text: '内容' }));
    settings.cmdsSorting = settings.customCommands.map(command => command.id);
    settings.commandOrder.unshift(...settings.cmdsSorting);
    const menu = controller.commands.menu, input = menu.querySelector('.ta-block-search');
    for (const key of ['Escape', 'Tab']) {
        hoverLine(view, 1);
        controller.blockHandle.button.click();
        assert.equal(input.value, '');
        assert(!menu.querySelector('.ta-command-row'));
        assert(menu.querySelector('.ta-empty').textContent.includes('搜索'));
        filterBlocks(input, '片段');
        assert(!menu.querySelector('.ta-command-row'));
        filterBlocks(input, 'h2');
        assert.equal(menu.querySelector('.ta-command-label').textContent, '标题 2');
        assert(pressSearch(input, key).defaultPrevented);
        assert(menu.hidden);
        assert.equal(document.activeElement, view.contentDOM);
        assert.equal(undo(view), false);
    }
    select(view, 2, 2);
    type(view, '/');
    assert(!menu.hidden && input.hidden);
    assert.equal(menu.getAttribute('role'), 'listbox');
    assert.equal(document.activeElement, view.contentDOM);
    assert.equal(menu.querySelectorAll('.ta-command-row').length, 5);
});

test('block insertion stays in the hovered split and dismisses stale targets', () => {
    const a = editor('第一窗'), b = editor('- 父\n  - 子\n- 同级', { enableBlockControls: true });
    a.view.focus();
    const handle = b.controller.blockHandle.button;
    hoverLine(b.view, 2, 16);
    assert(handle.hidden);
    hoverLine(b.view, 2, 30);
    assert(!handle.hidden);
    b.view.contentDOM.querySelectorAll('.cm-line')[1].style.paddingLeft = '48px';
    b.view.dom.dispatchEvent(new dom.window.MouseEvent('pointerleave'));
    const nestedLine = b.view.contentDOM.querySelectorAll('.cm-line')[1];
    nestedLine.dispatchEvent(new dom.window.MouseEvent('pointermove', { bubbles: true }));
    assert(b.controller.blockHandle.grip.hidden);
    assert(parseFloat(b.controller.blockHandle.element.style.left) + 24 < nestedLine.getBoundingClientRect().left);
    b.view.dom.dispatchEvent(new dom.window.MouseEvent('pointerleave'));
    hoverLine(b.view, 2);
    assert(!b.controller.blockHandle.grip.hidden);
    assert(parseFloat(b.controller.blockHandle.element.style.left) + 28 < nestedLine.getBoundingClientRect().left);
    handle.click();
    const input = b.controller.commands.menu.querySelector('.ta-block-search');
    assert.equal(document.activeElement, input);
    assert(!a.controller.commands.isVisible());
    a.view.focus();
    assert(!b.controller.commands.isVisible());
    assert.equal(document.activeElement, a.view.contentDOM);
    hoverLine(b.view, 2);
    handle.click();
    const pending = b.controller.commands.menu.querySelector('[aria-label="在下方插入待办"]');
    assert(pending);
    b.view.dispatch({ effects: infoEffect.of({ file: { path: 'second.md' } }) });
    assert(!b.controller.commands.isVisible());
    pending.click();
    assert.equal(text(b.view), '- 父\n  - 子\n- 同级');
    hoverLine(b.view, 2);
    handle.click();
    filterBlocks(input, '复选框');
    b.controller.commands.menu.querySelector('[aria-label="在下方插入待办"]').click();
    assert.equal(text(a.view), '第一窗');
    assert.equal(text(b.view), '- 父\n  - 子\n  - [ ] \n- 同级');
    assert.equal(document.activeElement, b.view.contentDOM);
});

test('one switch mounts and removes the plus, grip, gutter and previews, invalidating old commands', () => {
    const source = '第一段\n\n第二段';
    const { view, controller, settings } = editor(source);
    const toggle = enabled => { settings.enableBlockControls = enabled; controller.refresh(); };
    const assertMounted = enabled => {
        assert.equal(view.dom.classList.contains('ta-editor-block-gutter'), enabled);
        for (const selector of ['.ta-block-controls', '.ta-block-drop']) {
            assert.equal(document.querySelectorAll(selector).length, enabled ? 1 : 0);
        }
    };
    hoverLine(view, 1);
    assertMounted(false);
    toggle(true);
    hoverLine(view, 1);
    assertMounted(true);
    const { button, grip } = controller.blockHandle;
    assert(!button.hidden && !grip.hidden);
    button.click();
    const menu = controller.commands.menu, input = menu.querySelector('.ta-block-search');
    filterBlocks(input, 'h2');
    const staleRow = menu.querySelector('.ta-command-row');
    toggle(false);
    assertMounted(false);
    assert(menu.hidden);
    staleRow.click();
    button.click();
    assert(!pressSearch(input, 'Enter').defaultPrevented);
    assert(!pressSearch(grip, 'ArrowDown').defaultPrevented);
    assert.equal(text(view), source);
    assert(!undo(view));
    toggle(true);
    controller.refresh();
    hoverLine(view, 1);
    assertMounted(true);
    button.click();
    assert(menu.hidden);
    assert(!pressSearch(grip, 'ArrowDown').defaultPrevented);
    assert(pressSearch(controller.blockHandle.grip, 'ArrowDown').defaultPrevented);
    assert.equal(text(view), '第二段\n\n第一段');
    assert(undo(view)); assert.equal(text(view), source);
});

test('turning off block controls does not dismiss the slash menu or hide the empty-line hint', () => {
    const { view, controller, settings } = editor('', { enableBlockControls: true });
    type(view, '/');
    type(view, 'h2');
    settings.enableBlockControls = false;
    controller.refresh();
    assert(controller.commands.isVisible());
    assert(press(view, 'Enter').defaultPrevented);
    assert.equal(text(view), '## ');
    assert(view.scrollDOM.classList.contains('ta-show-empty-hint'));
});

test('block controls align with the first text row below heading padding', () => {
    const { view, controller } = editor('## 标题', { enableBlockControls: true });
    hoverLine(view, 1);
    const line = view.contentDOM.querySelector('.cm-line');
    line.style.paddingTop = '18px';
    line.style.paddingBottom = '4px';
    line.style.lineHeight = '28px';
    line.getBoundingClientRect = () => new dom.window.DOMRect(64, 49, 400, 78);
    view.dom.dispatchEvent(new dom.window.MouseEvent('pointerleave'));
    line.dispatchEvent(new dom.window.MouseEvent('pointermove', { bubbles: true, clientX: 64, clientY: 80 }));
    assert(!controller.blockHandle.grip.hidden);
    assert.equal(controller.blockHandle.element.style.top, '69px');
});

test('block drag follows the pointer, highlights the whole source, and can be canceled or undone', () => {
    const original = '第一段\n第二行\n\n> 引用\n> 续行\n\n最后一段';
    const { view, controller, settings } = editor(original, { enableBlockControls: true });
    const other = editor('另一面板');
    hoverLine(view, 1);
    const grip = controller.blockHandle.grip;
    const dropLine = controller.blockDrag.marker;
    const preview = controller.blockDrag.preview;
    const highlight = controller.blockDrag.highlight;
    assert(!grip.hidden);
    assert(!grip.hasAttribute('title'));
    assert.equal(grip.getAttribute('aria-label'), '移动块');
    const tooltip = grip.querySelector('.ta-block-grip-tooltip');
    assert.equal(tooltip.textContent, '移动块');
    assert.equal(tooltip.getAttribute('aria-hidden'), 'true');
    const block = line => ({ from: line.from, top: line.number * 24, bottom: line.number * 24 + 24 });
    let documentTop = 20;
    Object.defineProperty(view, 'documentTop', { get: () => documentTop });
    view.lineBlockAt = pos => block(view.state.doc.lineAt(pos));
    view.lineBlockAtHeight = height => block(view.state.doc.line(Math.max(1, Math.min(view.state.doc.lines, Math.floor(height / 24)))));
    view.contentDOM.getBoundingClientRect = () => new dom.window.DOMRect(50, 10, 400, 280);
    view.coordsAtPos = () => new dom.window.DOMRect(56, documentTop + 24, 1, 16);
    const pointer = (name, x, y) => {
        const event = new dom.window.MouseEvent(name, { bubbles: true, cancelable: true, clientX: x, clientY: y });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        grip.dispatchEvent(event);
    };
    const drag = () => {
        pointer('pointerdown', 25, 47);
        assert(grip.classList.contains('is-pressed'));
        assert(dropLine.hidden);
        assert(preview.hidden);
        assert(highlight.hidden);
        pointer('pointermove', 90, 205);
    };
    const assertCleared = () => {
        assert(dropLine.hidden);
        assert(preview.hidden);
        assert(highlight.hidden);
        assert.equal(preview.textContent, '');
        assert(!grip.classList.contains('is-pressed'));
    };
    drag();
    assert(!dropLine.hidden);
    assert.equal(dropLine.style.top, '211px');
    assert(!preview.hidden);
    assert.equal(preview.textContent, '第一段\n第二行');
    assert.equal(preview.style.transform, 'translate(104px, 219px)');
    assert(!highlight.hidden);
    assert.equal(highlight.style.top, '44px');
    assert.equal(highlight.style.height, '48px');
    pointer('pointermove', 100, 215);
    assert.equal(preview.style.transform, 'translate(114px, 229px)');
    documentTop = -36;
    controller.reposition();
    assert.equal(highlight.style.top, '10px');
    assert.equal(highlight.style.height, '26px');
    assert.equal(preview.style.transform, 'translate(114px, 229px)');
    documentTop = 20;
    assert.equal(text(view), original);
    assert(press(view, 'Escape').defaultPrevented);
    pointer('pointerup', 90, 205);
    assertCleared();
    assert.equal(text(view), original);

    hoverLine(view, 1);
    drag();
    Object.defineProperties(preview, { offsetWidth: { value: 160 }, offsetHeight: { value: 54 } });
    pointer('pointermove', dom.window.innerWidth - 5, dom.window.innerHeight - 5);
    assert.equal(preview.style.transform, `translate(${dom.window.innerWidth - 179}px, ${dom.window.innerHeight - 73}px)`);
    pointer('pointermove', 600, 205);
    assert(dropLine.hidden);
    assert(!preview.hidden);
    pointer('pointerup', 600, 205);
    assert.equal(text(view), original);
    assertCleared();

    hoverLine(view, 1);
    drag();
    view.dispatch({ effects: infoEffect.of({ file: { path: 'changed.md' } }) });
    pointer('pointerup', 90, 205);
    assert.equal(text(view), original);
    assertCleared();

    hoverLine(view, 1);
    drag();
    pointer('pointerup', 90, 205);
    assert.equal(text(view), '> 引用\n> 续行\n\n最后一段\n\n第一段\n第二行');
    assertCleared();
    assert.equal(text(other.view), '另一面板');
    assert(undo(view));
    assert.equal(text(view), original);
    assert.equal(view.state.selection.main.head, 0);

    hoverLine(view, 1);
    drag();
    assert(!dropLine.hidden);
    settings.enableBlockControls = false;
    controller.refresh();
    pointer('pointerup', 90, 205);
    assertCleared();
    assert(!dropLine.isConnected && !preview.isConnected && !highlight.isConnected);
    assert(grip.hidden && !grip.isConnected);
    assert.equal(controller.blockHandle, undefined);
    pointer('pointerdown', 25, 47);
    assert(!grip.classList.contains('is-pressed'));
    assert.equal(text(view), original);
    assert(!undo(view));
});

test('a slash-only heading inserts after adjacent lines or a task by keyboard or mouse', () => {
    for (const activate of ['keyboard', 'mouse']) {
        for (const before of ['/\n/\n', '- [x] 已完成\n']) {
            const { view, controller } = editor(before);
            select(view, before.length, before.length);
            type(view, '/'); type(view, 'h4');
            const item = controller.commands.menu.querySelector('.ta-command-row');
            assert.equal(item.getAttribute('aria-label'), '插入标题 4');
            assert(!item.hasAttribute('title'));
            assert.equal(item.querySelector('.ta-command-label').textContent, '标题 4');
            assert.equal(controller.commands.menu.querySelectorAll('.ta-command-row').length, 1);
            assert.equal(item.getAttribute('aria-disabled'), 'false');
            if (activate === 'keyboard') press(view, 'Enter');
            else item.click();
            assert.equal(text(view), before + '#### ');
            assert.equal(view.state.selection.main.head, text(view).length);
            assert(!controller.commands.isVisible());
            assert(undo(view));
            assert.equal(text(view), before + '/h4');
        }
    }
});

test('heading insertion works after a paragraph with an explicit hard break', () => {
    const before = '上一行  \n正文 ';
    const { view, controller } = editor(before);
    select(view, before.length, before.length);
    type(view, '/'); type(view, 'h4');
    const [insert, convert] = controller.commands.menu.querySelectorAll('.ta-command-row');
    assert.equal(insert.getAttribute('aria-label'), '在下方插入标题 4');
    assert.equal(insert.getAttribute('aria-disabled'), 'false');
    assert.equal(convert.getAttribute('aria-disabled'), 'true');
    assert.equal(convert.querySelector('.ta-command-reason').textContent, '当前块暂不支持此转换');
    assert(!convert.hasAttribute('title'));
    convert.click();
    assert.equal(text(view), before + '/h4');
    press(view, 'Enter');
    assert.equal(text(view), before + '\n#### ');
});

test('heading edits stay disabled in quotes and list continuations that already have prose', () => {
    for (const before of ['> 引用\n', '1. 列表\n   3.1. 续文\n   3.2. 续文 ']) {
        const { view, controller } = editor(before);
        select(view, before.length, before.length);
        type(view, '/'); type(view, 'h4');
        const item = controller.commands.menu.querySelector('.ta-command-row');
        assert.equal(item.getAttribute('aria-disabled'), 'true', before);
        press(view, 'Enter');
        item.click();
        assert.equal(text(view), before + '/h4');
    }
});

test('nonempty lines share the insert hint and show per-row actions for mixed results', () => {
    const before = '保留正文 ';
    const { view, controller } = editor(before);
    const menu = controller.commands.menu;
    const titles = () => [...menu.querySelectorAll('.ta-command-label')].map(row => row.textContent);
    select(view, before.length, before.length);
    type(view, '/');
    const initial = titles();
    assert(initial.includes('标题 4'));
    const hint = menu.querySelector('.ta-command-hint');
    const list = menu.querySelector('.ta-command-results');
    assert.equal(hint.nextElementSibling, list);
    assert(!hint.hidden);
    assert.equal(hint.textContent, '在下方插入');
    assert.equal(menu.querySelector('.ta-command-action'), null);
    const [first, second] = menu.querySelectorAll('.ta-command-row');
    assert.equal(first.getAttribute('aria-selected'), 'true');
    press(view, 'ArrowDown');
    assert.deepEqual([...menu.querySelectorAll('[aria-selected="true"]')], [second]);
    Object.defineProperty(list, 'clientHeight', { value: 260 });
    list.scrollTop = 96;
    press(view, 'ArrowUp');
    assert.deepEqual([...menu.querySelectorAll('[aria-selected="true"]')], [first]);
    assert.equal(list.scrollTop, 0);

    type(view, 'h4');
    assert(hint.hidden);
    assert.deepEqual(titles(), ['标题 4', '标题 4']);
    assert.deepEqual([...menu.querySelectorAll('.ta-command-action')].map(el => el.textContent), ['在下方插入', '转换当前块']);
    assert.deepEqual([...menu.querySelectorAll('[role="option"]')].map(el => el.getAttribute('aria-label')), ['在下方插入标题 4', '转换为标题 4']);
    view.dispatch({ changes: { from: before.length + 1, to: view.state.doc.length }, selection: { anchor: before.length + 1 } });
    assert.deepEqual(titles(), initial);
    assert(!hint.hidden);
});

test('slash at the end of a numbered item inserts past a following slash in its body', () => {
    const first = '2. 合成外层后项';
    const tail = '\n/tod\n\n## 子段转换';
    const { view, controller } = editor(first + tail);
    select(view, first.length, first.length);
    type(view, '/'); type(view, 'h4');
    assert.equal(controller.commands.menu.querySelector('[aria-selected="true"]').getAttribute('aria-label'), '在下方插入标题 4');
    press(view, 'Enter');
    const expected = first + '\n/tod\n#### ';
    assert.equal(text(view), expected + '\n\n## 子段转换');
    assert.equal(view.state.selection.main.head, expected.length);
    assert(undo(view));
    assert.equal(text(view), first + '/h4' + tail);
});

test('nonempty slash search inserts by default or explicitly converts by keyboard and mouse', () => {
    for (const choice of ['insert', 'keyboard', 'mouse']) {
        const before = 'Release checklist';
        const { view, controller } = editor(before);
        select(view, before.length, before.length);
        type(view, '/');
        assert(controller.commands.isVisible());
        type(view, '复选框');
        const [insert, convert] = controller.commands.menu.querySelectorAll('.ta-command-row');
        assert.equal(insert.getAttribute('aria-label'), '在下方插入待办');
        assert.equal(convert.getAttribute('aria-label'), '转换为待办');
        assert.deepEqual([...controller.commands.menu.querySelectorAll('[aria-selected="true"]')], [insert]);
        if (choice === 'mouse') convert.click();
        else {
            if (choice === 'keyboard') press(view, 'ArrowDown');
            assert(press(view, 'Enter').defaultPrevented);
        }
        const expected = choice === 'insert' ? before + '\n- [ ] ' : '- [ ] ' + before;
        assert.equal(text(view), expected);
        assert.equal(view.state.selection.main.head, expected.length);
        assert(!controller.commands.isVisible());
        assert(undo(view));
        assert.equal(text(view), before + '/复选框');
        assert(redo(view));
        assert.equal(text(view), expected);
    }
});

test('reopening the slash menu and changing the query scroll to the first selected result', () => {
    const { view, controller, settings } = editor();
    const menu = controller.commands.menu;
    const list = menu.querySelector('.ta-command-results');
    Object.assign(settings, normalizeCommandOrder({
        ...settings,
        commandOrder: ['insert-todo', ...settings.commandOrder.filter(id => id !== 'insert-todo')],
    }));
    controller.refresh();
    // A hidden element has no scroll box. Model that in jsdom while keeping its stored offset.
    let scrollTop = 0;
    Object.defineProperty(list, 'scrollTop', {
        get: () => menu.hidden ? 0 : scrollTop,
        set: value => { if (!menu.hidden) scrollTop = value; },
    });
    const assertFirstSelected = () => {
        assert(!menu.hidden);
        assert(list.firstElementChild);
        assert.deepEqual([...menu.querySelectorAll('[aria-selected="true"]')], [list.firstElementChild]);
        assert.equal(list.scrollTop, 0);
        assert.equal(document.activeElement, view.contentDOM);
    };

    type(view, '/');
    assertFirstSelected();
    press(view, 'ArrowDown');
    assert.equal(list.children[1].getAttribute('aria-selected'), 'true');
    list.scrollTop = 250;
    type(view, 'heading');
    assertFirstSelected();
    assert(list.firstElementChild.textContent.includes('标题 1'));

    list.scrollTop = 150;
    press(view, 'Escape');
    assert(menu.hidden);
    press(view, 'Enter');
    press(view, 'Enter');
    type(view, '/');
    assertFirstSelected();
    assert(list.firstElementChild.textContent.includes('待办'));
    assert(press(view, 'Enter').defaultPrevented);
    assert.equal(text(view), '/heading\n\n- [ ] ');
});

test('a stationary pointer does not highlight a second slash result during keyboard navigation', t => {
    const { view, controller } = editor();
    const highlight = 'rgb(211, 211, 211)';
    const style = document.createElement('style');
    // Use an attribute for pointer hover because jsdom does not apply :hover to computed styles.
    style.textContent = fs.readFileSync(path.resolve(__dirname, '../styles.css'), 'utf8')
        .replaceAll(':hover', '[data-test-hover]')
        .replaceAll('var(--background-modifier-hover)', highlight);
    document.head.appendChild(style);
    t.after(() => style.remove());

    type(view, '/');
    const [first, second] = controller.commands.menu.querySelectorAll('.ta-command-row');
    const color = row => window.getComputedStyle(row).backgroundColor;
    second.setAttribute('data-test-hover', '');
    second.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true }));
    assert.equal(color(second), highlight);
    assert.equal(first.getAttribute('aria-selected'), 'false');
    press(view, 'ArrowUp');
    assert.equal(color(first), highlight);
    assert.equal(second.getAttribute('aria-selected'), 'false');
    assert.equal(color(second), 'rgba(0, 0, 0, 0)');
});

test('selection buttons preserve editor range, style exact words, and whole-block conversion is separate', () => {
    const { view, controller } = editor('把内容挂载进去执行');
    select(view, 5, 7);
    assert(controller.selection.isVisible());
    controller.selection.menu.querySelector('[aria-label="加粗"]').click();
    assert.equal(text(view), '把内容挂载**进去**执行');
    const typeButton = controller.selection.menu.querySelector('.ta-block-button');
    typeButton.click();
    controller.selection.submenu.querySelector('[aria-label="标题 1"]').click();
    assert.equal(text(view), '# 把内容挂载**进去**执行');
    assert(undo(view)); assert.equal(text(view), '把内容挂载**进去**执行');
    assert(undo(view)); assert.equal(text(view), '把内容挂载进去执行');
});
test('side menu keeps the selection, marks the current block, and returns keyboard focus on Escape', async () => {
    const { view, controller } = editor('## 选中文字');
    select(view, 3, 7);
    const toolbar = controller.selection, trigger = toolbar.menu.querySelector('.ta-block-button');
    assert.equal(toolbar.menu.querySelector('.ta-block-label').textContent, '标题 2');
    assert.equal(toolbar.menu.querySelectorAll('.ta-format-row').length, 2);
    assert.equal(toolbar.menu.querySelectorAll('.ta-format-button').length, 8);
    assert(!toolbar.menu.contains(toolbar.submenu));
    const pressButton = (el, key) => el.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    trigger.focus(); pressButton(trigger, 'ArrowRight');
    const current = toolbar.submenu.querySelector('[aria-checked="true"]');
    assert.equal(current.getAttribute('aria-label'), '标题 2');
    assert.equal(document.activeElement, current);
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    controller.blur(); await Promise.resolve();
    assert(toolbar.isVisible()); assert(!toolbar.submenu.hidden);
    assert.equal(view.state.selection.main.from, 3); assert.equal(view.state.selection.main.to, 7);
    pressButton(current, 'ArrowDown');
    assert.equal(document.activeElement.getAttribute('aria-label'), '标题 3');
    document.activeElement.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true }));
    assert(!toolbar.submenu.hidden);
    pressButton(document.activeElement, 'Escape');
    assert(toolbar.submenu.hidden); assert(toolbar.isVisible()); assert.equal(document.activeElement, trigger);
    pressButton(trigger, 'Escape');
    assert(!toolbar.isVisible()); assert(view.hasFocus); assert.equal(text(view), '## 选中文字');
});
test('block type submenu stays open while the pointer crosses the gap and closes after leaving', async () => {
    const { view, controller } = editor('选中文字');
    view.scrollDOM.getBoundingClientRect = () => new dom.window.DOMRect(0, 0, 900, 700);
    select(view, 0, 4);
    const { menu, submenu } = controller.selection;
    const trigger = menu.querySelector('.ta-block-button');
    const sendPointer = (el, type, pointerType = 'mouse') => {
        const event = new dom.window.MouseEvent(type);
        Object.defineProperty(event, 'pointerType', { value: pointerType });
        el.dispatchEvent(event);
    };
    const waitForDelay = () => new Promise(resolve => setTimeout(resolve, 500));

    sendPointer(trigger, 'pointerenter', 'touch');
    assert(submenu.hidden);
    sendPointer(trigger, 'pointerenter');
    assert(!submenu.hidden);
    sendPointer(trigger, 'pointerleave');
    sendPointer(menu.querySelector('.ta-formats'), 'pointerenter');
    assert(!submenu.hidden, 'passing the formatting buttons should not close the submenu immediately');
    select(view, 0, 4);
    assert(!submenu.hidden, 'reasserting the same selection must not rebuild and close the submenu');
    assert.equal(menu.querySelector('.ta-block-button'), trigger);
    sendPointer(submenu, 'pointerenter');
    await waitForDelay();
    assert(!submenu.hidden, 'entering the submenu cancels the pending close');
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');

    sendPointer(submenu, 'pointerleave');
    sendPointer(trigger, 'pointerenter');
    await waitForDelay();
    assert(!submenu.hidden, 'returning to the trigger also cancels the close');

    sendPointer(trigger, 'pointerleave');
    assert(!submenu.hidden);
    await waitForDelay();
    assert(submenu.hidden, 'leaving both regions closes the submenu after the delay');
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert(view.hasFocus);
});
test('nested conversion options skip unsafe targets and choosing a type refreshes its checkmark', () => {
    const source = '- 选中文字\n  - 子项';
    const { view, controller } = editor(source); select(view, 2, 6);
    const toolbar = controller.selection;
    toolbar.menu.querySelector('.ta-block-button').click();
    assert(!toolbar.submenu.querySelector('[aria-label="标题 1"]').disabled);
    const plain = toolbar.submenu.querySelector('[aria-label="普通文本 · 当前块暂不支持此转换"]');
    assert(plain.disabled);
    assert(!plain.hasAttribute('title'));
    assert.equal(document.activeElement.getAttribute('aria-label'), '项目符号列表');
    document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
    assert.equal(document.activeElement.getAttribute('aria-label'), '标题 1');
    document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    assert.equal(document.activeElement.getAttribute('aria-label'), '待办事项');
    document.activeElement.click();
    assert.equal(text(view), '- [ ] 选中文字\n  - 子项');
    toolbar.menu.querySelector('.ta-block-button').click();
    assert.equal(toolbar.submenu.querySelector('[aria-checked="true"]').getAttribute('aria-label'), '待办事项');
    assert(press(view, 'Escape').defaultPrevented); assert(toolbar.submenu.hidden); assert(toolbar.isVisible());
    assert(press(view, 'Escape').defaultPrevented); assert(!toolbar.isVisible());
});
test('selection toolbar and slash search both convert a nested task to a heading', () => {
    const source = '1. 父项\n   - [ ] 子任务\n2. 邻项';
    const expected = '1. 父项\n   ### 子任务\n2. 邻项';
    for (const entry of ['toolbar', 'slash']) {
        const { view, controller } = editor(source);
        const start = source.indexOf('子任务');
        if (entry === 'toolbar') {
            select(view, start, start + 3);
            controller.selection.menu.querySelector('.ta-block-button').click();
            const heading = controller.selection.submenu.querySelector('[aria-label="标题 3"]');
            assert(!heading.disabled);
            heading.click();
        } else {
            select(view, start + 3, start + 3);
            type(view, '/'); type(view, 'h3');
            const heading = controller.commands.menu.querySelector('[data-action="convert"]');
            assert.equal(heading.getAttribute('aria-disabled'), 'false');
            heading.click();
        }
        assert.equal(text(view), expected);
        assert(undo(view));
        assert.equal(text(view), entry === 'slash' ? source.replace('子任务', '子任务/h3') : source);
    }
});

test('both conversion entries promote a parent list item and restart the following list', () => {
    const source = '1. 前项\n2. 父项\n\n   #### 子标题\n\n   子段落\n3. 后项';
    const expected = '1. 前项\n#### 父项\n\n#### 子标题\n\n子段落\n1. 后项';
    const start = source.indexOf('父项'), end = start + 2;
    for (const entry of ['toolbar', 'slash']) {
        const { view, controller } = editor(source);
        if (entry === 'toolbar') {
            select(view, start, end);
            controller.selection.menu.querySelector('.ta-block-button').click();
            const heading = controller.selection.submenu.querySelector('[aria-label="标题 4"]');
            assert(!heading.disabled);
            heading.click();
        } else {
            select(view, end, end);
            type(view, '/'); type(view, 'h4');
            const heading = controller.commands.menu.querySelector('[data-action="convert"]');
            assert.equal(heading.getAttribute('aria-disabled'), 'false');
            heading.click();
        }
        assert.equal(text(view), expected);
        assert(undo(view));
        assert.equal(text(view), entry === 'slash' ? source.replace('父项', '父项/h4') : source);
    }
});

test('conversion panel flips horizontally and stays within short or narrow editor bounds', () => {
    const { placeBlockMenu } = load('src/components/selection-menu');
    const menu = document.createElement('div');
    Object.defineProperties(menu, { offsetWidth: { get: () => Math.min(220, parseFloat(menu.style.maxWidth)) }, offsetHeight: { get: () => Math.min(342, parseFloat(menu.style.maxHeight)) } });
    const viewport = new dom.window.DOMRect(100, 50, 700, 500);
    placeBlockMenu(menu, new dom.window.DOMRect(150, 100, 190, 120), viewport);
    assert.equal(menu.dataset.side, 'right'); assert.equal(menu.style.left, '344px');
    placeBlockMenu(menu, new dom.window.DOMRect(590, 420, 190, 120), viewport);
    assert.equal(menu.dataset.side, 'left'); assert.equal(menu.style.left, '366px');
    assert.equal(menu.style.top, '200px');
    const narrow = new dom.window.DOMRect(100, 50, 180, 160);
    placeBlockMenu(menu, new dom.window.DOMRect(108, 58, 164, 120), narrow);
    assert.equal(menu.style.left, '108px'); assert.equal(menu.style.top, '58px');
    assert.equal(menu.style.maxWidth, '164px'); assert.equal(menu.style.maxHeight, '144px');
});
test('choosing the current block returns to the editor; leaving both panels closes without stealing focus', async () => {
    const { view, controller } = editor('选中文字'); select(view, 0, 4);
    const toolbar = controller.selection;
    toolbar.menu.querySelector('.ta-block-button').click();
    toolbar.submenu.querySelector('[aria-checked="true"]').click();
    await Promise.resolve();
    assert(view.hasFocus); assert(toolbar.submenu.hidden); assert.equal(text(view), '选中文字');
    assert.equal(undo(view), false);
    toolbar.menu.querySelector('.ta-block-button').click();
    const outside = document.body.createEl('button'); outside.focus();
    await Promise.resolve();
    assert(!toolbar.isVisible()); assert(toolbar.submenu.hidden); assert.equal(document.activeElement, outside);
    outside.remove();
});
test('mode switch and multiple ranges disable panels, standalone command preserves body', () => {
    const { view, controller, mode } = editor('正文');
    select(view, 2, 2); controller.run('insert-todo'); assert.equal(text(view), '正文\n- [ ] ');
    select(view, 0, view.state.doc.length); type(view, ''); type(view, '/');
    assert(controller.commands.isVisible());
    view.dispatch({ effects: mode.reconfigure([]) }); assert(!controller.commands.isVisible());
    type(view, '复选框'); assert(!controller.commands.isVisible());
    view.dispatch({ effects: mode.reconfigure(editorLivePreviewField), selection: EditorSelection.create([EditorSelection.range(0, 1), EditorSelection.cursor(3)]) });
    assert(!controller.commands.isVisible()); assert(!controller.selection.isVisible());
    controller.run('insert-todo'); assert.equal(text(view), '/复选框');
});
test('existing Markdown links edit destination and cancellation never edits or adds undo', () => {
    const { view, controller } = editor('[内容](https://old.example)'); select(view, 1, 3);
    const button = controller.selection.menu.querySelector('[aria-label="链接"]'); assert(!button.disabled); button.click();
    assert.equal(modals.at(-1).contentEl.querySelector('input').value, 'https://old.example');
    submit('https://new.example'); assert.equal(text(view), '[内容](https://new.example)');
    assert(undo(view)); assert.equal(text(view), '[内容](https://old.example)');
    select(view, 1, 3); controller.selection.menu.querySelector('[aria-label="链接"]').click(); modals.at(-1).close();
    assert.equal(text(view), '[内容](https://old.example)'); assert.equal(undo(view), false);
});

test('single-line selections in multiline paragraphs support all formatting actions and preserve the other lines', () => {
    const source = 'Omnivore is a complete, open source solution.  \nWe built Omnivore to read more.';
    const from = source.indexOf('complete'), to = from + 'complete'.length;
    const { view, controller } = editor(source);
    const menu = controller.selection.menu;
    for (const [label, wrapped] of [
        ['高亮', '==complete=='], ['加粗', '**complete**'], ['斜体', '*complete*'], ['下划线', '<u>complete</u>'],
        ['删除线', '~~complete~~'], ['行内代码', '`complete`'], ['行内公式', '$complete$'],
        ['链接', '[complete](https://example.com)'],
    ]) {
        select(view, from, to);
        const button = menu.querySelector(`[aria-label="${label}"]`);
        assert(button && !button.disabled, label);
        assert(!button.hasAttribute('title'), label);
        button.click();
        if (label === '链接') submit('https://example.com');
        assert.equal(text(view), source.slice(0, from) + wrapped + source.slice(to), label);
        assert.equal(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to), 'complete', label);
        assert(undo(view), label);
        assert.equal(text(view), source, label);
        assert.equal(view.state.selection.main.from, from);
        assert.equal(view.state.selection.main.to, to);
    }

    select(view, from, source.indexOf('built') + 5);
    const formats = [...menu.querySelectorAll('.ta-format-button')];
    assert.equal(formats.length, 8);
    assert(formats.every(button => button.disabled && !button.hasAttribute('title')));
    assert.equal(formats[1].getAttribute('aria-label'), '加粗（此选区暂不支持）');
});
test('bookmark cancellation and stale async document never mutate either file; valid original target commits atomically', async () => {
    const { view, controller } = editor('/bookmark'); select(view, 9, 9);
    controller.trigger = { from: 0, to: 9, query: 'bookmark' }; controller.run('bookmark', true);
    modals.at(-1).close(); assert.equal(text(view), '/bookmark'); assert.equal(undo(view), false);
    controller.trigger = { from: 0, to: 9, query: 'bookmark' }; controller.run('bookmark', true); submit('https://example.com');
    view.dispatch({ effects: infoEffect.of({ file: { path: 'other.md' }, editor: {} }) });
    requests.shift()('<title>合成标题</title>'); await new Promise(resolve => setImmediate(resolve));
    assert.equal(text(view), '/bookmark'); assert(notices.some(n => n.includes('未写入')));
    controller.trigger = { from: 0, to: 9, query: 'bookmark' }; controller.run('bookmark', true); submit('https://example.com/news/post');
    requests.shift()('<title>合成标题</title><meta property="og:image" content="/cover.png"><link rel="icon" href="../favicon.ico">');
    await new Promise(resolve => setImmediate(resolve));
    assert(text(view).includes('title:合成标题')); assert(!text(view).includes('/bookmark'));
    assert(text(view).includes('coverImg:https://example.com/cover.png'));
    assert(text(view).includes('logo:https://example.com/favicon.ico'));
    assert(undo(view)); assert.equal(text(view), '/bookmark');
});

test('delayed bookmark insertion never steals focus from the other split', async () => {
    for (const entry of ['slash', 'plus']) {
        const a = editor('目标', { enableBlockControls: entry === 'plus' }), b = editor('另一个文件');
        b.view.dispatch({ effects: infoEffect.of({ file: { path: 'other.md' }, editor: {} }) });
        a.view.focus();
        if (entry === 'slash') {
            select(a.view, 2, 2);
            type(a.view, '/');
            type(a.view, '书签');
            press(a.view, 'Enter');
        } else {
            hoverLine(a.view, 1);
            a.controller.blockHandle.button.click();
            a.controller.commands.menu.querySelector('[aria-label="在下方插入网页书签"]').click();
        }
        const original = text(a.view);
        submit('https://example.com');
        b.view.focus();
        type(b.view, '输入');
        requests.shift()('<title>标题</title>');
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(document.activeElement, b.view.contentDOM);
        assert.equal(text(b.view), '输入另一个文件');
        assert.equal(b.view.state.selection.main.head, 2);
        assert(text(a.view).includes('title:标题'));
        assert(undo(a.view));
        assert.equal(text(a.view), original);
    }
});

test('a failed metadata request still inserts a usable URL-only bookmark in one undo step', async t => {
    t.mock.method(obsidian, 'request', async () => { throw new Error('offline'); });
    t.mock.method(console, 'warn', () => {});
    const { view, controller } = editor('/bookmark');
    select(view, 9, 9);
    controller.trigger = { from: 0, to: 9, query: 'bookmark' };
    controller.run('bookmark', true);
    submit('https://example.com');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(text(view).trimEnd(), '```link-bookmark\nurl:https://example.com\n```');
    assert(undo(view));
    assert.equal(text(view), '/bookmark');
    assert.equal(view.state.selection.main.head, 9);
});
test('link dialog rejects executable protocols and accepts ordinary relative and web links', () => {
    for (const url of ['javascript:alert(1)', 'data:text/html,evil', 'a\nb', 'https://x/a(b)']) assert.equal(validLink(url), false);
    for (const url of ['https://example.com/path', '#heading', 'note.md', 'mailto:person@example.com', 'obsidian://open?vault=Notes']) assert.equal(validLink(url), true);
    assert.equal(validLink('note.md', true), false);
});

test('saved bookmarks keep the original text, navigation target and preview images', t => {
    const open = t.mock.method(window, 'open', () => {});
    // Field order and syntax written by 0.2.7 and 0.3.2.
    const source = [
        'url:https://example.com/articles/one?ref=a:b#intro',
        'title:原有书签',
        'description:正文:含冒号',
        'coverImg:https://images.example.com/cover.png',
        'logo:https://example.com/favicon.ico',
        '',
    ].join('\r\n');
    const card = generateBookMark(source, document);
    assert.equal(card.querySelector('.ta-bookmark-title').textContent, '原有书签');
    assert.equal(card.querySelector('.ta-bookmark-description').textContent, '正文:含冒号');
    const url = 'https://example.com/articles/one?ref=a:b#intro';
    assert.equal(card.querySelector('.ta-bookmark-url-text').textContent, url);
    assert.deepEqual(Array.from(card.querySelectorAll('img'), image => image.src), [
        'https://example.com/favicon.ico',
        'https://images.example.com/cover.png',
    ]);
    card.click();
    assert.deepEqual(open.mock.calls[0].arguments, [url, '_blank', 'noopener,noreferrer']);
    const minimal = generateBookMark('url:http://example.com', document);
    assert.equal(minimal.querySelectorAll('img').length, 0);
    assert.equal(minimal.querySelector('.ta-bookmark-url-text').textContent, 'http://example.com');
});

test('bookmarks resolve relative previews and keep inline image data in an image element', () => {
    const embedded = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    const card = generateBookMark('url:https://example.com/news/post\nlogo:' + embedded + '\ncoverImg:../cover.png', document);
    assert.deepEqual(Array.from(card.querySelectorAll('img'), image => image.src), [
        embedded,
        'https://example.com/cover.png',
    ]);
    const relative = generateBookMark('url:http://example.com/news/post\nlogo:/favicon.ico\ncoverImg://cdn.example.com/cover.png', document);
    assert.deepEqual(Array.from(relative.querySelectorAll('img'), image => image.src), [
        'http://example.com/favicon.ico',
        'http://cdn.example.com/cover.png',
    ]);
});

test('invalid bookmark destinations stay readable and image errors only remove the affected preview', t => {
    const open = t.mock.method(window, 'open', () => {});
    for (const url of ['', 'mailto:person@example.com', 'https://']) {
        const card = generateBookMark('title:旧笔记\nurl:' + url + '\nlogo:./icon.png', document);
        assert.equal(card.querySelector('.ta-bookmark-title').textContent, '旧笔记');
        assert.equal(card.querySelector('.ta-bookmark-url-text').textContent, url);
        assert.equal(card.querySelector('img'), null);
        card.click();
    }
    assert.equal(open.mock.callCount(), 0);
    const card = generateBookMark('url:https://example.com\nlogo:file:///icon.png\ncoverImg:https://example.com/cover.png', document);
    assert.equal(card.querySelector('.ta-bookmark-url-logo'), null);
    card.querySelector('.ta-bookmark-cover img').dispatchEvent(new dom.window.Event('error'));
    assert.equal(card.querySelector('.ta-bookmark-cover'), null);
    card.click();
    assert.equal(open.mock.callCount(), 1);
});

test('public command IDs and editor arguments remain compatible across menu and keyboard entry points', () => {
    const registered = new Map(), calls = [];
    const host = { addCommand: command => { assert(!registered.has(command.id)); registered.set(command.id, command); }, executeInsert: (editor, id) => calls.push({ editor, id }), executeConvert() {}, executeUnderline() {} };
    load('src/util/cmd-generate').loadCommands.call(host);
    assert.equal(registered.size, 33);
    const originalEditor = {};
    for (const [id, key] of [['insert-todo','insert-todo'], ['insert-codeblock','insert-code'], ['insert-mathblock','insert-math'], ['insert-bookmark','bookmark']]) {
        registered.get(id).editorCallback(originalEditor);
        assert.deepEqual(calls.pop(), { editor: originalEditor, id: key });
    }
    assert(registered.has('todo-list')); assert(registered.has('underline'));
});

test('production extension outranks host keymaps while a closed menu leaves Enter to the editor', () => {
    const { view } = editor();
    type(view, '/'); type(view, 'checkbox');
    assert(press(view, 'Enter').defaultPrevented);
    assert.equal(text(view), '- [ ] ');
    // With the menu closed, the same key belongs to the normal editor keymap.
    press(view, 'Enter');
    assert.equal(text(view), '- [ ] \n');
});

test('restored format buttons keep focus and selection, show active state, toggle and undo independently', () => {
    for (const [label, source, wrapped] of [
        ['下划线', '前文 目标 后文', '前文 <u>目标</u> 后文'],
        ['行内公式', String.raw`前文 \frac{a}{b} 后文`, String.raw`前文 $\frac{a}{b}$ 后文`],
    ]) {
        const { view, controller } = editor(source);
        const end = source.lastIndexOf(' 后文');
        select(view, 3, end);
        const button = () => controller.selection.menu.querySelector(`[aria-label="${label}"]`);
        assert.equal(button().disabled, false);
        assert.equal(button().getAttribute('aria-pressed'), 'false');
        const mouse = new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true });
        button().dispatchEvent(mouse); assert(mouse.defaultPrevented);
        button().click();
        assert.equal(text(view), wrapped);
        assert.equal(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to), source.slice(3, end));
        assert.equal(document.activeElement, view.contentDOM);
        assert.equal(button().getAttribute('aria-pressed'), 'true');
        assert.equal(button().disabled, false);
        button().click(); assert.equal(text(view), source);
        assert.equal(button().getAttribute('aria-pressed'), 'false');
        assert(undo(view)); assert.equal(text(view), wrapped);
        assert(undo(view)); assert.equal(text(view), source);
        assert.equal(view.state.selection.main.from, 3); assert.equal(view.state.selection.main.to, end);
        assert(redo(view)); assert.equal(text(view), wrapped);
    }
});

test('restored buttons are disabled for partial formatted selections and do not write into another editor', () => {
    const a = editor('前文 $x+y$ 后文'), b = editor('另一个笔记');
    a.view.focus(); select(a.view, 4, 5);
    const math = a.controller.selection.menu.querySelector('[aria-label="行内公式（此选区暂不支持）"]');
    assert.equal(math.getAttribute('aria-pressed'), 'true'); assert(math.disabled);
    math.click(); assert.equal(text(a.view), '前文 $x+y$ 后文');
    select(a.view, 4, 7);
    a.controller.selection.menu.querySelector('[aria-label="行内公式"]').click();
    assert.equal(text(a.view), '前文 x+y 后文');
    assert.equal(text(b.view), '另一个笔记');
});

test('English host locale renders English menus, formatting buttons, dialogs and command names', t => {
    const getLanguage = obsidian.getLanguage;
    obsidian.getLanguage = () => 'en-US';
    t.after(() => { obsidian.getLanguage = getLanguage; });

    const { view, controller } = editor();
    type(view, '/');
    assert.equal(controller.commands.menu.getAttribute('aria-label'), 'Insert or convert');
    type(view, '不存在的命令');
    assert.equal(controller.commands.menu.querySelector('.ta-empty').textContent,
        'No matches. Keep typing or press Backspace to try again.');
    view.dispatch({ changes: { from: 1, to: view.state.doc.length }, selection: { anchor: 1 } });
    type(view, '复选框');
    assert(controller.commands.menu.querySelector('[aria-label="Insert To-do List"]'));
    press(view, 'Enter');
    assert.equal(text(view), '- [ ] ');

    const content = editor('Example text');
    select(content.view, 0, 7);
    const toolbar = content.controller.selection;
    assert.equal(toolbar.menu.getAttribute('aria-label'), 'Selection formatting');
    assert(toolbar.menu.querySelector('[aria-label="Underline"]'));
    assert(toolbar.menu.querySelector('[aria-label="Inline math"]'));
    assert(toolbar.submenu.querySelector('[aria-label="Heading 1"]'));
    toolbar.menu.querySelector('[aria-label="Link"]').click();
    const modal = modals.at(-1);
    assert.equal(modal.contentEl.querySelector('h2').textContent, 'Add link');
    assert.equal(modal.contentEl.querySelector('button').textContent, 'Save');
    submit('not a valid URL');
    assert.equal(notices.at(-1), 'Enter a valid link address.');
    modal.close();

    const registered = new Map();
    load('src/util/cmd-generate').loadCommands.call({ addCommand: cmd => registered.set(cmd.id, cmd.name) });
    assert.equal(registered.get('insert-todo'), 'To-do List');
    assert.equal(registered.get('todo-list'), 'Convert to To-do List');
    assert.equal(registered.get('underline'), 'Underline / Cancel underline');
    const { insertEdit } = load('src/editor/commands');
    assert(insertEdit('', 0, 0, 'insert-table').insert.startsWith('| Column 1 | Column 2 |'));
});

test('Obsidian language preference takes precedence, with English fallback and legacy storage support', t => {
    const getLanguage = obsidian.getLanguage;
    const originalStorage = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', { configurable: true, value: { getItem: key => key === 'language' ? 'zh' : null } });
    t.after(() => {
        obsidian.getLanguage = getLanguage;
        Object.defineProperty(window, 'localStorage', originalStorage);
    });
    const { t: translate, commandLabel } = load('src/i18n');
    obsidian.getLanguage = () => 'en';
    assert.equal(commandLabel('insert-todo-callout'), 'Todo Callout');
    obsidian.getLanguage = () => 'nl';
    assert.equal(translate('commandsMenu'), 'Commands Menu');
    obsidian.getLanguage = () => 'zh-CN';
    assert.equal(translate('commandsMenu'), '命令菜单');
    assert.equal(commandLabel('insert-todo-callout'), '待办提示块');
    delete obsidian.getLanguage;
    assert.equal(translate('commandsMenu'), '命令菜单');
    Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new Error('Storage unavailable'); } });
    assert.equal(translate('commandsMenu'), 'Commands Menu');
});

test('French Canadian inherits French in the editor and localized search keeps the configured order', t => {
    const getLanguage = obsidian.getLanguage;
    obsidian.getLanguage = () => 'fr-CA';
    t.after(() => { obsidian.getLanguage = getLanguage; });

    const { view, controller, settings } = editor();
    Object.assign(settings, normalizeCommandOrder({
        ...settings,
        commandOrder: ['insert-todo-callout', 'insert-todo', ...settings.commandOrder],
    }));
    controller.refresh();
    type(view, '/');
    const menu = controller.commands.menu;
    assert.equal(menu.getAttribute('aria-label'), 'Insérer ou convertir');
    assert(!menu.textContent.includes('Encadré de tâches'));
    type(view, 'tâches');
    assert.deepEqual([...menu.querySelectorAll('.ta-command-row')].map(row => row.getAttribute('aria-label')), [
        'Insérer Encadré de tâches', 'Insérer Liste de tâches',
    ]);
    press(view, 'ArrowDown');
    press(view, 'Enter');
    assert.equal(text(view), '- [ ] ');

    const note = editor('Exemple');
    select(note.view, 0, 7);
    assert(note.controller.selection.menu.querySelector('[aria-label="Soulignement"]'));
    assert(note.controller.selection.menu.querySelector('[aria-label="Formule en ligne"]'));
});

test('configured languages resolve regional aliases and keep interpolation keys intact', () => {
    const { resolveLocale, locales, defaultLocale } = load('src/i18n/locales');
    const { commandLabel } = load('src/i18n');
    for (const [host, expected, table] of [
        ['en-GB', 'en', 'Table'], ['de-AT', 'de', 'Tabelle'], ['es-MX', 'es', 'Tabla'],
        ['fr-CA', 'fr', 'Tableau'], ['it-IT', 'it', 'Tabella'], ['ja-JP', 'ja', '表'],
        ['ko-KR', 'ko', '표'], ['pt_BR', 'pt-BR', 'Tabela'], ['pt-PT', 'pt-BR', 'Tabela'],
        ['ru-RU', 'ru', 'Таблица'], [' zh_Hans_CN ', 'zh', '表格'],
        ['zh-Hant-HK', 'zh-TW', '表格'], ['zh-HK', 'zh-TW', '表格'], ['no-NO', 'en', 'Table'],
    ]) {
        const locale = resolveLocale(host);
        assert.equal(locale.id, expected, host);
        assert.equal(commandLabel('insert-table', locale), table, host);
    }
    assert.equal(resolveLocale('zh-TW').messages.save, '儲存');
    assert.equal(resolveLocale('zh-CN').messages.save, '保存');
    for (const locale of locales) {
        for (const [key, english] of Object.entries(defaultLocale.messages)) {
            const variables = value => [...value.matchAll(/\{\w+\}/g)].map(match => match[0]).sort();
            assert(locale.messages[key]?.trim(), `${locale.id}: ${key} is empty`);
            assert.deepEqual(variables(locale.messages[key]), variables(english), `${locale.id}: ${key}`);
        }
    }
});

test('grip arrows cannot enter properties, equations or comments and keep IDs with their owner', () => {
    const move = (source, line, key, expected) => {
        const { view, controller } = editor(source, { enableBlockControls: true });
        hoverLine(view, line);
        const grip = controller.blockHandle.grip;
        assert(!grip.hidden, source);
        grip.focus();
        const event = new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        grip.dispatchEvent(event);
        assert(event.defaultPrevented);
        assert.equal(text(view), expected ?? source);
        if (expected) {
            assert(undo(view));
            assert.equal(text(view), source);
            assert(redo(view));
            assert.equal(text(view), expected);
        } else assert(!undo(view));
    };
    for (const region of ['---\ntitle: A\n---', '---\n---', '%%\n秘密\n\n续行\n%%', '$$\nx\n\ny\n$$']) {
        move(region + '\n\nBody', region.split('\n').length + 2, 'ArrowUp');
    }
    move('第一段\n\n%%\n注释\n\n尾注\n%%', 1, 'ArrowDown');
    const referenced = '> 引用\n\n^q-1', next = '其他';
    move(referenced + '\n\n' + next, 1, 'ArrowDown', next + '\n\n' + referenced);
    move(referenced + '\n\n' + next, 5, 'ArrowUp', next + '\n\n' + referenced);
    const { view, controller } = editor('正文\n%%\n\n秘密\n\n%%\n\n公开', { enableBlockControls: true });
    hoverLine(view, 1);
    assert(controller.blockHandle.button.hidden);
    assert(controller.blockHandle.grip.hidden);
});

test('plus insertion preserves the referenced quote and its ID across undo and redo', () => {
    const quote = '> 引用\n\n^q-1', source = quote + '\n\n其他';
    const { view, controller } = editor(source, { enableBlockControls: true });
    hoverLine(view, 1);
    controller.blockHandle.button.click();
    controller.commands.menu.querySelector('[aria-label="在下方插入笔记提示块"]').click();
    const result = quote + '\n\n> [!NOTE]\n> \n\n其他';
    assert.equal(text(view), result);
    assert(undo(view));
    assert.equal(text(view), source);
    assert(redo(view));
    assert.equal(text(view), result);
});
