# Typing Assistant for Obsidian

**English** · [简体中文](./README.zh-CN.md)

Typing Assistant brings two Notion-style editing shortcuts to Obsidian: type `/` to insert a block, or select text to format it with a floating toolbar. Keep your most-used commands visible and search for the rest when you need them.

[Find Typing Assistant in Obsidian](https://community.obsidian.md/plugins/typing-assistant) · [Latest release](https://github.com/Jambo2018/notion-assistant-plugin/releases/latest)

![GitHub all releases](https://img.shields.io/github/downloads/jambo2018/notion-assistant-plugin/total)

## Demo

![Typing Assistant Demo](./src/assets/demo.gif)

## Installation

In Obsidian, open **Settings → Community plugins → Browse**, search for **Typing Assistant**, then select **Install** and **Enable**. If Restricted Mode is on, allow community plugins first.

## Quick start

1. On a blank line, type `/`, search for **To-do List**, and press Enter to insert a checkbox.
2. Select a few words in the editor and click **Bold** in the floating toolbar.
3. To customize your menu, open **Settings → Typing Assistant → Commands Menu**.

## Features

- **Slash menu at the cursor.** Insert headings, bulleted or numbered lists, checkboxes, tables, code blocks, and callouts such as Note and Quote. Use the arrow keys to navigate, Enter to run a command, or Esc to close the menu.
- **Insert below or convert.** After existing text, type `/` to browse insert actions that keep your text and create a new block below it. Search for a heading, to-do item, or another supported block type to see its conversion action. The menu disables actions when it cannot preserve the surrounding Markdown structure.
- **Searchable commands and custom order.** Choose what appears when you first type `/`. Hidden commands remain searchable. For example, with default settings, typing `/todo` can find **Todo Callout** even though it isn't in the initial menu. It's separate from **To-do List**, which inserts a checkbox.
- **Floating formatting toolbar.** Select text to apply bold, italic, underline, strikethrough, highlight, inline code, inline math, or a link. Underline uses `<u>…</u>` and inline math uses `$…$`; select the complete formatted text and click again to remove the wrapper. The toolbar also lets you change the current line to a heading, checklist item, or list item.
- **Bookmark cards.** Search for **Link BookMark** and enter a URL to insert a preview card in your note.
  Creating a bookmark card requests the URL you enter to retrieve its title and preview details. Displaying the card may load its favicon and cover image from their hosts.

## Settings worth knowing

The plugin follows Obsidian’s interface language. It supports English, Simplified Chinese, Traditional Chinese, German, Spanish, French, Italian, Japanese, Korean, Brazilian Portuguese, and Russian. Regional variants use the closest supported translation. Other languages fall back to English. Slash commands can be searched in the active language, English, and Simplified Chinese.

- **Non-empty Line Disabled:** By default, typing `/` directly at the end of ordinary text also opens the slash menu. Turn this on to trigger it only on blank lines.
- **Typing Placeholder:** Show or hide the hint to type `/` on a blank line.
- **Selection Options:** Turn the floating toolbar on or off. It starts enabled on desktop and disabled on mobile.
- **Commands Menu:** Open the command list to change which commands appear when you type `/`. Search by name or alias to find a switch. Clear the search to reorder the full list using the drag handles or the up and down buttons. Keep at least five commands visible. Hidden commands remain searchable in the editor.

## Adding a translation

Add a typed `LocaleCatalog` in `src/i18n/` using an existing locale such as `fr.ts` as a template. Translate the messages and command names, keep placeholders such as `{command}` intact, and add common search terms in `searchAliases` as needed. Register the catalog and any regional aliases in `src/i18n/locales.ts`, then run `yarn test` and `yarn build`.

## What's new in 0.3.2

- A more compact slash menu distinguishes inserting below from converting the current block. Converting a list parent to a heading promotes its child blocks and restarts the remaining ordered list at 1.
- The floating toolbar supports underline and inline math, and keeps the block conversion submenu open briefly as you move the pointer into it.
- The command settings page supports searching, toggling visibility, and reordering with drag handles or buttons.
- The interface and slash command search support 11 languages, and this README is available in English and Simplified Chinese.
