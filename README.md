# Peek Window

[日本語](README.ja.md)

An Obsidian plugin that lets you peek at a linked note without leaving the note you are reading.

On a phone there is no hover, so there was no easy way to look at where a link goes. Long-press an internal link, choose **Peek at page**, and the linked note opens in a small window on top of the current note. Close it, and you are back where you were.

## Features

- Adds **Peek at page** to the menu that appears when you long-press an internal link (right-click on desktop).
- Shows the linked note rendered like a normal note, with scrolling. For a link to a heading (`[[Note#Heading]]`), it starts at that heading.
- The window stays until you close it: it survives switching notes, and on desktop you can open several at once. Drag the title bar to move it and the bottom-right corner to resize it (size and position are remembered). On a phone it opens in the lower half of the screen and you can drag it with your finger. You can push it partly off the side of the screen, so the note behind it stays easy to use.
- Links inside the peeked note can be peeked at too. **Back** returns to the previous one, and **Open** opens the note in a tab.
- Adds the command **Peek at link under cursor**. It works only when the cursor is on an internal link in the editor, and otherwise does nothing. You can give it a hotkey, or put it on the mobile toolbar.

## Usage

1. Open a note that has an internal link.
2. Long-press the link (right-click on desktop). In the menu, choose **Peek at page**.
3. Scroll to read. Tap a link in the window to peek further, **Back** to return, **Open** to open the note.

Or put the cursor on a link in the editor and run **Peek at link under cursor** from the command palette.

## Limitations

- The command needs the editor's cursor, so it is not available in Reading view. In Reading view, use the long-press menu.
- Long-pressing a link may also select text. This is how Obsidian and iOS handle a long press, not something the plugin changes.
- The window is for reading; you cannot edit text inside it. The only exception is checkboxes: ticking one writes the change to the note. Checkboxes in an embedded note cannot be ticked.
- Block links (`[[Note#^id]]`) show the whole note from the top.
- Tested on Windows and iPhone. macOS, Linux, iPad and Android are not tested yet.

## Help wanted

I only have Windows, iPhone and iPad to test on. If you use macOS, Linux or Android, please tell me in [Issues](https://github.com/shali-note/peek-window/issues) whether the menu item appears and the window opens, along with your OS and Obsidian version. Reports that it works are just as helpful.

## Notes

- Uses only Obsidian's documented API (`file-menu` event and `MarkdownRenderer`).
- Makes no network requests and collects no data.

## Manual installation

Copy `main.js`, `manifest.json` and `styles.css` into `<your vault>/.obsidian/plugins/peek-window/`, then enable **Peek Window** in Settings → Community plugins.

## License

[MIT](LICENSE)
