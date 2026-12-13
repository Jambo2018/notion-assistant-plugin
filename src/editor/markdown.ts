/*!
 * Bundled @lezer/markdown, @lezer/common and @lezer/highlight.
 * MIT License
 *
 * Copyright (C) 2018, 2020 by Marijn Haverbeke <marijn@haverbeke.berlin> and others
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */
import { parser, GFM } from '@lezer/markdown';
import { TreeFragment } from '@lezer/common';
import type { SyntaxNode, Tree } from '@lezer/common';
import { attachedBlockId, blockWithIdEnd, isBlockId, precedesBlockId, preservesProtectedLines, touchesProtectedLines } from './obsidian-blocks';

const markdown = parser.configure(GFM);
let cachedText = '', cachedTree = markdown.parse('');
export function tree(text: string) {
    if (text !== cachedText) { cachedText = text; cachedTree = markdown.parse(text); }
    return cachedTree;
}
export type BlockType = 'text' | 'heading1' | 'heading2' | 'heading3' | 'heading4' | 'heading5' | 'heading6' | 'todo' | 'bulletList' | 'numberList';
export interface Edit { from: number; to: number; insert: string; anchor: number; head: number }
type ConversionReason = 'unsupportedConversion' | 'multilineBlock' | 'listWithContinuation' | 'listWithChildren' | 'thematicBreak';
const blockPrefix = /^(\s*)(?:(#{1,6})\s+|([-+*]|\d{1,9}[.)])\s+(?:\[([ xX])\]\s+)?)?/;
export function lineRange(text: string, pos: number) {
    const from = pos === 0 ? 0 : text.lastIndexOf('\n', pos - 1) + 1;
    const next = text.indexOf('\n', pos);
    return { from, to: next < 0 ? text.length : next, text: text.slice(from, next < 0 ? text.length : next) };
}
function ancestors(text: string, pos: number, syntax = tree(text)): SyntaxNode[] {
    const nodes: SyntaxNode[] = [];
    for (let n: SyntaxNode | null = syntax.resolveInner(pos, -1); n; n = n.parent) nodes.push(n);
    return nodes;
}
export function protectedAt(text: string, pos: number, inline = true, syntax = tree(text)) {
    if (touchesProtectedLines(text, syntax, pos)) return true;
    const line = lineRange(text, pos);
    if (/^[ \t]*\^[a-zA-Z0-9-]+[ \t]*\r?$/.test(line.text)) return true;
    if (inline && (line.text.includes('[[') || line.text.includes(']]') || line.text.includes('%%') || line.text.includes('$'))) return true;
    return ancestors(text, pos, syntax).some(n => inline ? /Code|HTML|Link|Image|Autolink/.test(n.name) : /^(FencedCode|CodeBlock|HTMLBlock)$/.test(n.name));
}
export function blockAt(text: string, pos: number, syntax = tree(text)): { type: BlockType; from: number; to: number; prefix: string; body: string; indent: string; reason?: ConversionReason } {
    const line = lineRange(text, pos);
    const match = blockPrefix.exec(line.text)!;
    const indent = match[1], prefix = match[0];
    const type: BlockType = match[2] ? `heading${match[2].length}` as BlockType : match[4] !== undefined ? 'todo' : match[3] ? /^\d/.test(match[3]) ? 'numberList' : 'bulletList' : 'text';
    let reason: ConversionReason | undefined;
    const nodes = ancestors(text, Math.min(line.to, line.from + prefix.length + 1), syntax);
    if (protectedAt(text, line.from, false, syntax) || nodes.some(n => /^(Blockquote|Table|FencedCode|CodeBlock|HTMLBlock|SetextHeading[12])$/.test(n.name)) || /^\s*(?:>|\$\$|%%|```|~~~)/.test(line.text)) reason = 'unsupportedConversion';
    const paragraph = nodes.find(n => n.name === 'Paragraph' || n.name === 'Task');
    if (paragraph && text.slice(paragraph.from, paragraph.to).includes('\n')) reason = 'multilineBlock';
    const item = nodes.find(n => n.name === 'ListItem');
    if (item) {
        let paragraphs = 0;
        for (let child = item.firstChild; child; child = child.nextSibling) {
            if (child.name === 'Paragraph' || child.name === 'Task') paragraphs++;
            if (paragraphs > 1) reason = 'listWithContinuation';
            if (/List$/.test(child.name) || child.name === 'FencedCode' || child.name === 'Blockquote') reason = 'listWithChildren';
        }
    }
    if (/^\s*(?:[-*_]\s*){3,}$/.test(line.text)) reason = 'thematicBreak';
    return { ...line, type, prefix, body: line.text.slice(prefix.length), indent, reason };
}
export const blockTypes: readonly BlockType[] = [
    'text', 'heading1', 'heading2', 'heading3', 'heading4', 'heading5', 'heading6', 'bulletList', 'numberList', 'todo',
];

type BlockConversionReason = 'crossBlock' | 'unsupportedConversion' | 'thematicBreak';
interface ConversionSource {
    type: BlockType;
    node: SyntaxNode;
    item?: SyntaxNode;
    from: number;
    to: number;
    bodyFrom: number;
    bodyTo: number;
    indent: string;
}

const textBlockNode = /^(Paragraph|Task|ATXHeading[1-6]|SetextHeading[12])$/;
const listNode = /^(BulletList|OrderedList)$/;

function conversionSource(text: string, from: number, to: number, syntax: Tree):
    { source: ConversionSource; reason?: undefined } | { source?: undefined; reason: BlockConversionReason } {
    const line = lineRange(text, from);
    // A selection can start on the list marker, heading marker, or indentation.
    const probe = Math.min(line.to, Math.max(from, line.from + blockPrefix.exec(line.text)![0].length));
    const nodes = ancestors(text, probe < line.to ? probe + 1 : probe, syntax);
    if (nodes.some(node => node.name === 'HorizontalRule')) return { reason: 'thematicBreak' };
    const node = nodes.find(n => textBlockNode.test(n.name)) ?? nodes.find(n =>
        n.name === 'ListItem' && n.firstChild?.name === 'ListMark' && !n.firstChild.nextSibling);
    if (!node || protectedAt(text, probe, false, syntax) || touchesProtectedLines(text, syntax, node.from, node.to)
        || nodes.some(n => /^(Blockquote|Table|FencedCode|CodeBlock|HTMLBlock)$/.test(n.name))) {
        return { reason: 'unsupportedConversion' };
    }
    const parent = node.parent;
    const item = node.name === 'ListItem' ? node
        : parent?.name === 'ListItem' && node.prevSibling?.name === 'ListMark' ? parent : undefined;
    const marker = item?.firstChild?.from ?? node.from;
    const start = lineRange(text, marker).from;
    if (/\S/.test(text.slice(start, marker))) return { reason: 'unsupportedConversion' };
    if (from < start || to > node.to) return { reason: 'crossBlock' };

    const heading = /Heading([1-6])$/.exec(node.name);
    const type: BlockType = heading ? `heading${heading[1]}` as BlockType
        : node.name === 'Task' ? 'todo'
        : item?.parent?.name === 'OrderedList' ? 'numberList'
        : item ? 'bulletList' : 'text';
    const mark = node.firstChild;
    const hasOpeningMark = node.name === 'Task' || node.name === 'ListItem' || node.name.startsWith('ATXHeading');
    const afterMark = hasOpeningMark ? mark?.to ?? node.from : node.from;
    const end = text[node.to - 1] === '\r' && text[node.to] === '\n' ? node.to - 1 : node.to;
    const bodyFrom = afterMark + /^[ \t]*/.exec(text.slice(afterMark, end))![0].length;
    let bodyTo = end;
    const last = node.lastChild;
    if (node.name.startsWith('SetextHeading') && last?.name === 'HeaderMark') {
        bodyTo = lineRange(text, last.from).from - 1;
        if (text[bodyTo - 1] === '\r') bodyTo--;
    } else if (node.name.startsWith('ATXHeading') && last?.name === 'HeaderMark' && last.from !== node.from) {
        bodyTo = last.from;
    }
    const indent = text.slice(start, marker);
    return { source: { type, node, item, from: start, to: end, bodyFrom, bodyTo, indent } };
}

function blockContainer(node: SyntaxNode): SyntaxNode | null {
    let parent = node.parent;
    while (parent && listNode.test(parent.name)) parent = parent.parent;
    return parent;
}

function sameNode(a: SyntaxNode, b: SyntaxNode | undefined): boolean {
    return a.name === b?.name && a.from === b.from && a.to === b.to;
}

type BlockChange = Pick<Edit, 'from' | 'to' | 'insert'>;
type PositionMap = (pos: number, side?: -1 | 1) => number;

function composeBlockChanges(text: string, changes: BlockChange[]) {
    const from = changes[0].from;
    let to = from, insert = '';
    for (const change of changes) {
        insert += text.slice(to, change.from) + change.insert;
        to = change.to;
    }
    const map: PositionMap = (pos, side = 1) => {
        let delta = 0;
        for (const change of changes) {
            if (pos < change.from || (pos === change.from && side < 0)) break;
            if (pos < change.to) return change.from + delta;
            delta += change.insert.length - (change.to - change.from);
        }
        return pos + delta;
    };
    return { from, to, insert, map };
}

function indentColumns(whitespace: string) {
    let column = 0;
    for (const ch of whitespace) column += ch === '\t' ? 4 - column % 4 : 1;
    return column;
}

function reduceIndent(text: string, from: number, to: number, columns: number): BlockChange[] {
    const changes: BlockChange[] = [];
    for (let start = from; start < to;) {
        const line = lineRange(text, start);
        const whitespace = /^[ \t]*/.exec(line.text)![0];
        if (whitespace) {
            let consumed = 0, column = 0;
            while (column < columns && consumed < whitespace.length) {
                column += whitespace[consumed++] === '\t' ? 4 - column % 4 : 1;
            }
            const remainder = ' '.repeat(Math.max(0, column - columns));
            const reduced = Math.max(0, indentColumns(whitespace) - columns);
            // Preserve the remaining whitespace unless a shifted tab stop would change its depth.
            if (indentColumns(remainder + whitespace.slice(consumed)) === reduced) {
                changes.push({ from: line.from, to: line.from + consumed, insert: remainder });
            } else {
                changes.push({ from: line.from, to: line.from + whitespace.length, insert: ' '.repeat(reduced) });
            }
        }
        start = line.to + 1;
    }
    return changes;
}

// Ignore list wrappers, which may legitimately split. Check the content, owner and
// displayed number around the edit against the intended conversion.
function blockStructure(text: string, syntax: Tree, source: ConversionSource, from: number, to: number,
    map: PositionMap = pos => pos, expectedOwner = (parent: SyntaxNode | null): [string?, number?] =>
        [parent?.name, parent ? map(parent.from) : undefined], restart?: SyntaxNode) {
    const structure: string[] = [];
    const numbers = new Map<number, number>();
    syntax.iterate({ from, to, enter(ref) {
        if (!ref.type.is('Block')) return false;
        const node = ref.node;
        let number: number | undefined;
        const list = node.parent;
        if (node.name === 'ListItem' && list?.name === 'OrderedList') {
            number = sameNode(node, restart) ? 1 : numbers.get(list.from) ?? Number(/^\s*(\d+)/.exec(text.slice(node.from))?.[1]);
            numbers.set(list.from, number + 1);
        }
        if (sameNode(node, source.node)) return false;
        if (node.name === 'Document' || listNode.test(node.name) || sameNode(node, source.item)) return;
        structure.push([node.name, map(node.from), map(node.to, -1),
            ...expectedOwner(blockContainer(node)), number].join(':'));
    } });
    return structure.join('\n');
}

function restartOrderedList(text: string, first: SyntaxNode | undefined, delimiter?: string): BlockChange[] {
    if (!first) return [];
    const changes: BlockChange[] = [];
    for (let item: SyntaxNode | null = first; item; item = delimiter ? item.nextSibling : null) {
        const mark = item.firstChild;
        if (mark?.name !== 'ListMark') break;
        const original = text.slice(mark.from, mark.to);
        const next = (item === first ? '1' : original.slice(0, -1)) + (delimiter ?? original.slice(-1));
        if (original === next) continue;
        const firstLine = lineRange(text, mark.from);
        const gap = /^[ \t]*/.exec(text.slice(mark.to, firstLine.to))![0];
        const column = indentColumns(text.slice(firstLine.from, mark.to).replace(/[^\t ]/g, ' '));
        const contentColumn = indentColumns(' '.repeat(column) + gap);
        const padding = contentColumn - column + original.length - next.length;
        const width = Math.min(Math.max(1, padding), 4);
        // Keep the marker's existing content column when Markdown permits that padding.
        changes.push({ from: mark.from, to: mark.to + gap.length, insert: next + ' '.repeat(width) });
        if (padding > width) changes.push(...reduceIndent(text, firstLine.to + 1, item.to, padding - width));
    }
    return changes;
}

function conversionPlan(text: string, syntax: Tree, source: ConversionSource, from: number, to: number, target: BlockType): Edit | null {
    if (target === source.type) {
        return { from: source.from, to: source.to, insert: text.slice(source.from, source.to), anchor: from, head: to };
    }
    const rawBody = text.slice(source.bodyFrom, source.bodyTo);
    if (/(?:^|\n)[ \t]*(?:\$\$|%%)/.test(rawBody)) return null;
    const heading = target.startsWith('heading');
    // A heading has one source line. Keep explicit breaks and list continuations.
    if (heading && (/(?: {2,}|\\)\r?\n/.test(rawBody) || (source.item && rawBody.includes('\n')))) return null;
    const normalizeBody = (body: string) => heading ? body.replace(/[ \t]*\r?\n[ \t]*/g, ' ') : body;
    const body = normalizeBody(rawBody);
    const listMark = source.item?.firstChild;
    const marker = listMark ? text.slice(listMark.from, listMark.to) : '';
    const bullet = /^[-+*]$/.test(marker) ? marker : '-';
    const mark = target === 'todo' ? bullet + ' [ ] ' : target === 'bulletList' ? bullet + ' '
        : target === 'numberList' ? '1. ' : heading ? '#'.repeat(Number(target.slice(-1))) + ' ' : '';
    const prefix = source.indent + mark;
    let outer = source.node;
    while (outer.parent && outer.parent.name !== 'Document') outer = outer.parent;
    const scopeFrom = outer.prevSibling?.from ?? outer.from;
    const scopeTo = outer.nextSibling?.to ?? outer.to;
    const container = blockContainer(source.item ?? source.node);
    const newline = text.slice(source.to, source.to + 2) === '\r\n' ? '\r\n' : '\n';
    const promotedItem = heading ? source.item : undefined;
    const firstChild = promotedItem && source.node.nextSibling;
    const contentColumn = indentColumns(text.slice(source.from, source.node.from).replace(/[^\t ]/g, ' '));
    const promoted = firstChild && promotedItem ? reduceIndent(text, lineRange(text, firstChild.from).from,
        promotedItem.to, contentColumn - indentColumns(source.indent)) : [];
    const restart = promotedItem?.parent?.name === 'OrderedList' ? promotedItem.nextSibling ?? undefined : undefined;
    const reset = restartOrderedList(text, restart);
    const lastChild = promotedItem?.lastChild;
    // A promoted ordered list and the following ordered list can share a delimiter.
    // Markdown needs a different delimiter to keep these two lists separate.
    const followingMark = restart?.firstChild;
    const alternativeReset = restart && followingMark && firstChild && lastChild?.name === 'OrderedList'
        ? restartOrderedList(text, restart, text[followingMark.to - 1] === '.' ? ')' : '.')
        : undefined;

    // Try the compact form, then blank separators when the target would merge with a neighbor.
    for (const numbering of alternativeReset ? [reset, alternativeReset] : [reset]) {
        for (const [before, after] of [['', ''], ['', newline], [newline, ''], [newline, newline]]) {
            const changes: BlockChange[] = [{
                from: source.from, to: source.to, insert: before + prefix + body + (firstChild ? '' : after),
            }, ...promoted];
            if (firstChild && promotedItem && after) {
                const end = text[promotedItem.to - 1] === '\r' ? promotedItem.to - 1 : promotedItem.to;
                changes.push({ from: end, to: end, insert: after });
            }
            changes.push(...numbering);
            const edit = composeBlockChanges(text, changes);
            const { updated, syntax: parsed } = parseReplacement(text, edit.from, edit.to, edit.insert, syntax);
            const start = source.from + before.length + prefix.length;
            const next = conversionSource(updated, start, start, parsed).source;
            if (next?.type !== target || next.bodyFrom !== start || next.bodyTo !== start + body.length) continue;
            const nextContainer = blockContainer(next.item ?? next.node);
            if (nextContainer?.name !== container?.name || nextContainer?.from !== container?.from) continue;
            const owner = (parent: SyntaxNode | null): [string?, number?] => {
                if (parent && sameNode(parent, promotedItem)) return [container?.name, container?.from];
                if (parent && next.item && sameNode(parent, source.item)) return [parent.name, next.item.from];
                return [parent?.name, parent ? edit.map(parent.from) : undefined];
            };
            const original = blockStructure(text, syntax, source, scopeFrom, scopeTo, edit.map, owner, restart);
            if (original !== blockStructure(updated, parsed, next, Math.min(scopeFrom, source.from), edit.map(scopeTo))) continue;
            const position = (pos: number) => start + normalizeBody(rawBody.slice(0, Math.max(0, pos - source.bodyFrom))).length;
            return { from: edit.from, to: edit.to, insert: edit.insert, anchor: position(from), head: position(to) };
        }
    }
    return null;
}

export function blockConversionOptions(text: string, from: number, to: number) {
    const syntax = tree(text);
    const { source, reason } = conversionSource(text, from, to, syntax);
    if (!source) return { type: blockAt(text, from).type, reason, targets: [] };
    // All six ATX markers have the same structure. Test a different level from the current one.
    const heading = source.type === 'heading1' ? 'heading2' : 'heading1';
    const allowsHeading = !!conversionPlan(text, syntax, source, from, to, heading);
    const targets = blockTypes.filter(target => target === source.type || (target.startsWith('heading')
        ? allowsHeading : !!conversionPlan(text, syntax, source, from, to, target)));
    return { type: source.type, targets, reason: undefined };
}

export function convertBlock(text: string, from: number, to: number, target: BlockType): Edit | null {
    const syntax = tree(text);
    const { source } = conversionSource(text, from, to, syntax);
    if (source) return conversionPlan(text, syntax, source, from, to, target);

    // The existing task shortcut also works at a caret on a blank line.
    const line = lineRange(text, from);
    if (target !== 'todo' || from !== to || line.text.trim()) return null;
    const withSlash = text.slice(0, line.to) + '/' + text.slice(line.to);
    const trigger = slashTrigger(withSlash, line.to + 1, false);
    const edit = trigger && slashEdit(withSlash, trigger, 'insert-todo', '- [ ] ');
    return edit ? { ...edit, to: edit.to - 1 } : null;
}
export interface Trigger { from: number; to: number; query: string }
function slashContinuesPath(before: string) {
    const token = /[^\s<>()[\]{}"'`，。！？；：、]+$/.exec(before)?.[0] ?? '';
    return /[\\/]/.test(token)
        || /^(?:\.{1,2}|~|[a-z]:|(?:https?|ftp|file|obsidian):|(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?)$/i.test(token);
}

export function slashTrigger(text: string, cursor: number, onlyEmpty: boolean): Trigger | null {
    const line = lineRange(text, cursor);
    if (cursor !== line.to) return null;
    const match = /\/([^/\s]*)$/.exec(line.text);
    if (!match) return null;
    const offset = line.from + match.index;
    const before = text.slice(line.from, offset);
    if ((onlyEmpty && before.trim()) || slashContinuesPath(before)) return null;
    if (protectedAt(text, offset)) return null;
    return { from: offset, to: cursor, query: match[1] };
}
export const blockCommands: Record<string, BlockType> = {
    'insert-text': 'text', 'insert-todo': 'todo', 'insert-bulletList': 'bulletList', 'insert-numberList': 'numberList',
    'insert-heading1': 'heading1', 'insert-heading2': 'heading2', 'insert-heading3': 'heading3',
    'insert-heading4': 'heading4', 'insert-heading5': 'heading5', 'insert-heading6': 'heading6',
};
export type SlashAction = 'insert' | 'convert';

export function slashHasContent(text: string, trigger: Trigger): boolean {
    const line = lineRange(text, trigger.from);
    return !!text.slice(line.from, trigger.from).replace(blockPrefix, '').trim();
}

function slashBlock(text: string, trigger: Trigger, line: ReturnType<typeof lineRange>) {
    const nodes = ancestors(text, trigger.from + 1);
    if (nodes.some(n => /^(Blockquote|Table|FencedCode|CodeBlock|HTMLBlock|SetextHeading[12])$/.test(n.name))) return null;
    const node = nodes.find(n => /^(Paragraph|Task|ATXHeading[1-6])$/.test(n.name));
    if (!node?.parent) return null;
    const item = node.parent.name === 'ListItem' && node.parent.from >= line.from ? node.parent : undefined;
    const container = item ? item.parent?.parent : node.parent;
    const block = item ?? node;
    if (!container || !/^(Document|ListItem)$/.test(container.name)) return null;
    const listContinuation = container.name === 'ListItem' && node.from < line.from;
    return { block, container, item, listContinuation };
}

// Reuse the note's parsed regions while checking each candidate in the menu.
function parseReplacement(text: string, from: number, to: number, insert: string, original = tree(text)) {
    const updated = text.slice(0, from) + insert + text.slice(to);
    const fragments = TreeFragment.applyChanges(TreeFragment.addTree(original), [
        { fromA: from, toA: to, fromB: from, toB: from + insert.length },
    ]);
    return { updated, syntax: markdown.parse(updated, fragments) };
}

function slashBlockFits(text: string, change: BlockChange, start: number, end: number, container: SyntaxNode,
    command: string, retained?: Pick<SyntaxNode, 'name' | 'from' | 'to'>, following?: SyntaxNode) {
    const { updated, syntax } = parseReplacement(text, change.from, change.to, change.insert);
    if (retained && !ancestors(updated, retained.from + 1, syntax).some(node =>
        node.name === retained.name && node.from === retained.from && node.to === retained.to)) return false;
    if (following) {
        const delta = change.from + change.insert.length - change.to;
        const next = ancestors(updated, following.from + delta + 1, syntax).find(node =>
            node.name === 'ListItem' && node.from === following.from + delta && node.to === following.to + delta);
        const owner = next?.parent?.parent;
        if (owner?.name !== container.name || owner.from !== container.from) return false;
    }
    const line = lineRange(updated, start);
    return ancestors(updated, start + 1, syntax).some(node => {
        if (command === 'insert-table' && node.name !== 'Table') return false;
        if (node.from < line.from || node.from > start || updated.slice(node.from, start).trim() || node.to > end || /^(BulletList|OrderedList)$/.test(node.name)) return false;
        const parent = node.name === 'ListItem' ? node.parent?.parent : node.parent;
        return parent?.name === container.name && parent.from === container.from;
    });
}

function listMarker(text: string) {
    return /^\s*([-+*]|\d{1,9}[.)])(?=[ \t]|$)/.exec(text)?.[1].replace(/^\d+/, '');
}

function preservesFollowingNumbers(text: string, item: SyntaxNode | undefined, marker: string | undefined) {
    const list = item?.parent;
    const next = item?.nextSibling;
    if (!item || list?.name !== 'OrderedList' || !next || marker === listMarker(lineRange(text, item.from).text)) return true;
    const number = (node: SyntaxNode) => Number(/^\s*(\d+)/.exec(lineRange(text, node.from).text)?.[1]);
    let expected = number(list.firstChild!);
    for (let sibling = list.firstChild; sibling && sibling.from < next.from; sibling = sibling.nextSibling) expected++;
    return number(next) === expected;
}

function insertHeadingAtListContinuation(text: string, line: ReturnType<typeof lineRange>, item: SyntaxNode, indent: string, template: string, target: BlockType): Edit | null {
    const headingName = 'ATXHeading' + target.slice(-1);
    const outer = item.parent?.parent;
    const plan = (padding: string): Edit | null => {
        const insert = padding + template;
        const { updated, syntax } = parseReplacement(text, line.from, line.to, insert);
        const start = line.from + padding.length;
        const cursor = line.from + insert.length;
        const heading = ancestors(updated, start + 1, syntax).find(n => n.name === headingName && n.from === start);
        const parent = heading?.parent;
        if (!parent) return null;

        if (parent.name === 'ListItem' && parent.from === item.from) {
            // Keep all of the old item's trailing content inside it.
            if (parent.to !== item.to + cursor - line.to) return null;
        } else if (parent.name !== outer?.name || parent.from !== outer.from
            || item.to !== line.to || !preservesFollowingNumbers(text, item, undefined)) {
            return null;
        }
        return { from: line.from, to: line.to, insert, anchor: cursor, head: cursor };
    };
    const atTypedIndent = plan(indent);
    if (atTypedIndent) return atTypedIndent;
    const mark = item.firstChild;
    if (mark?.name !== 'ListMark') return null;
    const markerLine = lineRange(text, mark.from);
    const firstBlock = mark.nextSibling;
    // Match the original item's content column, including the effect of tabs.
    const contentIndent = firstBlock && firstBlock.from <= markerLine.to
        ? text.slice(markerLine.from, firstBlock.from).replace(/[^ \t]/g, ' ')
        : ' '.repeat(mark.to - markerLine.from + 1);
    return contentIndent === indent ? null : plan(contentIndent);
}

function activeSlashLine(text: string, trigger: Trigger) {
    if (text.slice(trigger.from, trigger.to) !== '/' + trigger.query) return null;
    const line = lineRange(text, trigger.from);
    if (precedesBlockId(text, line.to) && !text.slice(line.from, trigger.from).trim()) return null;
    return trigger.to === line.to && !protectedAt(text, trigger.from + 1) ? line : null;
}

export function slashTextEdit(text: string, trigger: Trigger, insert: string): Edit | null {
    if (!insert || !activeSlashLine(text, trigger)) return null;
    const cursor = trigger.from + insert.length;
    return { from: trigger.from, to: trigger.to, insert, anchor: cursor, head: cursor };
}

interface BlockInsertPlan {
    from: number;
    to: number;
    container: SyntaxNode;
    indent: string;
    item?: SyntaxNode;
    following?: SyntaxNode;
    retained?: Pick<SyntaxNode, 'name' | 'from' | 'to'>;
    tail: string;
    before: string;
    allowBlankBefore: boolean;
}

export interface BlockInsertTarget extends BlockInsertPlan {
    retained?: SyntaxNode;
}

// A standalone ID following the last item belongs to the list as a whole.
function idAfterBlock(text: string, block: SyntaxNode) {
    const owner = block.name === 'ListItem' && !block.nextSibling ? block.parent : block;
    return owner && attachedBlockId(text, owner);
}

// Only the space directly between two siblings belongs to the list itself.
// A blank inside an item (before a child or continuation) has a different owner.
function listGapTarget(text: string, line: ReturnType<typeof lineRange>, syntax: Tree): BlockInsertTarget | null {
    const list = syntax.resolveInner(line.from, -1);
    const container = list.parent;
    if (!listNode.test(list.name) || !container || !/^(Document|ListItem)$/.test(container.name)) return null;
    const item = list.childBefore(line.from), following = list.childAfter(line.to);
    if (item?.name !== 'ListItem' || following?.name !== 'ListItem'
        || item.to >= line.from || following.from <= line.to) return null;
    const left = item.firstChild, right = following.firstChild;
    if (left?.name !== 'ListMark' || right?.name !== 'ListMark') return null;
    const indent = text.slice(lineRange(text, left.from).from, left.from);
    if (/[^ \t]/.test(indent) || indent !== text.slice(lineRange(text, right.from).from, right.from)) return null;
    return { from: line.from, to: line.to, container, indent, item, following, tail: '', before: '', allowBlankBefore: true };
}

/** Resolve the entire hovered paragraph, quote, or list item, including its children. */
export function blockInsertTarget(text: string, position: number): BlockInsertTarget | null {
    const line = lineRange(text, position);
    const start = line.from + /^[ \t]*/.exec(line.text)![0].length;
    const probe = Math.min(line.to, start + 1);
    const syntax = tree(text);
    if (protectedAt(text, probe, false, syntax) || /^(?:\$\$|%%)/.test(text.slice(start, line.to))) return null;
    const nodes = ancestors(text, probe, syntax);
    if (!line.text.trim()) {
        if (precedesBlockId(text, line.to)) return null;
        if (nodes.some(node => node.type.is('Block') && node.name !== 'Document')) return listGapTarget(text, line, syntax);
        if (line.text) return null;
        return { from: line.from, to: line.to, container: syntax.topNode, indent: '', tail: '', before: '', allowBlankBefore: true };
    }
    if (nodes.some(node => node.name === 'Table')) return null;
    const quote = [...nodes].reverse().find(node => node.name === 'Blockquote');
    const item = quote ? undefined : nodes.find(node => node.name === 'ListItem');
    const block = quote ?? item ?? nodes.find(node => textBlockNode.test(node.name));
    if (!block) return null;
    const container = blockContainer(block);
    if (!container || !/^(Document|ListItem)$/.test(container.name)) return null;
    const indent = text.slice(lineRange(text, block.from).from, block.from);
    if (/[^ \t]/.test(indent)) return null;
    const id = idAfterBlock(text, block);
    const end = lineRange(text, (id ?? block).to - 1).to;
    if (touchesProtectedLines(text, syntax, block.from, end) || precedesBlockId(text, end)
        || protectedAt(text, block.from, false, syntax)) return null;
    return { from: end, to: end, container, indent, item, retained: block, tail: '', before: id ? '\n\n' : '\n', allowBlankBefore: true };
}

// Typing /query can turn the first blank into a lazy list continuation. Mask it
// once per menu, preserving offsets for the next item and any trailing block ID.
const slashGaps = new WeakMap<Tree, { from: number; target: BlockInsertTarget | null }>();
function slashListGap(text: string, line: ReturnType<typeof lineRange>) {
    const syntax = tree(text);
    const cached = slashGaps.get(syntax);
    if (cached?.from === line.from) return cached.target;
    const nextItem = /(?:[ \t]*\n)+[ \t]*(?:[-+*]|\d{1,9}[.)])(?=[ \t\n]|$)/y;
    nextItem.lastIndex = line.to;
    const target = nextItem.test(text) ? listGapTarget(text, line,
        parseReplacement(text, line.from, line.to, ' '.repeat(line.text.length), syntax).syntax) : null;
    slashGaps.set(syntax, { from: line.from, target });
    return target;
}

export function slashEdit(text: string, trigger: Trigger, command: string, template: string, action: SlashAction = 'insert', cursorOffset = template.length): Edit | null {
    const line = activeSlashLine(text, trigger);
    if (!line) return null;
    const target = blockCommands[command];
    const hasContent = slashHasContent(text, trigger);
    if (action === 'convert') {
        if (!target || !hasContent) return null;
        const cleaned = text.slice(0, trigger.from) + text.slice(trigger.to);
        const edit = convertBlock(cleaned, trigger.from, trigger.from, target);
        if (!edit || edit.from > trigger.from || edit.to < trigger.from) return null;
        return { ...edit, to: edit.to + trigger.to - trigger.from };
    }
    const indent = /^[ \t]*/.exec(line.text)![0];
    if (trigger.from === line.from + indent.length) {
        const gap = slashListGap(text, line);
        if (gap && (!indent || indent === gap.indent)) {
            const edit = planBlockInsert(text, gap, command, template, cursorOffset);
            // Keep the existing indented heading fallback for automatic numbering.
            if (edit || !target?.startsWith('heading') || preservesFollowingNumbers(text, gap.item, undefined)) return edit;
            const continuation = slashBlock(text, trigger, line);
            return continuation?.listContinuation
                ? insertHeadingAtListContinuation(text, line, continuation.container, indent, template, target) : null;
        }
    }
    const location = slashBlock(text, trigger, line);
    if (!location) return null;
    const { block, container, item, listContinuation } = location;
    if (listContinuation) {
        // A slash on its own line can become a title without rewriting the list item.
        if (!target?.startsWith('heading') || trigger.from !== line.from + indent.length) return null;
        return insertHeadingAtListContinuation(text, line, container, indent, template, target);
    }
    if (item && !hasContent && item.to !== line.to) return null;
    if (!item && hasContent && block.to !== line.to) return null;
    const id = hasContent && idAfterBlock(text, block);
    const before = id ? '\n\n' : hasContent ? '\n' : '';
    // Keep a list item's continuation and children before a new sibling block.
    const from = hasContent ? trigger.from : line.from;
    const afterItem = item && hasContent && item.to > line.to ? item : undefined;
    const to = id ? lineRange(text, id.to - 1).to : afterItem ? lineRange(text, afterItem.to - 1).to : trigger.to;
    if (precedesBlockId(text, to) || touchesProtectedLines(text, tree(text), from, to)) return null;
    const tail = text.slice(trigger.to, to);
    const retained = afterItem && { name: afterItem.name, from: afterItem.from, to: afterItem.to - (trigger.to - trigger.from) };
    return planBlockInsert(text, { from, to, container, indent, item, retained, tail, before,
        allowBlankBefore: hasContent || block.from < line.from }, command, template, cursorOffset);
}

// Obsidian's reading view needs blank lines around a table and between a list
// and a sibling quote, callout or equation, even when GFM parses separate blocks.
export function blockLayout(text: string, command: string, template: string, previousEnd: number, nextStart: number, container?: SyntaxNode, gapItem?: SyntaxNode) {
    const afterList = previousEnd > 0 && (command === 'insert-math' || template.startsWith('> '))
        && (gapItem ?? ancestors(text, previousEnd).find(node => node.name === 'ListItem'));
    const table = command === 'insert-table';
    const separate = table || (afterList && !sameNode(afterList, container));
    const needsSeparator = separate && nextStart < text.length && lineRange(text, nextStart).text.trim();
    return {
        // A leading --- starts the note's properties rather than a horizontal rule.
        template: command === 'insert-divide' && previousEnd < 0 ? '***\n' : template,
        before: separate && previousEnd > 0 && lineRange(text, previousEnd).text.trim() ? '\n' : '',
        // A caret on the final pipe activates Obsidian's cell editor and consumes Undo.
        // Reuse the following line break, creating one only at the end of the note.
        after: needsSeparator || (table && nextStart > text.length) ? '\n' : '',
        cursorAdvance: table ? 1 : 0,
    };
}

export function planBlockInsert(text: string, plan: BlockInsertPlan, command: string, original: string, cursorOffset: number): Edit | null {
    const { from, to, container, indent, item, retained, tail, before, allowBlankBefore } = plan;
    const gapItem = plan.following ? item : undefined;
    const layout = blockLayout(text, command, original, before ? to : from - 1, to + 1, container, gapItem);
    let { template } = layout;
    if (gapItem) {
        const mark = listMarker(lineRange(text, gapItem.from).text);
        if ((mark === '*' || mark === '+') && (command === 'insert-todo' || command === 'insert-bulletList')) template = mark + template.slice(1);
        if (mark === ')' && command === 'insert-numberList') template = template.replace('1.', '1)');
    }
    const marker = listMarker(template);
    if (!preservesFollowingNumbers(text, item, marker)) return null;
    // Splitting a referenced list would silently retarget its ID to the tail.
    if (item?.nextSibling && item.parent && attachedBlockId(text, item.parent)
        && marker !== listMarker(lineRange(text, item.from).text)) return null;
    const nextHasContent = to < text.length && !!lineRange(text, to + 1).text.trim();
    const after = nextHasContent && !template.endsWith('\n') ? '\n' : '';
    const indentLines = (value: string) => value.replace(/\n(?=[\s\S])/g, '\n' + indent);
    // Obsidian recognizes a display math block at the same boundaries as a code fence.
    // Use a fence to check its position in the CommonMark parser.
    const probe = indentLines(command === 'insert-math' ? '```\n\n```' : template === '#' ? '#tag' : template || 'text');
    const indentedTemplate = indentLines(template);
    // An empty list item or quote can acquire a continuation once the user types.
    const filledProbe = nextHasContent && (marker || template.startsWith('> ')) ? probe + 'text' : undefined;
    const offset = cursorOffset + indent.length * (template.slice(0, Math.min(cursorOffset, template.length - 1)).split('\n').length - 1);
    const tryInsert = (preceding: string, following: string): Edit | null => {
        const prefix = tail + preceding + indent;
        const start = from + prefix.length;
        const fits = (body: string) => slashBlockFits(text, { from, to, insert: prefix + body + following },
            start, start + body.length, container, command, retained ?? gapItem, plan.following);
        if (!fits(probe) || (filledProbe && !fits(filledProbe))) return null;
        const cursor = start + offset + layout.cursorAdvance;
        return { from, to, insert: prefix + indentedTemplate + following, anchor: cursor, head: cursor };
    };
    if (layout.before || layout.after) return tryInsert(before.endsWith('\n\n') ? before : before + layout.before, layout.after);
    const compact = tryInsert(before, '') ?? (after ? tryInsert(before, after) : null);
    if (compact || !allowBlankBefore) return compact;
    const separated = before + '\n';
    return tryInsert(separated, '') ?? (after ? tryInsert(separated, after) : null);
}

export type DropSide = 'before' | 'after';

/** A drop reorders siblings. For an outer block, a nested destination represents its whole container. */
export function blockDropTarget(source: SyntaxNode, hovered: SyntaxNode): SyntaxNode | null {
    const parent = source.parent;
    if (!parent) return null;
    for (let target: SyntaxNode | null = hovered; target; target = target.parent) {
        if (sameNode(target, source)) return null;
        if (target.parent && sameNode(target.parent, parent)) return target.type.is('Block') ? target : null;
    }
    return null;
}

function codeContents(text: string, item: SyntaxNode) {
    const parts: string[] = [];
    item.cursor().iterate(node => {
        if (node.name === 'CodeText') parts.push(text.slice(node.from, node.to));
    });
    return parts;
}

function blockMoveMatches(text: string, updated: string, originalParent: SyntaxNode, root: SyntaxNode,
    expected: readonly { node: SyntaxNode; raw: string }[]) {
    const path: SyntaxNode[] = [];
    for (let node: SyntaxNode | null = originalParent; node; node = node.parent) path.unshift(node);
    let parsed: SyntaxNode | null = root;
    const unchanged = ({ node, raw }: { node: SyntaxNode; raw: string }, next: SyntaxNode) => {
        if (raw !== updated.slice(next.from, next.to) || node.toString() !== next.toString()) return false;
        if (node.name !== 'ListItem' || raw === text.slice(node.from, node.to)) return true;
        // The same tree shape can still hide a changed leading space in a code block.
        const before = codeContents(text, node), after = codeContents(updated, next);
        return before.length === after.length && before.every((value, i) => value === after[i]);
    };

    for (let depth = 0; depth < path.length; depth++) {
        if (parsed?.name !== path[depth].name) return false;
        const nextParent = path[depth + 1];
        let nextChild: SyntaxNode | null = parsed.firstChild;
        parsed = null;
        if (!nextParent) {
            for (const previous of expected) {
                if (!nextChild || !unchanged(previous, nextChild)) return false;
                nextChild = nextChild.nextSibling;
            }
            return !nextChild;
        }
        for (let prior = path[depth].firstChild; prior; prior = prior.nextSibling) {
            if (!nextChild) return false;
            if (sameNode(prior, nextParent)) parsed = nextChild;
            else if (!unchanged({ node: prior, raw: text.slice(prior.from, prior.to) }, nextChild)) return false;
            nextChild = nextChild.nextSibling;
        }
        if (nextChild) return false;
    }
    return false;
}

function renumberMovedItem(text: string, item: SyntaxNode, marker: string) {
    const mark = item.firstChild!;
    const prefix = text.slice(item.from, mark.from) + marker;
    const body = text.slice(mark.to, item.to);
    const oldWidth = mark.to - mark.from;
    if (oldWidth === marker.length || !body.includes('\n')) return prefix + body;

    const first = lineRange(text, mark.from);
    const indent = indentColumns(text.slice(first.from, mark.from));
    const gap = /^[ \t]*/.exec(body)![0];
    const contentColumn = (width: number) => {
        const end = indent + width;
        const start = indentColumns(' '.repeat(end) + gap);
        // Empty items and indented code use just one column after the list marker.
        return mark.to + gap.length === first.to || start > end + 4 ? end + 1 : start;
    };
    const base = contentColumn(oldWidth), delta = contentColumn(marker.length) - base;
    if (!delta) return prefix + body;
    return prefix + body.replace(/\n([ \t]+)/g, (match, whitespace: string, offset: number) => {
        const start = mark.to + offset + 1;
        const leaf = item.resolve(start + whitespace.length, -1);
        // Keep literal code whitespace, including tabs, separate from list indentation.
        const length = leaf.name === 'CodeText' ? Math.max(0, leaf.from - start) : whitespace.length;
        const columns = indentColumns(whitespace.slice(0, length));
        if (columns < base) return match; // Unindented lazy continuation.
        return '\n' + ' '.repeat(columns + delta) + whitespace.slice(length);
    });
}

/** Reorder line slices, then require the parsed Markdown to differ only by that sibling order. */
export function moveBlockEdit(text: string, source: SyntaxNode, target: SyntaxNode, side: DropSide): Edit | null {
    const parent = source.parent;
    if (!parent || !target.parent || !sameNode(parent, target.parent) || sameNode(source, target)) return null;
    const syntax = tree(text);
    if (touchesProtectedLines(text, syntax, source.from, source.to)
        || touchesProtectedLines(text, syntax, target.from, target.to)) return null;
    // Reorder each block with its ID and the original whitespace between them.
    // The parser still sees two nodes, so expand them again for validation.
    const siblings: SyntaxNode[] = [];
    const ids = new Map<number, SyntaxNode>();
    for (let node = parent.firstChild; node; node = node.nextSibling) {
        const previous = siblings[siblings.length - 1];
        if (previous && isBlockId(text, node)) {
            if (ids.has(previous.from)) return null;
            ids.set(previous.from, node);
        } else siblings.push(node);
    }
    const sourceIndex = siblings.findIndex(node => sameNode(node, source));
    const targetIndex = siblings.findIndex(node => sameNode(node, target));
    if (sourceIndex < 0 || targetIndex < 0) return null;
    const destination = targetIndex + Number(side === 'after') - Number(sourceIndex < targetIndex);
    if (sourceIndex === destination) return null;

    const first = Math.min(sourceIndex, destination), last = Math.max(sourceIndex, destination);
    const slots = siblings.slice(first, last + 1).map(node => ({
        node, from: lineRange(text, node.from).from, to: lineRange(text, blockWithIdEnd(text, node) - 1).to,
    }));
    if (slots.some(({ node, from, to }, i) => !node.type.is('Block') || /[^ \t]/.test(text.slice(from, node.from))
        || (precedesBlockId(text, to) && !idAfterBlock(text, node)) || isBlockId(text, node)
        || (i + 1 < slots.length && to >= slots[i + 1].from))) return null;

    const reordered = [...slots];
    const [moved] = reordered.splice(sourceIndex - first, 1);
    reordered.splice(destination - first, 0, moved);
    const parts = reordered.map(({ node, from, to }, index) => {
        const slotMark = parent.name === 'OrderedList' ? slots[index].node.firstChild : null;
        const raw = slotMark ? renumberMovedItem(text, node, text.slice(slotMark.from, slotMark.to))
            : text.slice(node.from, node.to);
        return { node, raw, lineText: text.slice(from, node.from) + raw + text.slice(node.to, to), leading: node.from - from };
    });
    const expected: { node: SyntaxNode; raw: string }[] = [];
    for (let i = 0; i < siblings.length; i++) {
        const node = siblings[i];
        const entry = parts[i - first] ?? { node, raw: text.slice(node.from, node.to) };
        expected.push(entry);
        const id = ids.get(entry.node.from);
        if (id) expected.push({ node: id, raw: text.slice(id.from, id.to) });
    }
    const from = slots[0].from, to = slots[slots.length - 1].to;

    const render = (separate: boolean): Edit | null => {
        let insert = separate && from > 0 && !text.slice(0, from).endsWith('\n\n') ? '\n' : '';
        let cursor = from;
        for (let i = 0; i < parts.length; i++) {
            if (i === destination - first) cursor = from + insert.length + parts[i].leading;
            insert += parts[i].lineText;
            if (i + 1 < parts.length) {
                const gap = text.slice(slots[i].to, slots[i + 1].from);
                insert += separate && gap === '\n' ? '\n\n' : gap;
            }
        }
        if (separate && to < text.length && !text.startsWith('\n\n', to)) insert += '\n';
        const result = parseReplacement(text, from, to, insert, syntax);
        if (!preservesProtectedLines(text, syntax, result.updated, result.syntax)) return null;
        return blockMoveMatches(text, result.updated, parent, result.syntax.topNode, expected)
            ? { from, to, insert, anchor: cursor, head: cursor } : null;
    };
    return render(false) ?? (listNode.test(parent.name) ? null : render(true));
}

export type Format = 'bold' | 'italic' | 'strike' | 'code' | 'highlight' | 'underline' | 'math';
export type FormatState = 'on' | 'off' | 'mixed';
const nodeNames: Record<string, string> = { bold: 'StrongEmphasis', italic: 'Emphasis', strike: 'Strikethrough', code: 'InlineCode' };
const marks = { bold: '**', italic: '*', strike: '~~', code: '`', highlight: '==' };
type InlineSpan = { from: number; to: number; start: number; end: number };

function inlineContainer(text: string, from: number, to: number): SyntaxNode | null {
    if (from < 0 || from >= to || to > text.length || /[\r\n]/.test(text.slice(from, to))) return null;
    const syntax = tree(text);
    if (protectedAt(text, from, false, syntax) || /^\s*(?:\$\$|%%)/.test(lineRange(text, from).text)) return null;

    // An inline edit can belong to a paragraph even when the block spans several source lines.
    let node: SyntaxNode | null = syntax.resolveInner(from, 1);
    while (node && !textBlockNode.test(node.name)) node = node.parent;
    if (!node || from < node.from || to > node.to) return null;
    for (let parent = node.parent; parent; parent = parent.parent) {
        if (parent.name === 'Blockquote' || parent.name === 'Table') return null;
    }
    const first = node.firstChild, last = node.lastChild;
    if (first?.from === node.from && /^(HeaderMark|TaskMarker)$/.test(first.name) && from < first.to) return null;
    if (last?.name === 'HeaderMark' && last.from > node.from && to > last.from) return null;
    return node;
}

// Check the surrounding Markdown separately from the wrapper being added/removed.
function wrapperContextSafe(text: string, from: number, to: number) {
    if (from < 0 || to > text.length || from >= to || text.slice(from, to).includes('\n')) return false;
    const clean = text.slice(0, from) + 'x' + text.slice(to);
    if (!inlineContainer(clean, from, from + 1)) return false;
    const line = lineRange(clean, from);
    if (/\[\[|\]\]|%%/.test(line.text)) return false;
    // Inline HTML tags are siblings of their text in CommonMark, not ancestors.
    let html = false;
    tree(clean).iterate({ from: line.from, to: line.to, enter(n) { if (/HTML/.test(n.name)) html = true; } });
    if (html) return false;
    return !ancestors(clean, from + 1).some(n => /Code|HTML|Link|Image|Autolink/.test(n.name));
}
function escaped(text: string, pos: number) {
    let slashes = 0;
    while (pos > 0 && text[--pos] === '\\') slashes++;
    return slashes % 2 === 1;
}
function mathSpans(text: string, from: number, to: number): InlineSpan[] {
    const ranges: InlineSpan[] = [];
    let offset = 0;
    for (const line of text.split('\n')) {
        let start = -1;
        // Display math is deliberately not treated as an inline wrapper.
        if (!line.includes('$$')) for (let i = 0; i < line.length; i++) {
            if (line[i] !== '$' || escaped(line, i)) continue;
            if (start < 0) {
                if (i + 1 < line.length && !/\s/.test(line[i + 1])) start = i;
            } else if (i > start + 1 && !/\s/.test(line[i - 1])) {
                if (offset + start < to && offset + i + 1 > from && wrapperContextSafe(text, offset + start, offset + i + 1)) {
                    ranges.push({ from: offset + start + 1, to: offset + i, start: offset + start, end: offset + i + 1 });
                }
                start = -1;
            }
        }
        offset += line.length + 1;
    }
    return ranges;
}
function spans(text: string, format: Format, from = 0, to = text.length) {
    if (format === 'math') return mathSpans(text, from, to);
    if (format === 'underline') {
        const ranges: InlineSpan[] = [];
        const re = /<u>([^<>\n]+)<\/u>/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(text))) {
            const start = m.index, end = start + m[0].length;
            if (start >= to || end <= from) continue;
            const clean = text.slice(0, start) + 'x' + text.slice(end);
            if (inlineSafe(clean, start, start + 1)) ranges.push({ from: start + 3, to: end - 4, start, end });
        }
        return ranges;
    }
    const ranges: { from: number; to: number; start: number; end: number }[] = [];
    tree(text).iterate({ enter(n) {
        if (n.name !== nodeNames[format]) return;
        const node = n.node, first = node.firstChild, last = node.lastChild;
        if (first && last) ranges.push({ from: first.to, to: last.from, start: node.from, end: node.to });
    } });
    if (format === 'highlight') {
        const re = /==([^=\n]+)==/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(text))) ranges.push({ from: m.index + 2, to: m.index + m[0].length - 2, start: m.index, end: m.index + m[0].length });
    }
    return ranges;
}
export function formatState(text: string, from: number, to: number, format: Format): FormatState {
    const ranges = spans(text, format, from, to);
    if (ranges.some(r => (r.from <= from && r.to >= to) || (r.start === from && r.end === to))) return 'on';
    return ranges.some(r => r.start < to && r.end > from) ? 'mixed' : 'off';
}
function inlineSafe(text: string, from: number, to: number) {
    if (!inlineContainer(text, from, to) || /\\/.test(text.slice(from, to)) || text[from - 1] === '\\' || protectedAt(text, from) || protectedAt(text, to - 1)) return false;
    let safe = true;
    tree(text).iterate({ from, to, enter(n) {
        if (/Link|Image|InlineCode|HTML/.test(n.name) && n.from < to && n.to > from) safe = false;
        if (/Emphasis|Strikethrough/.test(n.name) && n.from < to && n.to > from) {
            const first = n.node.firstChild, last = n.node.lastChild;
            if (first && last && !((from <= n.from && to >= n.to) || (from >= first.to && to <= last.from))) safe = false;
        }
    } });
    return safe;
}
function validInlineEdit(text: string, edit: Edit, added?: Format | 'link'): Edit | null {
    const updated = text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
    const end = edit.from + edit.insert.length;
    let before = inlineContainer(text, edit.from, edit.to), after = inlineContainer(updated, edit.from, end);
    if (!before || !after) return null;
    // Keep the edited text in the same Markdown block and enclosing list structure.
    const delta = end - edit.to;
    for (; before && after; before = before.parent, after = after.parent) {
        if (before.name !== after.name || before.from !== after.from || before.to + delta !== after.to) return null;
    }
    if (before || after) return null;
    if (added === 'link') {
        const link = markdownLink(updated, edit.anchor, edit.head);
        if (link?.from !== edit.from || link.to !== end) return null;
    } else if (added && !spans(updated, added, edit.from, end).some(r => r.start === edit.from && r.end === end)) return null;
    return edit;
}
export function toggleFormat(text: string, from: number, to: number, format: Format): Edit | null {
    if (format === 'underline') return toggleUnderline(text, from, to);
    if (format === 'math') return toggleInlineMath(text, from, to);
    const exactCode = spans(text, 'code').find(r => (r.from === from && r.to === to) || (r.start === from && r.end === to));
    if (format === 'code' && exactCode) return validInlineEdit(text, { from: exactCode.start, to: exactCode.end, insert: text.slice(exactCode.from, exactCode.to), anchor: exactCode.start, head: exactCode.start + exactCode.to - exactCode.from });
    if (!inlineSafe(text, from, to)) return null;
    const ranges = spans(text, format), containing = ranges.find(r => r.from <= from && r.to >= to);
    if (containing) {
        const r = containing;
        // Splitting a wrapper at an arbitrary point can change Markdown delimiter rules.
        if (r.from !== from || r.to !== to) return null;
        return validInlineEdit(text, { from: r.start, to: r.end, insert: text.slice(from, to), anchor: r.start, head: r.start + to - from });
    }
    let content = text.slice(from, to);
    const inner = ranges.filter(r => r.start >= from && r.end <= to);
    const full = inner.length === 1 && inner[0].start === from && inner[0].end === to;
    for (const r of inner.sort((a, b) => b.start - a.start)) {
        content = content.slice(0, r.start - from) + text.slice(r.from, r.to) + content.slice(r.end - from);
    }
    let mark = marks[format];
    if (!content.trim() || /^\s|\s$/.test(content)) return null;
    if (format === 'code') {
        if (formatState(text, from, to, 'bold') !== 'off' || formatState(text, from, to, 'italic') !== 'off') return null;
        const runs = content.match(/`+/g) ?? [];
        mark = '`'.repeat(Math.max(0, ...runs.map(r => r.length)) + 1);
        if (content.startsWith('`') || content.endsWith('`')) content = ' ' + content + ' ';
    }
    const insert = full ? content : mark + content + mark;
    const offset = full ? 0 : mark.length;
    return validInlineEdit(text, { from, to, insert, anchor: from + offset, head: from + insert.length - offset }, full ? undefined : format);
}
export function markdownLink(text: string, from: number, to: number) {
    let result: { from: number; to: number; label: string; url: string } | undefined;
    tree(text).iterate({ enter(n) {
        if (n.name !== 'Link' || n.from > from || n.to < to) return;
        const raw = text.slice(n.from, n.to), m = /^\[([^[\]\n]+)\]\(([^\s()]+)\)$/.exec(raw);
        if (m) result = { from: n.from, to: n.to, label: m[1], url: m[2] };
    } });
    return result;
}

interface LinkTarget { from: number; to: number; label: string; url?: string }

export function selectionLink(text: string, from: number, to: number): LinkTarget | null {
    const existing = markdownLink(text, from, to);
    if (existing) return existing;
    const label = text.slice(from, to);
    if (!inlineSafe(text, from, to) || /[[\]\\]/.test(label)) return null;
    const target = { from, to, label };
    return editSelectionLink(text, target, '#') ? target : null;
}

export function editSelectionLink(text: string, target: LinkTarget, url: string): Edit | null {
    const { from, to, label } = target;
    const insert = `[${label}](${url})`;
    const edit = { from, to, insert, anchor: from + 1, head: from + 1 + label.length };
    // Replacing a destination in an existing link keeps the same label and delimiters.
    return target.url === undefined ? validInlineEdit(text, edit, 'link') : edit;
}

/** Shared by the toolbar and the existing underline command. */
export function toggleUnderline(text: string, from: number, to: number): Edit | null {
    const selected = text.slice(from, to);
    if (!selected || selected.includes('\n')) return null;
    const ranges = spans(text, 'underline', from, to);
    const exact = ranges.find(r => (r.from === from && r.to === to) || (r.start === from && r.end === to));
    if (exact) {
        return validInlineEdit(text, { from: exact.start, to: exact.end, insert: text.slice(exact.from, exact.to), anchor: exact.start, head: exact.start + exact.to - exact.from });
    }
    if (ranges.some(r => r.start < to && r.end > from) || !inlineSafe(text, from, to) || /[<>]/.test(selected)) return null;
    return validInlineEdit(text, { from, to, insert: `<u>${selected}</u>`, anchor: from + 3, head: to + 3 }, 'underline');
}

/** Wrap TeX verbatim; only unwrap a complete formula, never split its delimiters. */
export function toggleInlineMath(text: string, from: number, to: number): Edit | null {
    const selected = text.slice(from, to), ranges = mathSpans(text, from, to);
    if (!selected || /^\s|\s$/.test(selected) || selected.includes('\n')) return null;
    const exact = ranges.find(r => (r.from === from && r.to === to) || (r.start === from && r.end === to));
    if (exact) {
        return validInlineEdit(text, { from: exact.start, to: exact.end, insert: text.slice(exact.from, exact.to), anchor: exact.start, head: exact.start + exact.to - exact.from });
    }
    if (!wrapperContextSafe(text, from, to) || ranges.some(r => r.start < to && r.end > from)) return null;
    for (let i = 0; i < selected.length; i++) if (selected[i] === '$' && !escaped(selected, i)) return null;
    let safe = true;
    tree(text).iterate({ from, to, enter(n) {
        if (/Code|HTML|Link|Image|Autolink/.test(n.name) && n.from < to && n.to > from) safe = false;
    } });
    if (!safe) return null;
    return validInlineEdit(text, { from, to, insert: `$${selected}$`, anchor: from + 1, head: to + 1 }, 'math');
}
