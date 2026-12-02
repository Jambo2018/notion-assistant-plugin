import { getLanguage } from 'obsidian';
import { CMD_CONFIG } from './constants';
import type { CMD_TYPE } from './components/plugin-setting';
import type { BlockType } from './editor/markdown';
import { sharedCommandMessages } from './i18n/catalog';
import type { LocaleConfig, Messages } from './i18n/catalog';
import { alwaysSearchableLocales, defaultLocale, resolveLocale } from './i18n/locales';

function hostLanguage(): string {
    if (typeof getLanguage === 'function') return getLanguage() || '';
    // Hosts before Obsidian 1.8.7 store their language preference locally.
    try {
        return typeof window === 'undefined' ? '' : window.localStorage?.getItem('language') || '';
    } catch {
        return '';
    }
}

export function activeLocale(): LocaleConfig {
    return resolveLocale(hostLanguage());
}

function formatMessage(locale: LocaleConfig, key: keyof Messages, values: Record<string, string | number> = {}): string {
    const message = locale.messages[key] ?? defaultLocale.messages[key];
    return message.replace(/\{(\w+)\}/g, (match, name: string) => String(values[name] ?? match));
}

export function t(key: keyof Messages, values?: Record<string, string | number>): string {
    return formatMessage(activeLocale(), key, values);
}

const sharedLabels: Partial<Record<CMD_TYPE, keyof Messages>> = sharedCommandMessages;

export function commandLabel(id: CMD_TYPE, locale = activeLocale()): string {
    const label = locale.commands[id];
    if (label) return label;
    const messageKey = sharedLabels[id];
    if (messageKey) return formatMessage(locale, messageKey);
    if (id.startsWith('insert-heading')) return formatMessage(locale, 'heading', { level: id.slice(-1) });
    return defaultLocale.commands[id] ?? CMD_CONFIG[id].title;
}

export function commandSearchTerms(id: CMD_TYPE, locale: LocaleConfig): string[] {
    const terms: string[] = [CMD_CONFIG[id].title];
    const searchLocales = new Set([locale, ...alwaysSearchableLocales]);
    for (const searchLocale of searchLocales) {
        terms.push(commandLabel(id, searchLocale), ...(searchLocale.searchAliases?.[id] ?? []));
    }
    return terms;
}

export function blockLabel(type: BlockType): string {
    switch (type) {
        case 'text': return t('plainText');
        case 'todo': return t('toDoList');
        case 'bulletList': return t('bulletedList');
        case 'numberList': return t('numberedList');
        default: return t('heading', { level: type.slice(-1) });
    }
}
