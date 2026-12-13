import type { SyntaxNode, Tree } from '@lezer/common';

// The GFM parser has no nodes for properties, %% comments or display math.
// Index whole source lines, including both delimiters and any intervening blank lines.
interface Region { from: number; to: number }
const byTree = new WeakMap<Tree, Region[]>();

function inLiteral(syntax: Tree, from: number): boolean {
    for (let node: SyntaxNode | null = syntax.resolveInner(from + 1, -1); node; node = node.parent) {
        if (/^(FencedCode|CodeBlock|InlineCode|HTMLBlock)$/.test(node.name)) return true;
    }
    return false;
}

function regions(text: string, syntax: Tree) {
    const cached = byTree.get(syntax);
    if (cached) return cached;
    const ranges: Region[] = [];
    byTree.set(syntax, ranges);
    const markers = /%%|\$\$/g;
    if (/^\uFEFF?---[ \t]*\r?\n/.test(text)) {
        // Match the newline before the closing marker even when the properties are empty.
        const close = /\n---[ \t]*\r?(?=\n|$)/.exec(text);
        const to = close ? close.index + close[0].length : text.length;
        ranges.push({ from: 0, to });
        markers.lastIndex = to;
    }
    let open: { marker: string; from: number } | undefined;
    for (let match; (match = markers.exec(text));) {
        const pos = match.index;
        if (open && match[0] !== open.marker) continue;
        let escapes = 0;
        while (text[pos - escapes - 1] === '\\') escapes++;
        if (escapes % 2 || inLiteral(syntax, pos)) continue;
        if (!open) {
            open = { marker: match[0], from: text.lastIndexOf('\n', pos - 1) + 1 };
        } else {
            const end = text.indexOf('\n', markers.lastIndex);
            ranges.push({ from: open.from, to: end < 0 ? text.length : end });
            open = undefined;
        }
    }
    if (open) ranges.push({ from: open.from, to: text.length });
    return ranges;
}

export function touchesProtectedLines(text: string, syntax: Tree, from: number, to = from) {
    const ranges = regions(text, syntax);
    let lo = 0, hi = ranges.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (ranges[mid].to < from) lo = mid + 1;
        else hi = mid;
    }
    return lo < ranges.length && ranges[lo].from <= to;
}

// Moving across a protected region is safe only if it survives intact. The gaps
// between GFM siblings can themselves be part of a comment or an equation.
export function preservesProtectedLines(text: string, syntax: Tree, updated: string, parsed: Tree) {
    const before = regions(text, syntax), after = regions(updated, parsed);
    return before.length === after.length && before.every(({ from, to }, i) =>
        text.slice(from, to) === updated.slice(after[i].from, after[i].to));
}

export function isBlockId(text: string, node: SyntaxNode | null): node is SyntaxNode {
    return node?.name === 'Paragraph' && text[node.from] === '^'
        && /^\^[a-zA-Z0-9-]+[ \t]*\r?$/.test(text.slice(node.from, node.to));
}

/** An independently written ^id belongs to the preceding block, not to a new paragraph. */
export function attachedBlockId(text: string, node: SyntaxNode) {
    const next = node.nextSibling;
    return isBlockId(text, next) ? next : undefined;
}

export function blockWithIdEnd(text: string, node: SyntaxNode) {
    return attachedBlockId(text, node)?.to ?? node.to;
}

/** A caret or plus inside the gap before an ID must not reassign the reference. */
export function precedesBlockId(text: string, pos: number) {
    const next = /(?:[ \t]*\r?\n)+[ \t]*\^[a-zA-Z0-9-]+[ \t]*\r?(?=\n|$)/y;
    next.lastIndex = pos;
    return next.test(text);
}
