## 0.6.1

- Fixed: in Cursor (now Grok Build) "Fix with AI chat" could open an empty chat. Its links refuse prompts that mention `.env` files. The prompt now goes in through the editor's own chat command, ready for you to review and send.

## 0.6.0

- New: VibeWarden for VS Code and Cursor. Download it from [vibewarden.app](https://vibewarden.app/#install), then run "Extensions: Install from VSIX…".
- Checks the project when it opens and on every save, with the score, the problems underlined in the code and a warning when a save adds a serious one.
- The fix prompt goes to your AI chat with one click, with secrets masked.
- Command line: `scan --editor` prints everything an editor needs in one JSON, and `fix --only` applies a single automatic fix (Pro).
