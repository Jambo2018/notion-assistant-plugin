import { CODE_LAN, CONTENT_MAP } from '../constants';
import { t } from '../i18n';
import { BlockInsertTarget, Edit, lineRange, planBlockInsert, slashEdit, SlashAction, Trigger } from './markdown';

export const templates: Record<string, string> = {
    'insert-text': '', 'insert-todo': '- [ ] ', 'insert-bulletList': '- ', 'insert-numberList': '1. ',
    'insert-quote': '> ', 'insert-code': '```\n\n```', 'insert-math': '$$\n\n$$',
    'insert-divide': '---\n', 'insert-tag': '#', 'insert-embed': '![[]]',
};
for (let n = 1; n <= 6; n++) templates[`insert-heading${n}`] = '#'.repeat(n) + ' ';
for (const [key, value] of Object.entries(CONTENT_MAP)) {
    if (key.endsWith('Callout')) templates[`insert-${key.replace(/Callout$/, '')}-callout`] = value;
}
export function bookmarkTemplate(fields = '') {
    return `\`\`\`${CODE_LAN}\n${fields}\n\`\`\`\n`;
}

function commandTemplate(command: string, custom?: string) {
    return custom ?? (command === 'insert-table'
        ? `| ${t('tableColumn', { number: 1 })} | ${t('tableColumn', { number: 2 })} |\n| --- | --- |\n|  |  |`
        : templates[command]);
}

function templateCursor(command: string, template: string) {
    return command === 'insert-code' ? 4 : command === 'insert-math' ? 3 : command === 'insert-embed' ? template.length - 2 : template.length;
}

export function insertBlockEdit(text: string, target: BlockInsertTarget, command: string, custom?: string): Edit | null {
    const template = commandTemplate(command, custom);
    return template === undefined ? null : planBlockInsert(text, target, command, template, templateCursor(command, template));
}

export function insertEdit(text: string, from: number, to: number, command: string, trigger?: Trigger, custom?: string, action: SlashAction = 'insert'): Edit | null {
    const template = commandTemplate(command, custom);
    if (template === undefined) return null;
    const offset = templateCursor(command, template);
    if (trigger) return slashEdit(text, trigger, command, template, action, offset);
    // Standalone commands insert; only explicit conversion commands change a block.
    const line = lineRange(text, from);
    const prefix = text.slice(line.from, from).trim() ? '\n' : '';
    const suffix = text.slice(to, line.to).trim() ? '\n' : '';
    const insert = prefix + template + suffix;
    const cursor = from + prefix.length + offset;
    return { from, to, insert, anchor: cursor, head: cursor };
}
