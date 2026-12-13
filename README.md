# Typing Assistant for Obsidian

**English** · [简体中文](./README.zh-CN.md)

Typing Assistant brings Notion-style editing to Obsidian. Type `/` to insert content or select text to format it with a floating toolbar. On desktop, enable **Block insertion and dragging** to insert and reorder blocks in Live Preview.

[Find Typing Assistant in Obsidian](https://community.obsidian.md/plugins/typing-assistant) · [Latest release](https://github.com/Jambo2018/notion-assistant-plugin/releases/latest)

![GitHub all releases](https://img.shields.io/github/downloads/jambo2018/notion-assistant-plugin/total)

## Demo

![Typing Assistant Demo](./src/assets/demo.gif)

## Installation

In Obsidian, open **Settings → Community plugins → Browse**, search for **Typing Assistant**, then select **Install** and **Enable**. If Restricted Mode is on, allow community plugins first.

## Quick start

1. On a blank line, type `/`, search for **To-do List**, and press Enter to insert a checkbox.
2. Select a few words in the editor and click **Bold** in the floating toolbar.
3. On desktop, turn on **Block insertion and dragging** under **Settings → Typing Assistant → Editor preferences**. In Live Preview, hover over a paragraph and click **+** to insert below it.
4. To customize your menu, open **Settings → Typing Assistant → Commands Menu**.

## Features

- **Slash menu at the cursor.** Insert headings, bulleted or numbered lists, checkboxes, tables, code blocks, and callouts such as Note and Quote. Use the arrow keys to navigate, Enter to run a command, or Esc to close the menu.
- **Plus menu.** Click **+** beside a paragraph, quote, or list item to insert below it. On a blank line where insertion is safe, such as between two to-do items at the same level, only **+** appears. Click it to insert on that line. Type to search compatible built-in commands, including hidden ones. The search text stays out of your note. Use `/` for custom snippets.
- **Move blocks.** Drag the six-dot handle and release at the drop line, or press Esc to cancel. With the handle focused, press ↑ or ↓ to reorder. List items move with their children among siblings. Moving a heading moves just the heading. The handle or drop line stays hidden when a move could break the document structure.
- **Insert below or convert.** After existing text, type `/` to browse insert actions that keep your text and create a new block below it. Search for a heading, to-do item, or another supported block type to see its conversion action. The menu disables actions when it cannot preserve the surrounding Markdown structure.
- **Searchable commands and custom order.** Choose what appears when you first type `/`. Hidden commands remain searchable. For example, with default settings, typing `/todo` can find **Todo Callout** even though it isn't in the initial menu. It's separate from **To-do List**, which inserts a checkbox.
- **Custom commands.** Go to **Commands Menu → Add custom command** and enter a name and the text to insert. Type `/` and search by name to insert that text at the cursor, including whitespace and line breaks. New commands are searchable immediately. Use the command manager to show them in the initial menu, reorder them, edit them, or delete them.
  Use the shortcuts beside **Text to insert** to add a two-character-wide indent, a full-width space, a tab, or a non-breaking space at the text cursor. In narrow windows, open **Insert special characters** to find the same shortcuts. The field lists any of these characters it contains.
- **Floating formatting toolbar.** Select text to apply bold, italic, underline, strikethrough, highlight, inline code, inline math, or a link. Underline uses `<u>…</u>` and inline math uses `$…$`; select the complete formatted text and click again to remove the wrapper. The toolbar also lets you change the current line to a heading, checklist item, or list item.
- **Bookmark cards.** Search for **Link BookMark** and enter a URL to insert a preview card in your note.
  Creating a bookmark card requests the URL you enter to retrieve its title and preview details. Displaying the card may load its favicon and cover image from their hosts.

## Settings worth knowing

The plugin follows Obsidian’s interface language. It supports English, Simplified Chinese, Traditional Chinese, German, Spanish, French, Italian, Japanese, Korean, Brazilian Portuguese, and Russian. Regional variants use the closest supported translation. Other languages fall back to English. Slash commands can be searched in the active language, English, and Simplified Chinese.

- **Non-empty Line Disabled:** By default, typing `/` directly at the end of ordinary text also opens the slash menu. Turn this on to trigger it only on blank lines.
- **Typing Placeholder:** Show or hide the hint to type `/` on a blank line.
- **Selection Options:** Turn the floating toolbar on or off. It starts enabled on desktop and disabled on mobile.
- **Block insertion and dragging** is off by default and available on desktop. It controls both the plus button and the six-dot handle in Live Preview. Slash commands work with either setting. If you previously enabled block dragging, this setting stays on after the update.
- **Commands Menu:** Open the command list to change which commands appear when you type `/`. Search by name or alias to find a switch. Clear the search to reorder the full list using the drag handles or the up and down buttons. Keep at least five commands visible. Hidden commands remain searchable in the editor.

## Adding a translation

Add a typed `LocaleCatalog` in `src/i18n/` using an existing locale such as `fr.ts` as a template. Translate the messages and command names, keep placeholders such as `{command}` intact, and add common search terms in `searchAliases` as needed. Register the catalog and any regional aliases in `src/i18n/locales.ts`, then run `yarn test` and `yarn build`.

## What's new in 0.4.0

- Enable **Block insertion and dragging** in Live Preview on desktop to insert blocks with **+** and reorder them with the six-dot handle. You can also insert on blank lines between to-do items at the same level.
- Keep properties, comments, equations, and standalone block IDs intact when working with blocks. Renumbering list items preserves code indentation.
- Tables and blocks such as quotes, callouts, and equations after lists render separately in Reading view. Inserting a divider at the start of an empty note keeps slash commands available.
- Continue typing in another pane while a bookmark loads without losing focus when it finishes.
