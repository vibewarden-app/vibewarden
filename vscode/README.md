# VibeWarden for VS Code and Cursor (now Grok Build)

**The security check for apps built with AI, while you build them.** VibeWarden finds leaked API keys, Supabase tables open to everyone, Firebase rules, `.env` files in git and vulnerable packages, explains each one in plain words and gives you the prompt to fix it.

Your code stays on your computer. No account, no server, no telemetry, and nothing else to install: the scanner is inside the extension.

## What it does

- **Checks when you open a project and every time you save.** The score is in the status bar, the problems are in the side panel and underlined in the code.
- **Warns you when a save adds a serious problem**, such as a live Stripe key, before it reaches GitHub.
- **Fixes with your AI chat.** One click puts the fix prompt in the chat, or in the clipboard. You review it and send it. Secrets are masked in the prompt.
- **Blocks secrets before each commit**, with a hook you install from the panel.
- **Checks your published site**, if you can prove it is yours with a verification file.
- **Creates an HTML report** you can print to PDF.

False alarm? Choose **Ignore** in the quick fix menu: a comment is added above the line, and the excluded problems stay counted.

## Free and Pro

Every check and every fix prompt is free for personal and non-commercial projects. Using it at work or for clients needs [Pro](https://vibewarden.app/#pricing), which also applies the safe fixes for you, proves which data anyone can read on your live site, shows the score over time and puts your brand on the client report. Pro is coming in January 2027.

## Privacy

The only routine network call goes to [OSV.dev](https://osv.dev), the public vulnerability database, and contains only package names and versions. Turn it off with the `vibewarden.offline` setting. If you activate Pro, the licence key is checked with the licence service. The extension starts only in folders you trust.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `vibewarden.scanOnOpen` | on | Scan the project when it opens |
| `vibewarden.scanOnSave` | on | Scan again when you save a file |
| `vibewarden.warnOnNew` | on | Warn when a save adds a critical or high problem |
| `vibewarden.language` | auto | Explanations and prompts in English or Italian |
| `vibewarden.offline` | off | Make no network calls |

A good score is a good sign, not a certification: VibeWarden finds the most common mistakes and does not replace a penetration test.

*L'estensione è anche in italiano: segue la lingua dell'editor, oppure scegli `it` in `vibewarden.language`. Sito: [vibewarden.app/it](https://vibewarden.app/it/)*
