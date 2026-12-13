const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { EditorState, Transaction } = require('@codemirror/state');
const { history, undo, redo, isolateHistory } = require('@codemirror/commands');
function load(file) {
    const full = path.resolve(__dirname, '..', file.endsWith('.ts') ? file : file + '.ts');
    const m = { exports: {} };
    const js = ts.transpileModule(fs.readFileSync(full, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018, esModuleInterop: true } }).outputText;
    new Function('require', 'module', 'exports', js)(id => id === 'obsidian' ? { getLanguage: () => 'en' } : id.startsWith('.') ? load(path.resolve(path.dirname(full), id)) : require(id), m, m.exports);
    return m.exports;
}
const md = load('src/editor/markdown');
const { bookmarkTemplate, insertBlockEdit, insertEdit } = load('src/editor/commands');
const { searchCommands } = load('src/editor/search');
const { HEADING_MENU, CMD_CONFIG } = load('src/constants');
function apply(text, edit) { assert(edit, 'expected supported edit'); return text.slice(0, edit.from) + edit.insert + text.slice(edit.to); }

test('numbered moves preserve code, children and lazy continuations across digit widths', () => {
    for (const [source, expected] of [
        ['9. a\n10. b\n\n        code\n11. c', '9. b\n\n       code\n10. a\n11. c'],
        ['9. a\n   - x\n     - y\n10. b\n    - z\n11. c', '9. b\n   - z\n10. a\n    - x\n      - y\n11. c'],
        ['- P\n\n  9. a\n     - x\n  10. b\n\n          code\n  11. c', '- P\n\n  9. b\n\n         code\n  10. a\n      - x\n  11. c'],
        ['9. a\n lazy\n10. b\n11. c', '9. b\n10. a\n lazy\n11. c'],
        ['9.\ta\n\t- x\n10.\tb\n\t- y\n11. c', '9.\tb\n\t- y\n10.\ta\n\t- x\n11. c'],
    ]) {
        const a = md.blockInsertTarget(source, source.indexOf('a')).retained;
        const c = md.blockInsertTarget(source, source.indexOf('11. c')).retained;
        assert.equal(apply(source, md.moveBlockEdit(source, a, c, 'before')), expected);
    }
});

test('renumbering changes only structural indentation, keeping literal code tabs intact', () => {
    const source = '9. a\n   ```\n   \tfoo\n   ```\n10. b\n\n\t\tcode\n11. c';
    const list = md.tree(source).topNode.firstChild;
    const result = apply(source, md.moveBlockEdit(source, list.firstChild.nextSibling, list.firstChild, 'before'));
    assert.equal(result, '9. b\n\n       code\n10. a\n    ```\n    \tfoo\n    ```\n11. c');
    const code = [];
    md.tree(result).iterate({ enter(node) {
        if (node.name === 'CodeText') code.push(result.slice(node.from, node.to));
    } });
    assert.deepEqual(code, ['code', '\tfoo']);

    // A tab spanning the list boundary cannot reliably be split into padding and code.
    const ambiguous = '9. a\n   ```\n\tfoo\n   ```\n10. b';
    const parent = md.tree(ambiguous).topNode.firstChild;
    assert.equal(md.moveBlockEdit(ambiguous, parent.firstChild, parent.lastChild, 'after'), null);
});

test('block insertion appends after the complete hovered block at its Markdown level', () => {
    for (const [source, line, command, expected] of [
        ['', '', 'insert-todo', '- [ ] '],
        ['正文\n第二行\n\n下文', '第二行', 'insert-heading2', '正文\n第二行\n## \n\n下文'],
        ['- 父\n  - 子\n    续行\n  - 同级\n- 外', '  - 子', 'insert-todo', '- 父\n  - 子\n    续行\n  - [ ] \n  - 同级\n- 外'],
        ['- 父\n  - 子\n- 外', '- 父', 'insert-heading2', '- 父\n  - 子\n## \n- 外'],
        ['> 引用\n> 续行\n\n尾部', '> 续行', 'insert-heading2', '> 引用\n> 续行\n## \n\n尾部'],
        ['> 引用', '> 引用', 'insert-quote', '> 引用\n\n> '],
    ]) {
        const target = md.blockInsertTarget(source, source.indexOf(line));
        assert(target, line);
        assert.equal(apply(source, insertBlockEdit(source, target, command)), expected);
    }
});

test('block insertion skips protected structures and preserves automatic numbering for existing items', () => {
    for (const [source, line] of [
        ['---\na: b\n---\n\n正文', 'a: b'],
        ['```\n示例\n```', '示例'],
        ['$$\nx+y\n$$', 'x+y'],
        ['| A |\n|---|\n| B |', '| B |'],
    ]) assert.equal(md.blockInsertTarget(source, source.indexOf(line)), null);
    const source = '1. 第一项\n1. 仍应自动编号';
    const target = md.blockInsertTarget(source, 0);
    assert(target);
    assert.equal(insertBlockEdit(source, target, 'insert-todo'), null);
    assert.equal(apply(source, insertBlockEdit(source, target, 'insert-numberList')), '1. 第一项\n1. \n1. 仍应自动编号');
});

test('a blank between sibling items inserts in place, at the same level, without becoming draggable', () => {
    for (const [before, after, marker] of [
        ['- [ ] 甲\n- [ ] 乙', '- [ ] ', '- [ ] '],
        ['- [ ] 甲\n- [ ] 乙', '\n- [ ] ', '- [ ] '],
        ['- [ ] 甲\n- [ ] 乙\n', '- [ ] ', '- [ ] '],
        ['- 父\n  - [x] 一\n    续文', '  - [ ] 二\n- 外', '  - [ ] '],
        ['- 父\n  - 子', '- 下一项', '- [ ] '],
        ['- 父\n\t* 甲', '\t* 乙', '\t* [ ] '],
        [' - 甲', ' - 乙', ' - [ ] '],
        ['+ 甲', '+ 乙\n\n^all', '+ [ ] '],
    ]) {
        const source = before + '\n\n' + after, pos = before.length + 1;
        const target = md.blockInsertTarget(source, pos);
        assert(target && !target.retained && !target.before, source);
        const slash = before + '\n/复选框\n' + after;
        const trigger = md.slashTrigger(slash, pos + 4, true);
        assert(trigger);
        for (const [text, edit] of [
            [source, insertBlockEdit(source, target, 'insert-todo')],
            [source, insertEdit(source, pos, pos, 'insert-todo')],
            [slash, insertEdit(slash, trigger.from, trigger.to, 'insert-todo', trigger)],
        ]) {
            assert.equal(apply(text, edit), before + '\n' + marker + '\n' + after);
            assert.equal(edit.head, pos + marker.length);
        }
    }
});

test('list gaps protect references, numbering, and the item following a display equation', () => {
    for (const [source, allowed, expected] of [
        ['1. 甲\n\n1. 乙', 'insert-numberList', '1. '],
        ['1) 甲\n\n1) 乙', 'insert-numberList', '1) '],
        ['* 甲\n\n* 乙\n\n^list', 'insert-todo', '* [ ] '],
        ['- 甲\n\n\n- 乙\n\n^list', 'insert-todo', '- [ ] '],
    ]) {
        const pos = source.lastIndexOf('\n\n', source.indexOf('乙')) + 1;
        const target = md.blockInsertTarget(source, pos);
        assert(target && !target.retained);
        assert.equal(insertBlockEdit(source, target, allowed).insert, expected);
        assert.equal(insertBlockEdit(source, target, 'insert-heading2'), null);
        const slash = source.slice(0, pos) + '/q' + source.slice(pos);
        const trigger = md.slashTrigger(slash, pos + 2, false);
        assert(trigger);
        assert.equal(insertEdit(slash, pos, pos + 2, 'insert-quote', trigger), null);
        assert.equal(insertEdit(slash, pos, pos + 2, allowed, trigger).insert, expected);
    }
    for (const [first, last] of [['- 甲', '- '], ['1. 甲', '2. 乙']]) {
        const source = first + '\n\n\n' + last;
        const target = md.blockInsertTarget(source, first.length + 2);
        const edit = insertBlockEdit(source, target, 'insert-math');
        assert.equal(apply(source, edit), first + '\n\n$$\n\n$$\n\n' + last);
    }
});

test('a blank within a single item or a protected region cannot use sibling insertion', () => {
    for (const source of ['- 父\n\n  - 子', '- 父\n\n  续文', '- 甲\n\n - 乙',
        '---\n- 甲\n\n- 乙\n---', '%%\n- 甲\n\n- 乙\n%%', '$$\n- 甲\n\n- 乙\n$$',
        '~~~\n- 甲\n\n- 乙\n~~~', '- 甲\n\n^list']) {
        assert.equal(md.blockInsertTarget(source, source.indexOf('\n\n') + 1), null, source);
    }
});

test('moves whole paragraphs, quotes and list items, keeping their existing Markdown and children', () => {
    for (const [source, origin, hovered, side, expected] of [
        ['甲  \n甲续行\n\n## 标题\n乙', '甲续行', '乙', 'after', '## 标题\n\n乙\n\n甲  \n甲续行'],
        ['> 第一行\n> 第二行\n\n正文', '第二行', '正文', 'after', '正文\n\n> 第一行\n> 第二行'],
        ['段落\n\n- 父\n  - 子\n- 邻', '段落', '  - 子', 'after', '- 父\n  - 子\n- 邻\n\n段落'],
        ['- 父\n  - 子\n- 邻\n  - 邻子', '- 父', '- 邻', 'after', '- 邻\n  - 邻子\n- 父\n  - 子'],
        ['- 父\n  - 甲\n  - 乙\n- 外', '  - 甲', '  - 乙', 'after', '- 父\n  - 乙\n  - 甲\n- 外'],
        ['8. 八\n9. 九\n10. 十', '10. 十', '8. 八', 'before', '8. 十\n9. 八\n10. 九'],
        ['甲\n\n# 标题\n乙', '甲', '# 标题', 'after', '# 标题\n\n甲\n\n乙'],
    ]) {
        const first = md.blockInsertTarget(source, source.indexOf(origin)).retained;
        const second = md.blockInsertTarget(source, source.indexOf(hovered)).retained;
        const target = md.blockDropTarget(first, second);
        assert(target, hovered);
        const edit = md.moveBlockEdit(source, first, target, side);
        assert.equal(apply(source, edit), expected);
        assert.equal(edit.anchor, edit.head);
        assert.equal(md.lineRange(expected, edit.head).from, expected.lastIndexOf('\n', edit.head - 1) + 1);
    }
});

test('does not move a list item across parents, into its own subtree, or turn a rule into frontmatter', () => {
    const nested = '- 父\n  - 子\n- 邻\n  - 邻子';
    const node = (source, line) => md.blockInsertTarget(source, source.indexOf(line)).retained;
    const parent = node(nested, '- 父'), child = node(nested, '- 子'), otherChild = node(nested, '- 邻子');
    assert.equal(md.blockDropTarget(parent, child), null);
    assert.equal(md.blockDropTarget(child, otherChild), null);
    assert.equal(md.moveBlockEdit(nested, child, otherChild, 'before'), null);
    assert.equal(md.moveBlockEdit(nested, parent, node(nested, '- 邻'), 'before'), null);
    const withRule = '段落\n\n---\n\n# 标题';
    assert.equal(md.moveBlockEdit(withRule, node(withRule, '段落'), node(withRule, '# 标题'), 'after'), null);
});

test('slash conversion preserves text, neighbours and list indentation', () => {
    for (const [source, expected] of [['正文 /待办', '- [ ] 正文 '], ['- 原文 /待办\n- 相邻', '- [ ] 原文 \n- 相邻'], ['- 父\n  - 子/待办\n- 相邻', '- 父\n  - [ ] 子\n- 相邻']]) {
        const pos = source.indexOf('/待办') + 3;
        const trigger = md.slashTrigger(source, pos, false);
        assert(trigger);
        assert.equal(apply(source, md.slashEdit(source, trigger, 'insert-todo', '- [ ] ', 'convert')), expected);
    }
});
test('slash insertion preserves text and separates new templates from following Markdown', () => {
    for (const [source, id, expected, nextText, expectedWithBody] of [
        ['正文/q\n# 下文', 'insert-todo', '正文\n- [ ] \n# 下文', '任务', '正文\n- [ ] 任务\n# 下文'],
        ['上一段\n/q\n下一段', 'insert-todo', '上一段\n- [ ] \n\n下一段', '任务', '上一段\n- [ ] 任务\n\n下一段'],
        ['上一段\n/q\n下一段', 'insert-todo-callout', '上一段\n> [!todo]\n> \n\n下一段', '提示', '上一段\n> [!todo]\n> 提示\n\n下一段'],
        ['# 标题/q\n下一段', 'insert-quote', '# 标题\n> \n\n下一段', '引用', '# 标题\n> 引用\n\n下一段'],
        ['正文 /q', 'insert-divide', '正文 \n\n---\n', '', '正文 \n\n---\n'],
        ['1. 父\n\n    /q\n2. 邻', 'insert-todo', '1. 父\n\n    - [ ] \n2. 邻', '任务', '1. 父\n\n    - [ ] 任务\n2. 邻'],
    ]) {
        const cursor = source.indexOf('/q') + 2;
        const edit = insertEdit(source, cursor, cursor, id, md.slashTrigger(source, cursor, false));
        const updated = apply(source, edit);
        assert.equal(updated, expected);
        assert.equal(updated.slice(0, edit.head) + nextText + updated.slice(edit.head), expectedWithBody);
    }
});
test('slash inserts independent blocks on the next line and keeps necessary paragraph separators', () => {
    const source = '正文/q';
    const trigger = md.slashTrigger(source, source.length, false);
    for (const [id, expected, custom] of [
        ['insert-heading4', '\n#### '],
        ['insert-quote', '\n> '],
        ['insert-todo-callout', '\n> [!todo]\n> '],
        ['insert-code', '\n```\n\n```'],
        ['insert-math', '\n$$\n\n$$'],
        ['insert-table', '\n\n| Column 1 | Column 2 |\n| --- | --- |\n|  |  |\n'],
        ['bookmark', '\n```link-bookmark\ntitle:样例\n```\n', bookmarkTemplate('title:样例')],
        ['insert-bulletList', '\n\n- '],
        ['insert-numberList', '\n\n1. '],
        ['insert-tag', '\n\n#'],
        ['insert-embed', '\n\n![[]]'],
        ['insert-text', '\n\n'],
    ]) {
        assert.equal(apply(source, insertEdit(source, trigger.from, trigger.to, id, trigger, custom)), '正文' + expected, id);
    }
});
function insertionResults(text, pos, command) {
    const target = md.blockInsertTarget(text, pos);
    assert(target);
    const typed = text.slice(0, pos) + '/q' + text.slice(pos);
    const trigger = md.slashTrigger(typed, pos + 2, false);
    assert(trigger);
    return [
        [text, insertBlockEdit(text, target, command)],
        [typed, insertEdit(typed, pos + 2, pos + 2, command, trigger)],
        [text, insertEdit(text, pos, pos, command)],
    ];
}

test('tables have real reading-view boundaries in all three insertion paths', () => {
    const table = '| Column 1 | Column 2 |\n| --- | --- |\n|  |  |';
    for (const [before, after] of [
        ['段落', '\n\n尾段'], ['- 首项\n- 第二项', '\n- 第三项'], ['- 末项', '\n\n尾段'],
        ['# 标题', '\n下文'], ['段落\n', '\n尾段'], ['', '\n尾段'], ['', ''], ['正文', '\n'],
    ]) {
        for (const [source, edit] of insertionResults(before + after, before.length, 'insert-table')) {
            const result = apply(source, edit);
            assert.equal(result, (before ? before.trimEnd() + '\n\n' : '') + table + (after.trim() ? '\n\n' + after.trimStart() : '\n'));
            assert.equal(md.tree(result).topNode.getChild('Table')?.to + 1, edit.head);
            assert.equal(edit.head, edit.anchor);
            assert.equal(md.lineRange(result, edit.head).text, '');
        }
    }
    const mid = insertEdit('左右', 1, 1, 'insert-table');
    assert.equal(apply('左右', mid), '左\n\n' + table + '\n\n右');
    assert.equal(mid.head, '左\n\n'.length + table.length + 1);
});

test('quotes, callouts and equations stay outside the preceding list item', () => {
    for (const [command, template, cursor] of [
        ['insert-quote', '> ', 2], ['insert-note-callout', '> [!NOTE]\n> ', 12], ['insert-math', '$$\n\n$$', 3],
    ]) {
        for (const [before, after] of [['- 甲\n- 乙', '\n- 丙'], ['1. 甲\n2. 乙', '\n3. 丙'], ['- 乙', '\n\n尾段'], ['- 乙', '']]) {
            for (const [source, edit] of insertionResults(before + after, before.length, command)) {
                const result = apply(source, edit);
                assert.equal(result, before + '\n\n' + template + (after ? '\n\n' + after.trimStart() : ''));
                assert.equal(edit.head, before.length + 2 + cursor);
                assert.equal(md.tree(result).topNode.firstChild.to, before.length);
            }
        }
    }
    const parent = '- 父\n  - 子\n  - 邻';
    for (const [source, edit] of insertionResults(parent, parent.indexOf('子') + 1, 'insert-quote')) {
        assert.equal(apply(source, edit), '- 父\n  - 子\n\n  > \n\n  - 邻');
    }
    for (const [, edit] of insertionResults('1. 甲\n1. 乙', 4, 'insert-table')) assert.equal(edit, null);
});

test('a first-line divider never opens YAML or disables the following command', () => {
    for (const text of ['', '\n正文']) {
        for (const [source, edit] of insertionResults(text, 0, 'insert-divide')) {
            const result = apply(source, edit);
            assert.equal(result, '***\n' + text);
            assert.equal(edit.head, 4);
            assert(md.blockInsertTarget(result, edit.head));
            assert(md.slashTrigger(result.slice(0, edit.head) + '/' + result.slice(edit.head), edit.head + 1, false));
        }
    }
});

test('nested paragraphs keep their parent and a lazy continuation converts with its owning block', () => {
    const before = '1. 父\n\n   3.1. 子\n\n   ';
    const after = '\n2. 邻';
    const source = before + '3.2. 子 /q' + after;
    const cursor = source.indexOf('/q') + 2;
    const trigger = md.slashTrigger(source, cursor, false);
    for (const [id, action, expected, node] of [
        ['insert-todo', 'insert', before + '3.2. 子 \n   - [ ] ' + after, 'Task'],
        ['insert-heading4', 'convert', before + '#### 3.2. 子 ' + after, 'ATXHeading4'],
    ]) {
        const edit = insertEdit(source, cursor, cursor, id, trigger, undefined, action);
        const updated = apply(source, edit);
        assert.equal(updated, expected);
        let target;
        md.tree(updated).iterate({ enter(ref) { if (ref.name === node) target = ref.node; } });
        const parent = node === 'Task' ? target.parent.parent.parent : target.parent;
        assert.equal(parent.name, 'ListItem');
        assert.equal(parent.from, 0);
        assert.equal(parent.nextSibling.from, updated.indexOf('2. 邻'));
    }
    for (const [text, converted] of [
        ['1. 父\n   3.1. 子\n   3.2. 子 /q', '- [ ] 父\n   3.1. 子\n   3.2. 子 '],
        ['正文 /q\n同一段落', '- [ ] 正文 \n同一段落'],
    ]) {
        const pos = text.indexOf('/q') + 2;
        const trigger = md.slashTrigger(text, pos, false);
        assert.equal(insertEdit(text, pos, pos, 'insert-todo', trigger), null);
        assert.equal(apply(text, insertEdit(text, pos, pos, 'insert-todo', trigger, undefined, 'convert')), converted);
    }
});
test('new list templates keep a sibling nesting level and avoid restarting automatic numbering', () => {
    const source = '- 父\n  - 子 /q\n  - 邻居\n- 外';
    const cursor = source.indexOf('/q') + 2;
    assert.equal(apply(source, insertEdit(source, cursor, cursor, 'insert-todo', md.slashTrigger(source, cursor, false))),
        '- 父\n  - 子 \n  - [ ] \n  - 邻居\n- 外');
    const ordered = '1. 一 /q\n1. 二\n1. 三';
    const pos = ordered.indexOf('/q') + 2;
    const trigger = md.slashTrigger(ordered, pos, false);
    assert.equal(insertEdit(ordered, pos, pos, 'insert-todo', trigger), null);
    assert(insertEdit(ordered, pos, pos, 'insert-numberList', trigger));
});
test('a command on a list item first line inserts after its whole body and children', () => {
    for (const [source, id, expected, templateEnd, converted] of [
        ['2. 原项/q\n/tod\n\n## 下文', 'insert-heading4', '2. 原项\n/tod\n#### \n\n## 下文', '#### '],
        ['- 父项/q\n  - 子项', 'insert-todo', '- 父项\n  - 子项\n- [ ] ', '- [ ] ', '- [ ] 父项\n  - 子项'],
        ['- 父\n  - 子/q\n    续文\n- 外层', 'insert-todo', '- 父\n  - 子\n    续文\n  - [ ] \n- 外层', '- [ ] ', '- 父\n  - [ ] 子\n    续文\n- 外层'],
        ['1. 父项/q\n   子段\n1. 自动编号后项', 'insert-numberList', '1. 父项\n   子段\n1. \n1. 自动编号后项', '子段\n1. ', '1. 父项\n   子段\n1. 自动编号后项'],
    ]) {
        const cursor = source.indexOf('/q') + 2;
        const trigger = md.slashTrigger(source, cursor, false);
        const edit = insertEdit(source, cursor, cursor, id, trigger);
        const updated = apply(source, edit);
        assert.equal(updated, expected);
        assert.equal(edit.head, updated.indexOf(templateEnd) + templateEnd.length);
        const conversion = insertEdit(source, cursor, cursor, id, trigger, undefined, 'convert');
        if (converted) assert.equal(apply(source, conversion), converted);
        else assert.equal(conversion, null);
    }
    for (const text of ['- [x] /q\n  - 子项', '1. 父项/q\n   子段\n1. 自动编号后项']) {
        const cursor = text.indexOf('/q') + 2;
        assert.equal(insertEdit(text, cursor, cursor, 'insert-heading4', md.slashTrigger(text, cursor, false)), null);
    }
});
test('headings on slash-only list continuations preserve nesting and following numbering', () => {
    for (const [source, expected, owner] of [
        ['- [x] 待办\n/h4\n1. 邻项', '- [x] 待办\n#### \n1. 邻项', 'Document'],
        ['1. 第一项\n/h4\n1. 仍是第二项', '1. 第一项\n   #### \n1. 仍是第二项', 'ListItem'],
        ['1. 父项\n/h4\n   3.1. 续文\n2. 邻项', '1. 父项\n   #### \n   3.1. 续文\n2. 邻项', 'ListItem'],
        ['- 父项\n  - 子项\n    /h4\n  - 同级项\n- 外层', '- 父项\n  - 子项\n    #### \n  - 同级项\n- 外层', 'ListItem'],
        ['1.\t甲\n/h4\n\t后文\n2. 乙', '1.\t甲\n  \t#### \n\t后文\n2. 乙', 'ListItem'],
    ]) {
        const cursor = source.indexOf('/h4') + 3;
        const trigger = md.slashTrigger(source, cursor, false);
        const edit = insertEdit(source, trigger.from, trigger.to, 'insert-heading4', trigger);
        const updated = apply(source, edit);
        assert.equal(updated, expected);
        assert.equal(edit.head, updated.indexOf('#### ') + 5);
        let parent;
        md.tree(updated).iterate({ enter(ref) { if (ref.name === 'ATXHeading4') parent = ref.node.parent; } });
        assert.equal(parent.name, owner);
        if (source.includes('续文')) assert(parent.to > updated.indexOf('续文'));
    }

    const source = '- [ ] 待办\n/h4\n未缩进的续文';
    const cursor = source.indexOf('/h4') + 3;
    const trigger = md.slashTrigger(source, cursor, false);
    assert.equal(insertEdit(source, trigger.from, trigger.to, 'insert-heading4', trigger), null);
});
test('slash code, math and embed keep their cursor inside the inserted template', () => {
    const source = '- 父\n\n  子 /q';
    const trigger = md.slashTrigger(source, source.length, false);
    for (const [id, expected] of [
        ['insert-code', '- 父\n\n  子 \n  ```\n  |\n  ```'],
        ['insert-math', '- 父\n\n  子 \n  $$\n  |\n  $$'],
        ['insert-embed', '- 父\n\n  子 \n\n  ![[|]]'],
    ]) {
        const edit = insertEdit(source, trigger.from, trigger.to, id, trigger);
        const updated = apply(source, edit);
        assert.equal(updated.slice(0, edit.head) + '|' + updated.slice(edit.head), expected);
    }
});
test('slash directly after ordinary text, numbers or punctuation opens at the end of the line', () => {
    for (const text of ['Implemented Cache-control/', '结束于 H4/', '版本 2.0/', 'Done./', 'Status:/', '正文。/', '正文/h4']) {
        const query = text.endsWith('/h4') ? 'h4' : '';
        assert.deepEqual(md.slashTrigger(text, text.length, false), { from: text.lastIndexOf('/'), to: text.length, query }, text);
        assert.equal(md.slashTrigger(text, text.length, true), null, text);
    }
});
test('URLs, paths, escapes, inline code, fences and frontmatter do not trigger', () => {
    for (const text of ['https://host/path', 'https:/', 'example.com/', '/usr/local/', './', '~/',
        'C:/', 'C:\\docs/', '\\/待办', '`code/`', '```\n/待办', '~~~\n/待办', '---\nx: /待办']) {
        assert.equal(md.slashTrigger(text, text.length, false), null, text);
    }
    assert(md.slashTrigger('/待办', 3, true));
});
test('block conversions preserve nested owners, continuations and neighboring numbers', () => {
    for (const [text, term, target, expected] of [
        ['1. 父\n   - [ ] 子\n2. 邻', '子', 'heading3', '1. 父\n   ### 子\n2. 邻'],
        ['1. 父\n\n   - [ ] 子\n\n2. 邻', '子', 'text', '1. 父\n\n   子\n\n2. 邻'],
        ['- 父\n\n  续段', '父', 'todo', '- [ ] 父\n\n  续段'],
        ['- 父\n  - 子', '父', 'todo', '- [ ] 父\n  - 子'],
        ['标题\n===', '标题', 'heading3', '### 标题'],
        ['# 标题 ###\r\n\r\n其他', '标题', 'heading3', '### 标题 \r\n\r\n其他'],
        ['第一行\n第二行', '第一行\n第二行', 'heading3', '### 第一行 第二行'],
        ['1. 甲\n2. 乙\n3. 丙', '乙', 'heading3', '1. 甲\n### 乙\n1. 丙'],
    ]) {
        const start = text.indexOf(term);
        const end = start + term.length;
        const edit = md.convertBlock(text, start, end, target);
        const updated = apply(text, edit);
        assert.equal(updated, expected);
        assert.equal(updated.slice(edit.anchor, edit.head), term.replace('\n', ' '));
        assert(md.blockConversionOptions(text, start, end).targets.includes(target));
    }
    for (const text of ['', '- ', '# ']) {
        assert.equal(apply(text, md.convertBlock(text, text.length, text.length, 'todo')), '- [ ] ');
    }
});

test('list-to-heading conversion promotes children and restarts the split list', () => {
    for (const [text, expected] of [
        ['1. 父项\n\n   #### 子标题\n\n   子段落\n2. 邻项',
            '#### 父项\n\n#### 子标题\n\n子段落\n1. 邻项'],
        ['1. 父项\r\n   #### 子标题\r\n   子段落\r\n2. 邻项\r\n\r\n外层独立段',
            '#### 父项\r\n#### 子标题\r\n子段落\r\n1. 邻项\r\n\r\n外层独立段'],
        ['1. 甲\n1. 父项\n1. 丙', '1. 甲\n#### 父项\n1. 丙'],
        ['- 父项\n  - 子项\n    - 孙项\n- 邻项', '#### 父项\n- 子项\n  - 孙项\n- 邻项'],
        ['1. 父项\n   1. 子项\n2. 邻项\n3. 后项', '#### 父项\n1. 子项\n1) 邻项\n3) 后项'],
        ['- 外层\n  1. 父项\n     #### 子标题\n\n     子段落\n  2. 邻项\n- 外层后项',
            '- 外层\n  #### 父项\n  #### 子标题\n\n  子段落\n  1. 邻项\n- 外层后项'],
        ['9. 父项\n10. 邻项\n    - 原子项\n11. 后项', '#### 父项\n1.  邻项\n    - 原子项\n11. 后项'],
        ['-\t父项\n\t- 子项\n\t  - 孙项', '#### 父项\n- 子项\n  - 孙项'],
    ]) {
        const from = text.indexOf('父项');
        const edit = md.convertBlock(text, from, from + 2, 'heading4');
        assert.equal(apply(text, edit), expected);
        assert.equal(expected.slice(edit.anchor, edit.head), '父项');
    }
});

test('conversion rejects cross-block ranges, hard breaks and unplanned structure changes', () => {
    for (const [text, term, target] of [
        ['甲\n\n乙', '甲\n\n乙', 'heading3'],
        ['第一行  \n第二行', '第一行', 'heading3'],
        ['- 父\n  - 子', '父', 'text'],
        ['1. 甲\n1. 乙\n1. 丙', '乙', 'todo'],
        ['- 父\n续行\n  - 子', '父', 'heading3'],
        ['> 引用', '引用', 'todo'],
        ['| a | b |\n|---|---|\n| c | d |', 'a', 'todo'],
        ['```\nx\n```', 'x', 'todo'],
        ['***', '*', 'heading3'],
    ]) {
        const start = text.indexOf(term);
        assert.equal(md.convertBlock(text, start, start + term.length, target), null, text);
        assert(!md.blockConversionOptions(text, start, start + term.length).targets.includes(target), text);
    }
});
test('standalone insert never guesses a query or deletes unselected text', () => {
    for (const text of ['保留正文', 'https://example.com/path']) {
        assert.equal(apply(text, insertEdit(text, text.length, text.length, 'insert-todo')), text + '\n- [ ] ');
    }
    assert.equal(apply('左右', insertEdit('左右', 1, 1, 'insert-code')), '左\n```\n\n```\n右');
});
test('every existing slash action has an insertion implementation and legacy public IDs remain registered', () => {
    for (const id of HEADING_MENU.filter(id => id !== 'bookmark')) assert(insertEdit('', 0, 0, id), id);
    assert.equal(new Set(HEADING_MENU.map(id => CMD_CONFIG[id].cmd)).size, HEADING_MENU.length);
});
test('Chinese aliases preserve user order and hidden searchability', () => {
    const order = ['insert-todo-callout', 'insert-todo', 'insert-code'];
    assert.deepEqual(searchCommands(order, ['insert-code'], 'todo'), order.slice(0, 2));
    assert.deepEqual(searchCommands(order, ['insert-code'], ''), ['insert-code']);
    assert(searchCommands(order, [], '待办').includes('insert-todo'));
    assert.deepEqual(searchCommands(order, [], '代码块'), ['insert-code']);
    assert.deepEqual(searchCommands(order, [], '无此命令'), []);
});
test('formatting the selected Chinese word changes only that word, with explicit whole-line conversion', () => {
    const source = '把内容挂载进去执行';
    const edit = md.toggleFormat(source, 5, 7, 'bold');
    assert.equal(apply(source, edit), '把内容挂载**进去**执行');
    const formatted = apply(source, edit);
    assert.equal(apply(formatted, md.convertBlock(formatted, edit.anchor, edit.head, 'heading1')), '# ' + formatted);
    assert.equal(apply(formatted, md.toggleFormat(formatted, edit.anchor, edit.head, 'bold')), source);
});
test('mixed formats are shown as mixed and click applies uniformly; full click removes', () => {
    const text = '**甲**乙';
    assert.equal(md.formatState(text, 0, text.length, 'bold'), 'mixed');
    const result = apply(text, md.toggleFormat(text, 0, text.length, 'bold'));
    assert.equal(result, '**甲乙**');
    assert.equal(md.formatState(result, 2, 4, 'bold'), 'on');
    assert.equal(apply(result, md.toggleFormat(result, 2, 4, 'bold')), '甲乙');
});
test('ambiguous or partial structures are rejected, ordinary Markdown link targets can be recovered', () => {
    assert.equal(md.toggleFormat('**甲乙**', 2, 3, 'bold'), null);
    assert.equal(md.toggleFormat('甲\n乙', 0, 3, 'bold'), null);
    assert.equal(md.toggleFormat('[[内部]]', 2, 4, 'bold'), null);
    assert.equal(md.toggleFormat('[甲](url)', 1, 2, 'bold'), null);
    assert.deepEqual(md.markdownLink('[甲](https://example.com)', 1, 2), { from: 0, to: 24, label: '甲', url: 'https://example.com' });
    assert.equal(md.markdownLink('[甲][ref]', 1, 2), undefined);
});

test('inline formats round-trip without changing multiline paragraphs, list structure or heading markers', () => {
    const formats = [
        ['bold', '**complete**'], ['italic', '*complete*'], ['strike', '~~complete~~'],
        ['code', '`complete`'], ['highlight', '==complete=='], ['underline', '<u>complete</u>'], ['math', '$complete$'],
    ];
    for (const source of [
        'Intro complete.  \nNext line',
        'Intro\ncomplete in a continuation',
        '- Parent complete\n\n  Continuation\n  - Child\n- Neighbor',
        '- Parent\n\n  Continuation complete\n  - Child\n- Neighbor',
        '7. [x] Task complete\n   - Child\n8. Neighbor',
        '# Heading complete',
        '## Heading complete ##\n\nBody',
        'Heading complete\n---\n\nBody',
    ]) {
        const from = source.indexOf('complete'), to = from + 'complete'.length;
        for (const [format, wrapped] of formats) {
            const label = `${format}: ${source}`;
            const edit = md.toggleFormat(source, from, to, format);
            assert(edit, label);
            const formatted = apply(source, edit);
            assert.equal(formatted, source.slice(0, from) + wrapped + source.slice(to), label);
            assert.equal(md.formatState(formatted, edit.anchor, edit.head, format), 'on', label);
            assert.equal(apply(formatted, md.toggleFormat(formatted, edit.anchor, edit.head, format)), source, label);
        }

        const url = 'https://example.com/#section';
        const link = md.selectionLink(source, from, to);
        assert(link, source);
        const edit = md.editSelectionLink(source, link, url);
        const linked = apply(source, edit);
        assert.equal(linked, source.slice(0, from) + `[complete](${url})` + source.slice(to));
        assert.equal(md.selectionLink(linked, edit.anchor, edit.head)?.url, url);
    }
});

test('inline formats still reject protected blocks, cross-line selections and structural markers', () => {
    for (const [source, selection] of [
        ['First line\nNext line', 'line\nNext'],
        ['> Quote complete\nlazy continuation', 'complete'],
        ['| Header |\n| --- |\n| complete |', 'complete'],
        ['```\ncomplete\n```', 'complete'],
        ['    complete', 'complete'],
        ['<div>complete</div>', 'complete'],
        ['---\nkey: complete\n---', 'complete'],
        ['$$\ncomplete\n$$', 'complete'],
        ['# Heading #', '#'],
        ['# Heading #', 'Heading #'],
        ['- [x] Task', '[x]'],
        ['Heading\n---', '---'],
        ['- Parent\n  - Child', '- Child'],
    ]) {
        const from = source.indexOf(selection), to = from + selection.length;
        for (const format of ['bold', 'italic', 'strike', 'code', 'highlight', 'underline', 'math']) {
            assert.equal(md.toggleFormat(source, from, to, format), null, `${format}: ${source}`);
        }
        assert.equal(md.selectionLink(source, from, to), null, source);
    }
    assert.equal(md.selectionLink('An !image word', 4, 9), null);
    assert.equal(md.selectionLink('[label](https://example.com)', 1, 6)?.url, 'https://example.com');
});

test('code and highlight roundtrip without removing text', () => {
    for (const format of ['code', 'highlight']) {
        const result = apply('文本', md.toggleFormat('文本', 0, 2, format));
        const width = format === 'code' ? 1 : 2;
        assert.equal(apply(result, md.toggleFormat(result, width, result.length - width, format)), '文本');
    }
});
test('real CodeMirror history isolates command from fast query and subsequent typing, undo and redo restore selection', () => {
    let state = EditorState.create({ doc: '', extensions: [history()] });
    const dispatch = tr => { state = tr.state; };
    const target = { get state() { return state; }, dispatch };
    dispatch(state.update({ changes: { from: 0, insert: '/待办' }, selection: { anchor: 3 }, annotations: Transaction.userEvent.of('input.type') }));
    const edit = md.slashEdit(state.doc.toString(), md.slashTrigger(state.doc.toString(), 3, false), 'insert-todo', '- [ ] ');
    dispatch(state.update({ changes: { from: edit.from, to: edit.to, insert: edit.insert }, selection: { anchor: edit.anchor }, annotations: isolateHistory.of('full') }));
    dispatch(state.update({ changes: { from: state.doc.length, insert: '甲' }, annotations: Transaction.userEvent.of('input.type') }));
    assert(undo(target)); assert.equal(state.doc.toString(), '- [ ] ');
    assert(undo(target)); assert.equal(state.doc.toString(), '/待办'); assert.equal(state.selection.main.head, 3);
    assert(redo(target)); assert.equal(state.doc.toString(), '- [ ] ');
});

test('checked tasks and existing ordered numbering survive idempotent conversions', () => {
    for (const [text, target] of [['- [x] 已完成', 'todo'], ['7. 第七项', 'numberList']]) {
        assert.equal(apply(text, md.convertBlock(text, 3, text.length, target)), text);
    }
    assert.equal(md.slashTrigger('$$\n/待办', 6, false), null);
    assert.equal(md.slashTrigger('%%\n/待办', 6, false), null);
});
test('existing underline shortcut toggles only exact known HTML wrapper', () => {
    assert.equal(apply('甲乙', md.toggleUnderline('甲乙', 0, 2)), '<u>甲乙</u>');
    assert.equal(apply('<u>甲乙</u>', md.toggleUnderline('<u>甲乙</u>', 3, 5)), '甲乙');
    assert.equal(md.toggleUnderline('<u>甲乙</u>', 3, 4), null);
});

test('inline edits cannot create a block or emit unparsed delimiter-only markup', () => {
    assert.equal(md.toggleFormat('**', 0, 2, 'bold'), null);
    assert.equal(md.toggleFormat('**# 标题**', 2, 6, 'bold'), null);
    assert.equal(md.toggleFormat('`# 标题`', 1, 5, 'code'), null);
});

test('restored underline and inline math preserve selected text and remove complete wrappers', () => {
    for (const [format, content, wrapped] of [
        ['underline', '进去', '<u>进去</u>'],
        ['math', String.raw`\frac{a}{b}+x^2`, String.raw`$\frac{a}{b}+x^2$`],
        ['math', String.raw`\text{cost: \$5}`, String.raw`$\text{cost: \$5}$`],
    ]) {
        const source = '前文 ' + content + ' 后文', from = 3, to = 3 + content.length;
        assert.equal(md.formatState(source, from, to, format), 'off');
        const edit = md.toggleFormat(source, from, to, format), result = apply(source, edit);
        assert.equal(result, '前文 ' + wrapped + ' 后文');
        assert.equal(result.slice(edit.anchor, edit.head), content);
        assert.equal(md.formatState(result, edit.anchor, edit.head, format), 'on');
        assert.equal(apply(result, md.toggleFormat(result, edit.anchor, edit.head, format)), source);
        assert.equal(apply(result, md.toggleFormat(result, from, from + wrapped.length, format)), source);
    }
});

test('inline math supports multiple formulas without changing adjacent formulas or escaped dollars', () => {
    const source = String.raw`$a$ and \$5 and x^2`;
    const edit = md.toggleFormat(source, source.length - 3, source.length, 'math');
    assert.equal(apply(source, edit), String.raw`$a$ and \$5 and $x^2$`);
    const result = apply(source, edit);
    assert.equal(apply(result, md.toggleFormat(result, edit.anchor, edit.head, 'math')), source);
    assert.equal(md.formatState(String.raw`\$x\$`, 2, 3, 'math'), 'off');
});

test('restored actions reject partial wrappers, mixed selections and protected structures', () => {
    for (const [format, wrapped, from, to] of [['underline', '<u>甲乙丙</u>', 4, 5], ['math', '$x+y$', 1, 2]]) {
        assert.equal(md.formatState(wrapped, from, to, format), 'on');
        assert.equal(md.toggleFormat(wrapped, from, to, format), null);
        const mixed = wrapped + '更多';
        assert.equal(md.formatState(mixed, 0, mixed.length, format), 'mixed');
        assert.equal(md.toggleFormat(mixed, 0, mixed.length, format), null);
    }
    for (const format of ['underline', 'math']) {
        for (const source of ['`目标`', '```\n目标\n```', '---\n目标: value\n---', '$$\n目标\n$$', '[目标](url)', '[[目标]]', '<span>目标</span>']) {
            const from = source.indexOf('目标');
            assert.equal(md.toggleFormat(source, from, from + 2, format), null, format + ': ' + source);
        }
        assert.equal(md.toggleFormat('甲\n乙', 0, 3, format), null);
        assert.equal(md.toggleFormat('甲乙', 1, 1, format), null);
    }
    for (const source of ['$ x $', '$$x$$', '$x', 'x$', ' x ', 'x\n y']) assert.equal(md.toggleFormat(source, 0, source.length, 'math'), null, source);
    assert.equal(md.toggleFormat('$# 标题$', 1, 5, 'math'), null);
    assert.equal(md.toggleFormat('<u># 标题</u>', 3, 7, 'underline'), null);
    for (const [format, wrapped] of [['underline', '<u>甲</u>'], ['math', '$x$']]) {
        const source = '`' + wrapped + '`';
        assert.equal(md.formatState(source, 1, source.length - 1, format), 'off');
        assert.equal(md.toggleFormat(source, 1, source.length - 1, format), null);
    }
});

test('properties, comments and equations cannot be split by keyboard moves or dragged out of their block', () => {
    for (const doc of [
        '---\ntitle: A\n---\n\nBody',
        '---\ntags:\n  - Test\n---\nBody',
        '---\n---\n\nBody',
        '%%\nsecret\n\nmore\n%%\n\nBody',
        '$$\na\n\nb\n$$\n\nBody',
    ]) {
        const body = md.blockInsertTarget(doc, doc.indexOf('Body')).retained;
        assert.equal(md.moveBlockEdit(doc, body, body.prevSibling, 'before'), null, doc);
        assert.equal(md.moveBlockEdit(doc, body.prevSibling, body, 'after'), null, doc);
    }
    for (const doc of ['正文\n%%\n\n秘密\n\n%%\n\n公开', '正文 %%\n\n秘密\n\n%%\n\n公开', '正文\n$$\n\n秘密\n\n$$\n\n公开']) {
        assert.equal(md.blockInsertTarget(doc, 0), null);
        assert.equal(md.blockInsertTarget(doc, doc.indexOf('秘密')), null);
        const root = md.tree(doc).topNode;
        assert.equal(md.moveBlockEdit(doc, root.firstChild, root.lastChild, 'after'), null);
        assert.equal(md.moveBlockEdit(doc, root.lastChild, root.firstChild, 'after'), null);
        assert.equal(md.convertBlock(doc, 0, 2, 'heading1'), null);
    }
    const crossing = '甲\n\n%%\n\n秘密\n\n%%\n\n乙';
    const root = md.tree(crossing).topNode;
    assert.equal(apply(crossing, md.moveBlockEdit(crossing, root.firstChild, root.lastChild, 'after')), '%%\n\n秘密\n\n%%\n\n乙\n\n甲');
});

test('closing properties, literal code and escaped symbols do not suppress commands on later lines', () => {
    for (const start of ['---\n---', '---\r\n---\r', '---\na: "%%"\n---', '```md\n%%\n```', '~~~\n$$\n~~~',
        '    %%', '`%%`', '\\%%', '%% text %%', '$$math$$']) {
        const doc = start + '\n\nBody';
        assert(md.blockInsertTarget(doc, doc.indexOf('Body'))?.retained, start);
        assert(md.slashTrigger(doc + '/', doc.length + 1, false), start);
        assert(md.toggleFormat(doc, doc.indexOf('Body'), doc.length, 'bold'), start);
    }
    for (const doc of ['---\na: b\n---suffix\nBody','%%\nBody','$$\nBody','```\nBody']) {
        assert.equal(md.blockInsertTarget(doc, doc.indexOf('Body')), null);
        assert.equal(md.slashTrigger(doc + '/', doc.length + 1, false), null);
    }
});

test('the plus and slash menus preserve standalone block IDs, including the gap before them', () => {
    for (const owner of ['> 引用', '> [!NOTE]\n> 内容', '- 甲\n- 乙', '1. 甲\n2. 乙', '正文']) {
        const doc = owner + '\n\n^q-1\n\n其他';
        const target = md.blockInsertTarget(doc, owner.length);
        assert(target?.retained, owner);
        assert.equal(target.from, doc.indexOf('^q-1') + 4);
        assert.equal(md.blockInsertTarget(doc, owner.length + 1), null);
        assert.equal(md.blockInsertTarget(doc, doc.indexOf('^q-1')), null);
        const expected = owner + '\n\n^q-1\n\n> [!NOTE]\n> \n\n其他';
        assert.equal(apply(doc, insertBlockEdit(doc, target, 'insert-note-callout')), expected);
        const gap = owner + '\n/q\n^q-1\n\n其他', cursor = owner.length + 3;
        const trigger = md.slashTrigger(gap, cursor, false);
        if (trigger) assert.equal(insertEdit(gap, cursor, cursor, 'insert-heading1', trigger), null);
        if (owner.startsWith('>')) continue;
        const slash = owner + '/q\n\n^q-1\n\n其他';
        const pos = owner.length + 2;
        assert.equal(apply(slash, insertEdit(slash, pos, pos, 'insert-note-callout', md.slashTrigger(slash, pos, false))), expected);
    }
    const list = '- 甲\n- 乙\n\n^reference';
    const first = md.blockInsertTarget(list, 0);
    assert.equal(insertBlockEdit(list, first, 'insert-heading2'), null);
    assert.equal(apply(list, insertBlockEdit(list, first, 'insert-todo')), '- 甲\n- [ ] \n- 乙\n\n^reference');
    const last = md.blockInsertTarget(list, 4);
    assert.equal(apply(list, md.moveBlockEdit(list, last.retained, first.retained, 'before')), '- 乙\n- 甲\n\n^reference');
});

test('moving a referenced block, or moving past one, keeps every ID with its owner', () => {
    const a = '> quote\n\n^q-1', b = 'middle', c = '- item\n- two\n\n^list-id', d = 'last';
    const doc = [a,b,c,d].join('\n\n');
    const block = name => md.blockInsertTarget(doc, doc.indexOf(name)).retained;
    for (const [from, to, side, expected] of [
        [a,b,'after',[b,a,c,d]], [a,c,'after',[b,c,a,d]], [d,a,'after',[a,d,b,c]], [d,c,'before',[a,b,d,c]],
    ]) {
        const source = block(from), target = md.blockDropTarget(source, block(to));
        const edit = md.moveBlockEdit(doc, source, target, side);
        assert.equal(apply(doc, edit), expected.join('\n\n'));
        assert.equal(edit.head, expected.join('\n\n').indexOf(from));
    }
    const quote = block(a);
    assert.equal(md.moveBlockEdit(doc, quote.nextSibling, block(d), 'after'), null);
    assert.equal(md.moveBlockEdit(doc, block(d), quote.nextSibling, 'before'), null);
});
