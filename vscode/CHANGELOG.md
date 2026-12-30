## 0.6.4

- A folder with no code no longer gets 100/100. VibeWarden says that there is nothing to check and asks you to open your project folder.
- In the terminal, a scan that finds problems ends with three steps: what to open, what to paste and when to scan again.
- The score is repeated at the end of the list, so you see it even when there are many problems.

## 0.6.3

We asked an AI to build 10 ordinary apps and scanned them. The apps were fine and several of our alarms were wrong. The full story: [vibewarden.app/ten-apps](https://vibewarden.app/ten-apps).

- Fixed: a Supabase migration that turns on Row Level Security and policies inside a loop (`foreach … execute format(…)`) is now understood. Before, protected tables were reported as open.
- Fixed: login checks with a name chosen by the app, such as `requireAdmin` or `authenticateToken`, are recognised in Express and Next.js routes, also when they cover a whole router.
- Fixed: a Next.js `proxy.ts` that covers the whole site and sends visitors to the login page counts as protection.
- Changed: a Firebase rule that lets everyone read content that can be public, such as posts, is now "to verify" instead of critical. Open writes, wildcards and private data such as users or orders stay critical.
- Changed: `.env.emulator` is no longer reported.

## 0.6.2

- New: vulnerable packages are found even when the project has no lockfile, from the versions in `package.json`. A range such as `^4.17.15` is reported only when no safe version fits inside it.
- New: `bun.lock` is read, so projects that use Bun are checked too.
- New check SUP105: a Supabase policy that decides from `user_metadata`, which every user can edit.
- New check SUP106: a Supabase policy that lets any logged-in user change or delete everyone's rows.
- Fixed: a Supabase policy, view or function corrected by a later migration is no longer reported.
- Fixed: a few words still in Italian inside the English results.

## 0.6.1

- Fixed: in Cursor (now Grok Build) "Fix with AI chat" could open an empty chat. Its links refuse prompts that mention `.env` files. The prompt now goes in through the editor's own chat command, ready for you to review and send.

## 0.6.0

- New: VibeWarden for VS Code and Cursor. Download it from [vibewarden.app](https://vibewarden.app/#install), then run "Extensions: Install from VSIX…".
- Checks the project when it opens and on every save, with the score, the problems underlined in the code and a warning when a save adds a serious one.
- The fix prompt goes to your AI chat with one click, with secrets masked.
- Command line: `scan --editor` prints everything an editor needs in one JSON, and `fix --only` applies a single automatic fix (Pro).
