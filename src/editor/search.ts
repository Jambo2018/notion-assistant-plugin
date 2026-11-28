import fuzzy from 'fuzzy';
import { activeLocale, commandSearchTerms } from '../i18n';
import type { CMD_TYPE } from '../components/plugin-setting';

export function searchCommands(order: readonly CMD_TYPE[], visible: readonly CMD_TYPE[], query: string): CMD_TYPE[] {
    const q = query.trim().normalize('NFC').toLowerCase();
    if (!q) return order.filter(id => visible.includes(id));
    const locale = activeLocale();
    return order.filter(id => commandSearchTerms(id, locale).some(term => fuzzy.test(q, term.normalize('NFC'))));
}
