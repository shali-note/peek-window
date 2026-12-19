# Peek Window

[日本語](README.ja.md)

An Obsidian plugin that lets you peek at a linked note without leaving the note you are reading, and edit it in place.

On a phone there is no hover, so there was no easy way to look at where a link goes. Long-press an internal link, choose **Peek at page**, and the linked note opens in a small window on top of the current note. Close it, and you are back where you were.

![Right-click a link, choose Peek at page, peek at another note inside the window, and go back](images/en/peek-open.gif)

## Features

- Adds **Peek at page** to the menu that appears when you long-press an internal link (right-click on desktop). It is also in the right-click menu of a note in the file explorer.

  ![Right-click a note in the file explorer, choose Peek at page, and the note opens in a window](images/en/explorer.gif)
- Shows the note rendered like a normal note, with scrolling. For a link to a heading (`[[Note#Heading]]`), it starts at that heading. From the file explorer it starts at the top.
- The window stays until you close it: it survives switching notes, and on desktop you can open several at once. Drag the title bar to move it and the bottom-right corner to resize it (size and position are remembered). On a phone it opens in the lower half of the screen and you can drag it with your finger. You can push it partly off the side of the screen, so the note behind it stays easy to use.

  ![Moving a peek window by its title bar and resizing it from the bottom-right corner](images/en/move-resize.gif)

  ![Opening a second window, bringing the back one to the front by touching its title bar, and closing the front one](images/en/multiple.gif)
- Title bar buttons, left to right: **Edit** (pencil), **Collapse** (minus), **Open** (square) and **Close** (cross). Collapse shrinks the window to its title bar; press it again to restore. Double-clicking (or double-tapping) the title bar does the same.

  ![Collapsing and restoring a window with the minus button and by double-clicking the title bar](images/en/collapse.gif)
- Links inside the peeked note can be peeked at too. **Back** returns to the previous one, and **Open** opens the note in a tab.
- Edit the note right in the window, on desktop and on phones and tablets. See [Editing](#editing).
- Settings: **Allow editing in windows**, **Text size in windows** (70–200%) and **Window opacity** (40–100%). By default editing is on and both sliders are at 100%, which is the normal size and fully opaque. A button next to each slider resets it.

  ![Changing the text size and the opacity of a window in the settings, then resetting both](images/en/appearance.gif)
- Adds four commands. You can give each a hotkey in Settings → Hotkeys.
  - **Peek at link under cursor** works only when the cursor is on an internal link in the editor, and otherwise does nothing. You can also put it on the mobile toolbar.
  - **Close the frontmost peek window** closes the window you touched last.
  - **Close all peek windows**.
  - **Collapse or restore all peek windows** collapses every window, or restores them all if they are already collapsed.

  The last three appear only while a window is open. The plugin does not bind any key by itself.

## Editing

Press the pencil button and the window becomes an editor, like the one Obsidian uses for an embedded note. The note's properties (frontmatter) appear as the Properties panel above the text, and you can edit them there. Press the check mark to go back to reading.

![Editing a note in the window: adding a checklist item and changing a property](images/en/edit.gif)

- Your changes are saved automatically, about 0.7 seconds after you stop typing, and again when you finish editing or close the window.
- If the note changes somewhere else while you are editing (another tab, sync, an external tool):
  - With no unsaved typing, the window simply shows the latest text.
  - With unsaved typing, the plugin applies your change to the latest note when it can tell where it belongs. Other people's changes and yours both stay.
  - If it cannot tell (for example, both changed the same place), it adds a collapsed callout at the end of the note, titled "A write conflict occurred (typed in the window)", with the lines you wrote. Nothing you typed is lost. Move what you need into the text, then delete the callout.
- This uses an undocumented internal part of Obsidian (the component behind `![[note]]` embeds, which includes the Properties panel). It was checked on Obsidian 1.14.4. If an Obsidian update changes it, the pencil button stops appearing and the window keeps working for reading.
- On phones and tablets, the window is lifted above the keyboard while you edit, and goes back when the keyboard closes. If the app goes to the background, typing that is not saved yet is saved right away.
- To make windows read-only everywhere, turn off **Allow editing in windows** in the settings. It applies on desktop and mobile, and the settings may sync between your devices.

## Usage

1. Open a note that has an internal link, or find a note in the file explorer.
2. Long-press the link (right-click on desktop, or right-click the note in the file explorer). In the menu, choose **Peek at page**.
3. Scroll to read. Tap a link in the window to peek further, **Back** to return, **Open** to open the note. Press the pencil to edit.

Or put the cursor on a link in the editor and run **Peek at link under cursor** from the command palette.

## Limitations

- **Peek at link under cursor** needs the editor's cursor, so it is not available in Reading view. In Reading view, use the long-press menu.
- Long-pressing a link may also select text. This is how Obsidian and iOS handle a long press, not something the plugin changes.
- When you are only reading, text cannot be edited in the window. The exception is checkboxes: ticking one writes the change to the note. Checkboxes in an embedded note cannot be ticked. (While editing, checkboxes are ordinary text.)
- Typing with an IME (for example Japanese) was tried briefly on Windows and worked, but has not been tested in depth.
- Block links (`[[Note#^id]]`) show the whole note from the top.
- Reading, editing, the long-press menu, and dragging were tested on Windows and iPhone. The collapse button, double-click, the extra commands and the file explorer menu were tested on Windows only. macOS, Linux, iPad and Android are not tested yet.

## Help wanted

I only have Windows, iPhone and iPad to test on. If you use macOS, Linux or Android, please tell me in [Issues](https://github.com/shali-note/peek-window/issues) whether the menu item appears and the window opens, along with your OS and Obsidian version. Reports that it works are just as helpful.

## Notes

- Everything except editing uses only Obsidian's documented API (for example the `file-menu` event and `MarkdownRenderer`). Editing uses the undocumented editor component described above.
- Makes no network requests and collects no data.

## Manual installation

Copy `main.js`, `manifest.json` and `styles.css` into `<your vault>/.obsidian/plugins/peek-window/`, then enable **Peek Window** in Settings → Community plugins.

## License

[MIT](LICENSE)
