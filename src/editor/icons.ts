import { setIcon } from 'obsidian';
// Obsidian supplies Lucide. A text fallback also works on older supported hosts.
const icons: Record<string, string> = {
    text: 'type', todo: 'list-checks', todoList: 'list-checks', bulletList: 'list', numberList: 'list-ordered', linkBookMark: 'bookmark',
    highlight: 'highlighter', strike: 'strikethrough', italic: 'italic', italics: 'italic', underline: 'underline', math: 'sigma',
    divide: 'minus', code: 'code', table: 'table', embed: 'file-input', tag: 'tag', quote: 'quote',
};
export function icon(el: HTMLElement, name: string, label = '•') {
    const id = icons[name] ?? (/-call-out$/.test(name) ? 'message-square' : name).replace(/^heading(\d)$/, 'heading-$1');
    setIcon(el, `lucide-${id}`);
    if (!el.querySelector('svg')) setIcon(el, id);
    if (!el.querySelector('svg')) el.textContent = label;
    el.setAttribute('aria-hidden', 'true');
}
