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
function element(tag, options = {}) {
    const el = document.createElement(tag);
    if (options.cls) el.className = options.cls;
    if (options.text) el.textContent = options.text;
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
const notices = [], modals = [], requests = [];
class Modal {
    constructor() { this.contentEl = document.createElement('div'); }
    open() { modals.push(this); this.onOpen(); }
    close() { this.onClose(); }
}
class Setting {
    constructor(el) { this.el = el; }
    setName() { return this; }
    addText(fn) {
        const inputEl = this.el.createEl('input');
        const text = { inputEl, setValue(v) { inputEl.value = v; return text; }, onChange(cb) { inputEl.addEventListener('input', () => cb(inputEl.value)); return text; } };
        fn(text); return this;
    }
    addButton(fn) {
        const el = this.el.createEl('button');
        const b = { setButtonText(v) { el.textContent = v; return b; }, setCta() { return b; }, onClick(cb) { el.onclick = cb; return b; } };
        fn(b); return this;
    }
}
const obsidian = { getLanguage: () => 'zh', editorInfoField, editorViewField: editorInfoField, editorLivePreviewField, Modal, Setting, Notice: class { constructor(text) { notices.push(text); } }, setIcon() {}, request: () => new Promise(resolve => requests.push(resolve)) };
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
const { validLink } = load('src/components/link-input-modal');
const controllers = [];
function editor(doc = '') {
    const mode = new Compartment(), instances = new Set();
    const settings = { nonEmptyLineDisabled: false, disableSelectionMenu: false, ...normalizeCommandOrder({}) };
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
test.afterEach(() => { while (controllers.length) controllers.pop().destroy(); });

test('typing focus, no-results recovery, IME Enter, explicit range and Escape do not swallow input', () => {
    const { view, controller } = editor();
    type(view, '/'); type(view, 'nonesuch');
    assert(controller.commands.isVisible()); assert(controller.commands.menu.textContent.includes('没有匹配项'));
    assert.equal(document.activeElement, view.contentDOM);
    view.dispatch({ changes: { from: 1, to: view.state.doc.length }, selection: { anchor: 1 } }); type(view, '复选框');
    assert(controller.commands.menu.textContent.includes('插入待办'));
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

test('a slash-only heading inserts after adjacent lines or a task by keyboard or mouse', () => {
    for (const activate of ['keyboard', 'mouse']) {
        for (const before of ['/\n/\n', '- [x] 已完成\n']) {
            const { view, controller } = editor(before);
            select(view, before.length, before.length);
            type(view, '/'); type(view, 'h4');
            const item = controller.commands.menu.querySelector('.ta-command-row');
            assert.equal(item.title, '插入标题 4');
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

test('heading insertion works after a multiline paragraph while conversion stays disabled', () => {
    const before = '上一行\n正文 ';
    const { view, controller } = editor(before);
    select(view, before.length, before.length);
    type(view, '/'); type(view, 'h4');
    const [insert, convert] = controller.commands.menu.querySelectorAll('.ta-command-row');
    assert.equal(insert.title, '在下方插入标题 4');
    assert.equal(insert.getAttribute('aria-disabled'), 'false');
    assert.equal(convert.getAttribute('aria-disabled'), 'true');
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

test('nonempty lines show conversion only while searching', () => {
    const before = '保留正文 ';
    const { view, controller } = editor(before);
    const menu = controller.commands.menu;
    const titles = () => [...menu.querySelectorAll('.ta-command-label')].map(row => row.textContent);
    select(view, before.length, before.length);
    type(view, '/');
    const initial = titles();
    assert(initial.includes('在下方插入标题 4'));
    assert(!initial.some(title => title.startsWith('转换为')));

    type(view, 'h4');
    assert.deepEqual(titles(), ['在下方插入标题 4', '转换为标题 4']);
    view.dispatch({ changes: { from: before.length + 1, to: view.state.doc.length }, selection: { anchor: before.length + 1 } });
    assert.deepEqual(titles(), initial);
});

test('slash at the end of a numbered item inserts past a following slash in its body', () => {
    const first = '2. 合成外层后项';
    const tail = '\n/tod\n\n## 子段转换';
    const { view, controller } = editor(first + tail);
    select(view, first.length, first.length);
    type(view, '/'); type(view, 'h4');
    assert.equal(controller.commands.menu.querySelector('[aria-selected="true"]').title, '在下方插入标题 4');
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
        assert.equal(insert.title, '在下方插入待办');
        assert.equal(convert.title, '转换为待办');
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
    Object.assign(settings, normalizeCommandOrder({
        ...settings,
        commandOrder: ['insert-todo', ...settings.commandOrder.filter(id => id !== 'insert-todo')],
    }));
    controller.refresh();
    // A hidden element has no scroll box. Model that in jsdom while keeping its stored offset.
    let scrollTop = 0;
    Object.defineProperty(menu, 'scrollTop', {
        get: () => menu.hidden ? 0 : scrollTop,
        set: value => { if (!menu.hidden) scrollTop = value; },
    });
    const assertFirstSelected = () => {
        assert(!menu.hidden);
        assert(menu.firstElementChild);
        assert.deepEqual([...menu.querySelectorAll('[aria-selected="true"]')], [menu.firstElementChild]);
        assert.equal(menu.scrollTop, 0);
        assert.equal(document.activeElement, view.contentDOM);
    };

    type(view, '/');
    assertFirstSelected();
    press(view, 'ArrowDown');
    assert.equal(menu.children[1].getAttribute('aria-selected'), 'true');
    menu.scrollTop = 250;
    type(view, 'heading');
    assertFirstSelected();
    assert(menu.firstElementChild.textContent.includes('标题 1'));

    menu.scrollTop = 150;
    press(view, 'Escape');
    assert(menu.hidden);
    press(view, 'Enter');
    press(view, 'Enter');
    type(view, '/');
    assertFirstSelected();
    assert(menu.firstElementChild.textContent.includes('待办'));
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
    const { view, controller } = editor('  - 选中文字'); select(view, 4, 8);
    const toolbar = controller.selection;
    toolbar.menu.querySelector('.ta-block-button').click();
    assert(toolbar.submenu.querySelector('[aria-label="标题 1"]').disabled);
    assert.equal(document.activeElement.getAttribute('aria-label'), '项目符号列表');
    document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    assert.equal(document.activeElement.getAttribute('aria-label'), '待办事项');
    document.activeElement.click();
    assert.equal(text(view), '  - [ ] 选中文字');
    toolbar.menu.querySelector('.ta-block-button').click();
    assert.equal(toolbar.submenu.querySelector('[aria-checked="true"]').getAttribute('aria-label'), '待办事项');
    assert(press(view, 'Escape').defaultPrevented); assert(toolbar.submenu.hidden); assert(toolbar.isVisible());
    assert(press(view, 'Escape').defaultPrevented); assert(!toolbar.isVisible());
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
test('bookmark cancellation and stale async document never mutate either file; valid original target commits atomically', async () => {
    const { view, controller } = editor('/bookmark'); select(view, 9, 9);
    controller.trigger = { from: 0, to: 9, query: 'bookmark' }; controller.run('bookmark', true);
    modals.at(-1).close(); assert.equal(text(view), '/bookmark'); assert.equal(undo(view), false);
    controller.trigger = { from: 0, to: 9, query: 'bookmark' }; controller.run('bookmark', true); submit('https://example.com');
    view.dispatch({ effects: infoEffect.of({ file: { path: 'other.md' }, editor: {} }) });
    requests.shift()('<title>合成标题</title>'); await new Promise(resolve => setImmediate(resolve));
    assert.equal(text(view), '/bookmark'); assert(notices.some(n => n.includes('未写入')));
    controller.trigger = { from: 0, to: 9, query: 'bookmark' }; controller.run('bookmark', true); submit('https://example.com');
    requests.shift()('<title>合成标题</title>'); await new Promise(resolve => setImmediate(resolve));
    assert(text(view).includes('title:合成标题')); assert(!text(view).includes('/bookmark'));
    assert(undo(view)); assert.equal(text(view), '/bookmark');
});
test('link dialog rejects executable protocols and accepts ordinary relative and web links', () => {
    for (const url of ['javascript:alert(1)', 'data:text/html,evil', 'a\nb', 'https://x/a(b)']) assert.equal(validLink(url), false);
    for (const url of ['https://example.com/path', '#heading', 'note.md', 'mailto:person@example.com']) assert.equal(validLink(url), true);
    assert.equal(validLink('note.md', true), false);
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
    const math = a.controller.selection.menu.querySelector('[aria-label="行内公式"]');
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
    assert(controller.commands.menu.textContent.includes('Insert To-do List'));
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
    const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => key === 'language' ? 'zh' : null } });
    t.after(() => {
        obsidian.getLanguage = getLanguage;
        if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
        else delete globalThis.localStorage;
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
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('Storage unavailable'); } });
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
    assert.deepEqual([...menu.querySelectorAll('.ta-command-row')].map(row => row.title), [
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
