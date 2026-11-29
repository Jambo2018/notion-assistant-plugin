import { HEADING_MENU } from "./constants";
import type { CommandId, CustomCommand } from "./custom-command";

interface CommandOrderSettings {
    commandOrder: CommandId[];
    cmdsSorting: CommandId[];
    disabledCmdsSorting: CommandId[];
}

export const MIN_VISIBLE_COMMANDS = 5;

/** Keep visibility separate from order; migrate the two legacy groups without reshuffling them. */
export function normalizeCommandOrder(settings: Partial<CommandOrderSettings>, custom: readonly CustomCommand[] = []): CommandOrderSettings {
    const initialMenu = HEADING_MENU.filter(cmd => cmd === "insert-note-callout" || !cmd.includes("callout"));
    const allCommands: CommandId[] = [...HEADING_MENU, ...custom.map(command => command.id)];
    const known = new Set(allCommands);
    const validCommands = (value: unknown): CommandId[] => Array.isArray(value)
        ? value.filter((cmd): cmd is CommandId => known.has(cmd))
        : [];
    const enabled = validCommands(settings.cmdsSorting ?? initialMenu);
    const hidden = validCommands(settings.disabledCmdsSorting);
    const commandOrder = [...new Set([
        ...validCommands(settings.commandOrder),
        ...enabled,
        ...hidden,
        ...allCommands,
    ])];
    const enabledSet = new Set(enabled);
    return {
        commandOrder,
        // Retain the old fields as ordered projections for existing installations.
        cmdsSorting: commandOrder.filter(cmd => enabledSet.has(cmd)),
        disabledCmdsSorting: commandOrder.filter(cmd => !enabledSet.has(cmd)),
    };
}
