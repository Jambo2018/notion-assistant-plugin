import fuzzy from 'fuzzy';
import { activeLocale, commandSearchTerms } from '../i18n';
import { isCustomCommandId } from '../custom-command';
import type { CommandId, CustomCommand } from '../custom-command';

export function searchCommands(order: readonly CommandId[], visible: readonly CommandId[], query: string, custom: readonly CustomCommand[] = []): CommandId[] {
    const q = query.trim().normalize('NFC').toLowerCase();
    if (!q) return order.filter(id => visible.includes(id));
    const locale = activeLocale();
    const customNames = new Map(custom.map(command => [command.id, command.name]));
    return order.filter(id => {
        const terms = isCustomCommandId(id) ? [customNames.get(id) ?? ''] : commandSearchTerms(id, locale);
        return terms.some(term => fuzzy.test(q, term.normalize('NFC')));
    });
}
