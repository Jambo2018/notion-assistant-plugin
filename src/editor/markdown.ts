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
    const from = text.lastIndexOf('\n', pos - 1) + 1;
    const next = text.indexOf('\n', pos);
    return { from, to: next < 0 ? text.length : next, text: text.slice(from, next < 0 ? text.length : next) };
}
function ancestors(text: string, pos: number, syntax = tree(text)): SyntaxNode[] {
    const nodes: SyntaxNode[] = [];
    for (let n: SyntaxNode | null = syntax.resolveInner(pos, -1); n; n = n.parent) nodes.push(n);
    return nodes;
}
export function protectedAt(text: string, pos: number, inline = true, syntax?: Tree) {
    // Frontmatter and Obsidian math are not part of the CommonMark grammar.
    if (/^---\r?\n/.test(text)) {
        const end = text.indexOf('\n---', 4);
        if (end < 0 || pos <= end + 4) return true;
    }
    const before = text.slice(0, lineRange(text, pos).from);
    if ((before.match(/^\s*\$\$\s*$/gm)?.length ?? 0) % 2 || (before.match(/%%/g)?.length ?? 0) % 2) return true;
    const line = lineRange(text, pos);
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
export function convertBlock(text: string, from: number, to: number, target: BlockType): Edit | null {
    const b = blockAt(text, from);
    if (to > b.to || b.reason) return null;
    if (b.indent && (target === 'text' || target.startsWith('heading'))) return null;
    return changeBlockType(b, from, to, target);
}
function changeBlockType(b: ReturnType<typeof blockAt>, from: number, to: number, target: BlockType): Edit {
    const mark = target === 'todo' ? '- [ ] ' : target === 'bulletList' ? '- ' : target === 'numberList' ? '1. ' : target.startsWith('heading') ? '#'.repeat(Number(target.slice(-1))) + ' ' : '';
    const prefix = b.type === target ? b.prefix : b.indent + mark;
    const anchor = b.from + prefix.length + Math.max(0, from - b.from - b.prefix.length);
    const head = b.from + prefix.length + Math.max(0, to - b.from - b.prefix.length);
    return { from: b.from, to: b.to, insert: prefix + b.body, anchor, head };
}
export interface Trigger { from: number; to: number; query: string }
function slashContinuesPath(before: string) {
    const token = /[^\s<>()\[\]{}"'`，。！？；：、]+$/.exec(before)?.[0] ?? '';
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
function parseReplacement(text: string, from: number, to: number, insert: string) {
    const updated = text.slice(0, from) + insert + text.slice(to);
    const fragments = TreeFragment.applyChanges(TreeFragment.addTree(tree(text)), [
        { fromA: from, toA: to, fromB: from, toB: from + insert.length },
    ]);
    return { updated, syntax: markdown.parse(updated, fragments) };
}

function slashBlockFits(text: string, change: Pick<Edit, 'from' | 'to' | 'insert'>, start: number, end: number, container: SyntaxNode, retainedItem?: Pick<SyntaxNode, 'from' | 'to'>) {
    const { updated, syntax } = parseReplacement(text, change.from, change.to, change.insert);
    if (retainedItem && !ancestors(updated, retainedItem.from + 1, syntax).some(node =>
        node.name === 'ListItem' && node.from === retainedItem.from && node.to === retainedItem.to)) return false;
    const line = lineRange(updated, start);
    return ancestors(updated, start + 1, syntax).some(node => {
        if (node.from < line.from || node.from > start || updated.slice(node.from, start).trim() || node.to > end || /^(BulletList|OrderedList)$/.test(node.name)) return false;
        const parent = node.name === 'ListItem' ? node.parent?.parent : node.parent;
        return parent?.name === container.name && parent.from === container.from;
    });
}

function listMarker(text: string) {
    return /^\s*([-+*]|\d{1,9}[.)])(?=[ \t])/.exec(text)?.[1].replace(/^\d+/, '');
}

function preservesFollowingNumbers(text: string, item: SyntaxNode | undefined, marker: string | undefined) {
    const list = item?.parent;
    const next = item?.nextSibling;
    if (list?.name !== 'OrderedList' || !next || marker === listMarker(lineRange(text, item!.from).text)) return true;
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

export function slashEdit(text: string, trigger: Trigger, command: string, template: string, action: SlashAction = 'insert', cursorOffset = template.length): Edit | null {
    if (text.slice(trigger.from, trigger.to) !== '/' + trigger.query) return null;
    const line = lineRange(text, trigger.from);
    if (trigger.to !== line.to || protectedAt(text, trigger.from + 1)) return null;
    const location = slashBlock(text, trigger, line);
    if (!location) return null;
    const { block, container, item, listContinuation } = location;
    const hasContent = slashHasContent(text, trigger);
    const indent = /^[ \t]*/.exec(line.text)![0];
    const target = blockCommands[command];
    if (listContinuation) {
        // A slash on its own line can become a title without rewriting the list item.
        if (action !== 'insert' || !target?.startsWith('heading') || trigger.from !== line.from + indent.length) return null;
        return insertHeadingAtListContinuation(text, line, container, indent, template, target);
    }
    if (action === 'convert') {
        if (!target || !hasContent || block.from < line.from || block.to !== line.to) return null;
        if (item && container.name === 'ListItem' && (target === 'text' || target.startsWith('heading'))) return null;
        const { updated, syntax } = parseReplacement(text, trigger.from, trigger.to, '');
        const b = blockAt(updated, trigger.from, syntax);
        // The parser can identify an independent paragraph or heading inside a list item,
        // even if its parent item has other paragraphs or child blocks.
        if (b.reason && (item || !['listWithContinuation', 'listWithChildren'].includes(b.reason))) return null;
        const edit = { ...changeBlockType(b, trigger.from, trigger.from, target), to: trigger.to };
        const start = edit.from + indent.length;
        if (!preservesFollowingNumbers(text, item, listMarker(edit.insert))
            || !slashBlockFits(text, edit, start, edit.from + edit.insert.length, container)) return null;
        return edit;
    }

    if (item && !hasContent && item.to !== line.to) return null;
    if (!item && hasContent && block.to !== line.to) return null;
    const marker = listMarker(template);
    if (!preservesFollowingNumbers(text, item, marker)) return null;
    const before = hasContent ? '\n' : '';
    // Keep a list item's continuation and children before a new sibling block.
    const from = hasContent ? trigger.from : line.from;
    const afterItem = item && hasContent && item.to > line.to ? item : undefined;
    const to = afterItem ? lineRange(text, afterItem.to - 1).to : trigger.to;
    const itemTail = text.slice(trigger.to, to);
    const retainedItem = afterItem && { from: afterItem.from, to: afterItem.to - (trigger.to - trigger.from) };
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
    const plan = (preceding: string, following: string): Edit | null => {
        const prefix = itemTail + preceding + indent;
        const start = from + prefix.length;
        const fits = (body: string) => slashBlockFits(text, { from, to, insert: prefix + body + following }, start, start + body.length, container, retainedItem);
        if (!fits(probe) || (filledProbe && !fits(filledProbe))) return null;
        const cursor = start + offset;
        return { from, to, insert: prefix + indentedTemplate + following, anchor: cursor, head: cursor };
    };
    const compact = plan(before, '') ?? (after ? plan(before, after) : null);
    if (compact || (!hasContent && block.from >= line.from)) return compact;
    const separated = before + '\n';
    return plan(separated, '') ?? (after ? plan(separated, after) : null);
}

export type Format = 'bold' | 'italic' | 'strike' | 'code' | 'highlight' | 'underline' | 'math';
export type FormatState = 'on' | 'off' | 'mixed';
const nodeNames: Record<string, string> = { bold: 'StrongEmphasis', italic: 'Emphasis', strike: 'Strikethrough', code: 'InlineCode' };
const marks = { bold: '**', italic: '*', strike: '~~', code: '`', highlight: '==' };
type InlineSpan = { from: number; to: number; start: number; end: number };

// Check the surrounding Markdown separately from the wrapper being added/removed.
function wrapperContextSafe(text: string, from: number, to: number) {
    if (from < 0 || to > text.length || from >= to || text.slice(from, to).includes('\n')) return false;
    const clean = text.slice(0, from) + 'x' + text.slice(to);
    if (protectedAt(clean, from, false) || blockAt(clean, from).reason) return false;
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
export function inlineSafe(text: string, from: number, to: number) {
    if (from === to || /\\/.test(text.slice(from, to)) || text[from - 1] === '\\' || text.slice(from, to).includes('\n') || protectedAt(text, from) || protectedAt(text, Math.max(from, to - 1))) return false;
    if (blockAt(text, from).reason || lineRange(text, from).to < to) return false;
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
function validInlineEdit(text: string, edit: Edit, added?: Format): Edit | null {
    const updated = text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
    const before = blockAt(text, edit.from), after = blockAt(updated, edit.from);
    if (after.reason || before.type !== after.type) return null;
    if (added && !spans(updated, added, edit.from, edit.from + edit.insert.length).some(r => r.start === edit.from && r.end === edit.from + edit.insert.length)) return null;
    return edit;
}
export function toggleFormat(text: string, from: number, to: number, format: Format): Edit | null {
    if (format === 'underline') return toggleUnderline(text, from, to);
    if (format === 'math') return toggleInlineMath(text, from, to);
    if (blockAt(text, from).reason) return null;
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
        const raw = text.slice(n.from, n.to), m = /^\[([^\[\]\n]+)\]\(([^\s()]+)\)$/.exec(raw);
        if (m) result = { from: n.from, to: n.to, label: m[1], url: m[2] };
    } });
    return result;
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
