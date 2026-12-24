# VibeWarden in GitHub Actions

*Versione italiana: [github-action.it.md](github-action.it.md)*

The Action runs the scan on every push and pull request, **in your repository's runner**: the code is not sent to any VibeWarden service. Everything below is free.

## Minimal setup

Create `.github/workflows/vibewarden.yml`:

```yaml
name: Security
on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read

jobs:
  vibewarden:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 21 # needed to check the last 20 commits
      - uses: vibewarden-app/vibewarden@v0.6.1
```

The job fails if it finds **high** or **critical** problems. You can change the threshold with `fail-on`.

## Code Scanning and pull request comment

Add the permissions and turn the two outputs on:

```yaml
permissions:
  contents: read
  security-events: write # SARIF upload to Code Scanning
  pull-requests: write   # summary comment on the PR

jobs:
  vibewarden:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 21
      - uses: vibewarden-app/vibewarden@v0.6.1
        with:
          upload-sarif: 'true'
          pr-comment: 'true'
```

## Options

| Input | Default | Meaning |
|---|---|---|
| `path` | `.` | Folder to scan |
| `fail-on` | `high` | `critical`, `high`, `medium`, `low` or `none` (never fails) |
| `upload-sarif` | `false` | Upload the results to Code Scanning |
| `pr-comment` | `false` | Summary comment on the PR |
| `lang` | `en` | Language of the comment and of the messages (`en` or `it`) |
| `issue` | `false` | Pro: keeps one issue with the problems found up to date and notifies you of new ones (needs `issues: write`) |
| `license` | | Pro licence key, from a secret: `${{ secrets.VIBEWARDEN_LICENSE }}` |
| `version` | `0.6.1` | VibeWarden version to run (a tag of this repository) |

## Weekly monitoring (Pro)

`npx github:vibewarden-app/vibewarden monitor-setup` writes `.github/workflows/vibewarden-weekly.yml`: every Monday the Action scans the repository with `issue: 'true'` and keeps **one** issue labelled `vibewarden` up to date. It comments when new problems appear (so you get a notification) and closes the issue by itself when everything is fixed. Add your key as a repository secret named `VIBEWARDEN_LICENSE`.

With Pro the pull request comment also lists the problems **added by that pull request** (on its new lines), separately from the ones already in the repository.

## Good to know

- **Private repositories:** uploading to Code Scanning needs GitHub Code Security (a paid GitHub service). Without it, that step fails without blocking the job, and the PR comment still works.
- **PRs from forks:** GitHub gives them a read-only token, so the scan runs but without a comment.
- **What the comment shows:** only titles and locations of the problems. Excerpts and secret previews are never published, because in public repositories the comment is visible to everyone.
- **Licence:** in the repositories of a company, or of work done for clients, the Action counts as commercial use and needs a Pro licence. See [LICENSING.md](../LICENSING.md).
- **Network:** the runner only contacts GitHub (to download VibeWarden and post the comment) and OSV.dev (package names and versions).
