import { Annotation, EditorState, StateField, Transaction } from '@codemirror/state';
import { apiVersion } from 'obsidian';

// When first loading a language mode, Obsidian refreshes the beginning of
// the note. Track only the next document change after our formula command.
export const formulaInserted = Annotation.define<boolean>();
const temporarySpace = Annotation.define<boolean>();
const refresh = StateField.define<number | 'space' | null>({
    create: () => null,
    update(value, tr) {
        if (tr.annotation(formulaInserted)) return tr.annotation(Transaction.time) ?? null;
        if (tr.annotation(temporarySpace)) return 'space';
        return tr.docChanged || tr.selection ? null : value;
    },
});

function replacesPrefix(tr: Transaction, length: number, insert: string) {
    let matches = false;
    tr.changes.iterChanges((from, to, _start, _end, value) => {
        matches = from === 0 && to === length && value.length === insert.length && value.toString() === insert;
    });
    return matches;
}

// 0.15 inserts a space at the start of the note and immediately removes it.
// Preserve both redraws. User input, selections and annotated edits keep their history.
const legacyRefresh = EditorState.transactionExtender.of(tr => {
    const pending = tr.startState.field(refresh);
    if (pending === null || !tr.docChanged || tr.selection || tr.effects.length
        || tr.annotation(Transaction.userEvent) !== undefined || tr.annotation(Transaction.addToHistory) !== undefined) return null;
    const skip = Transaction.addToHistory.of(false);
    if (pending === 'space') return replacesPrefix(tr, 1, '') ? { annotations: skip } : null;
    const elapsed = (tr.annotation(Transaction.time) ?? Infinity) - pending;
    if (elapsed < 0 || elapsed > 250 || tr.startState.selection.main.head === 0 || !replacesPrefix(tr, 0, ' ')) return null;
    return { annotations: [skip, temporarySpace.of(true)] };
});

// On newer hosts, suppress only an identical first-character replacement.
// Merely skipping history here would remap Undo and leave a stray '$' at offset zero.
const identicalRefresh = EditorState.changeFilter.of(tr => {
    if (tr.annotation(Transaction.userEvent) !== 'set' || tr.startState.field(refresh) === null
        || tr.effects.length || !tr.startState.selection.eq(tr.newSelection)) return true;
    return !replacesPrefix(tr, 1, tr.startState.doc.sliceString(0, 1));
});

export function formulaHistory() {
    return [refresh, apiVersion?.startsWith('0.15.') ? legacyRefresh : identicalRefresh];
}
