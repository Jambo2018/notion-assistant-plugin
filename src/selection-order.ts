import type { Format } from './editor/markdown';

export type ToolbarAction = Format | 'link';

export const TOOLBAR_COLUMNS = 4;

export const DEFAULT_TOOLBAR_ORDER: readonly ToolbarAction[] = [
    'highlight', 'bold', 'italic', 'underline',
    'link', 'strike', 'code', 'math',
];

/** Keep the user's order and append any buttons missing from older settings. */
export function normalizeToolbarOrder(value: unknown): ToolbarAction[] {
    const known = Array.isArray(value)
        ? value.filter((id): id is ToolbarAction => DEFAULT_TOOLBAR_ORDER.includes(id))
        : [];
    return [...new Set([...known, ...DEFAULT_TOOLBAR_ORDER])];
}
