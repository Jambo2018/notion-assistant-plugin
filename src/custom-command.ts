import type { CMD_TYPE } from './components/plugin-setting';

export type CustomCommandId = `custom:${string}`;
export type CommandId = CMD_TYPE | CustomCommandId;

export interface CustomCommand {
    id: CustomCommandId;
    name: string;
    text: string;
}

export function isCustomCommandId(id: string): id is CustomCommandId {
    return /^custom:[a-z0-9-]+$/i.test(id);
}

export function newCustomCommandId(ownerWindow: Window | null): CustomCommandId {
    return `custom:${ownerWindow?.crypto?.randomUUID?.() ?? Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)}`;
}

export function normalizeCustomCommands(value: unknown): CustomCommand[] {
    if (!Array.isArray(value)) return [];
    const commands = new Map<CustomCommandId, CustomCommand>();
    for (const entry of value) {
        if (typeof entry?.id !== 'string' || !isCustomCommandId(entry.id) || commands.has(entry.id)
            || typeof entry.name !== 'string' || !entry.name.trim() || typeof entry.text !== 'string' || !entry.text.length) continue;
        commands.set(entry.id, { id: entry.id, name: entry.name.trim(), text: entry.text });
    }
    return [...commands.values()];
}
