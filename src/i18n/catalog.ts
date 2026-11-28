import type { CMD_TYPE } from '../components/plugin-setting';
import type { en } from './en';

export type Messages = Record<keyof typeof en, string>;
export type SearchAliases = Partial<Record<CMD_TYPE, readonly string[]>>;

export const sharedCommandMessages = {
    'insert-text': 'plainText',
    'insert-todo': 'toDoList',
    'insert-bulletList': 'bulletedList',
    'insert-numberList': 'numberedList',
} as const;

type SharedCommand = keyof typeof sharedCommandMessages | `insert-heading${1 | 2 | 3 | 4 | 5 | 6}`;
type CommandLabels = Record<Exclude<CMD_TYPE, SharedCommand>, string> & Partial<Record<SharedCommand, string>>;

export interface LocaleCatalog {
    messages: Messages;
    commands: CommandLabels;
    searchAliases?: SearchAliases;
}

export interface LocaleConfig extends Omit<LocaleCatalog, 'commands'> {
    id: string;
    commands: Partial<Record<CMD_TYPE, string>>;
    aliases?: readonly string[];
    alwaysSearchable?: boolean;
}
