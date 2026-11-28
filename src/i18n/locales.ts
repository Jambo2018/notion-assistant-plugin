import type { LocaleConfig } from './catalog';
import { en } from './en';
import { de } from './de';
import { es } from './es';
import { fr } from './fr';
import { it } from './it';
import { ja } from './ja';
import { ko } from './ko';
import { ptBR } from './pt-BR';
import { ru } from './ru';
import { zh } from './zh';
import { zhTW } from './zh-TW';

export const defaultLocale: LocaleConfig = {
    id: 'en',
    messages: en,
    commands: { 'insert-code': 'Code Block', bookmark: 'Link Bookmark' },
    alwaysSearchable: true,
    searchAliases: {
        'insert-text': ['text', 'paragraph'],
        'insert-todo': ['todo', 'task', 'checkbox'],
        'insert-bulletList': ['bullet', 'list'],
        'insert-numberList': ['number', 'ordered', 'list'],
        'insert-code': ['codeblock'],
        'insert-math': ['math', 'equation'],
        'insert-divide': ['divider', 'horizontal rule'],
        'insert-heading1': ['h1'],
        'insert-heading2': ['h2'],
        'insert-heading3': ['h3'],
        'insert-heading4': ['h4'],
        'insert-heading5': ['h5'],
        'insert-heading6': ['h6'],
    },
};

export const locales: readonly LocaleConfig[] = [
    defaultLocale,
    { id: 'de', ...de },
    { id: 'es', ...es },
    { id: 'fr', ...fr },
    { id: 'it', ...it },
    { id: 'ja', ...ja },
    { id: 'ko', ...ko },
    { id: 'pt-BR', ...ptBR, aliases: ['pt'] },
    { id: 'ru', ...ru },
    { id: 'zh', ...zh, aliases: ['zh-Hans'], alwaysSearchable: true },
    { id: 'zh-TW', ...zhTW, aliases: ['zh-Hant', 'zh-HK', 'zh-MO'] },
];

function normalizeLanguageCode(code: string): string {
    return code.trim().toLowerCase().replace(/_/g, '-');
}

const localeByCode = new Map<string, LocaleConfig>();
for (const locale of locales) {
    for (const code of [locale.id, ...(locale.aliases ?? [])]) {
        localeByCode.set(normalizeLanguageCode(code), locale);
    }
}

export const alwaysSearchableLocales = locales.filter(locale => locale.alwaysSearchable);

export function resolveLocale(languageCode: string): LocaleConfig {
    const parts = normalizeLanguageCode(languageCode).split('-');
    while (parts.length) {
        const locale = localeByCode.get(parts.join('-'));
        if (locale) return locale;
        parts.pop();
    }
    return defaultLocale;
}
