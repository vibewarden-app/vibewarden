import * as path from 'node:path';
import * as vscode from 'vscode';
import { isItalian, tr } from './i18n';
import { affectsScan, canIgnore, cleanError, cursorPromptLink, escapeMarkdown, ignoreComment, newlyIntroduced, normalizeUrl, parseReport, plural, type Finding, type Report, type Severity } from './model';
import { Overview, type OverviewState } from './overview';
import { runOrThrow, runScanner, ScannerError } from './scanner';
import { ProblemsTree, type Item } from './tree';

const SITE = 'https://vibewarden.app';
const SOURCE = 'VibeWarden';
const SAVE_DELAY_MS = 700;

const config = () => vscode.workspace.getConfiguration('vibewarden');
const page = (hash: string) => vscode.Uri.parse(`${SITE}${isItalian() ? '/it/' : '/'}#${hash}`);
const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function activate(context: vscode.ExtensionContext): void {
  const app = new VibeWarden(context);
  context.subscriptions.push(app);
  if (config().get('scanOnOpen', true)) void app.scan({ quiet: true });
}

export function deactivate(): void {}

class VibeWarden implements vscode.Disposable {
  private readonly context: vscode.ExtensionContext;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly diagnostics = vscode.languages.createDiagnosticCollection('vibewarden');
  private readonly status = vscode.window.createStatusBarItem('vibewarden.score', vscode.StatusBarAlignment.Left, 50);
  private readonly highlight = vscode.window.createTextEditorDecorationType({ isWholeLine: true, backgroundColor: new vscode.ThemeColor('editor.findMatchHighlightBackground') });
  private readonly output = vscode.window.createOutputChannel(SOURCE);
  private highlightTimer: NodeJS.Timeout | undefined;
  private readonly tree = new ProblemsTree();
  private readonly treeView: vscode.TreeView<unknown>;
  private readonly overview: Overview;

  private reports = new Map<string, Report>();
  private site: Finding[] = [];
  private selected: Item | undefined;
  private error: string | undefined;
  private running: Promise<void> | undefined;
  private again = false;
  private timer: NodeJS.Timeout | undefined;
  private readonly abort = new AbortController();

  constructor(context: vscode.ExtensionContext) {
    this.context = context;
    this.overview = new Overview((action) => this.onAction(action));
    this.treeView = vscode.window.createTreeView('vibewarden.problems', { treeDataProvider: this.tree, showCollapseAll: true });
    this.status.name = SOURCE;
    this.status.command = 'vibewarden.overview.focus';

    const command = (id: string, run: (...args: never[]) => unknown) =>
      vscode.commands.registerCommand(`vibewarden.${id}`, async (...args: never[]) => {
        try {
          await run(...args);
        } catch (err) {
          void vscode.window.showErrorMessage(`VibeWarden: ${messageOf(err)}`);
        }
      });
    this.disposables.push(
      this.diagnostics,
      this.highlight,
      this.output,
      this.status,
      this.treeView,
      vscode.window.registerWebviewViewProvider('vibewarden.overview', this.overview),
      command('scan', () => this.scan({ quiet: false })),
      command('scanSite', () => this.scanSite()),
      command('report', () => this.createReport()),
      command('autoFix', () => this.autoFix()),
      command('installHook', () => this.installHook()),
      command('activate', () => this.activateLicense()),
      command('show', (item: Item) => this.show(item)),
      command('copyPrompt', (target?: Item | string) => this.copyPrompt(this.resolve(target))),
      command('askAi', (target?: Item | string) => this.askAi(this.resolve(target))),
      command('ignore', (target?: Item | string) => this.ignore(this.resolve(target))),
      vscode.languages.registerCodeActionsProvider({ scheme: 'file' }, { provideCodeActions: (doc, _range, ctx) => this.codeActions(doc, ctx.diagnostics) }, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
      vscode.languages.registerHoverProvider({ scheme: 'file' }, { provideHover: (doc, position) => this.hover(doc, position) }),
      vscode.workspace.onDidSaveTextDocument((doc) => this.onSave(doc)),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('vibewarden.language') || e.affectsConfiguration('vibewarden.offline')) void this.scan({ quiet: true });
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => void this.scan({ quiet: true })),
    );
    this.render();
  }

  dispose(): void {
    clearTimeout(this.timer);
    clearTimeout(this.highlightTimer);
    this.abort.abort();
    for (const d of this.disposables) d.dispose();
  }

  // ---------- scansione ----------

  private onSave(doc: vscode.TextDocument): void {
    const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
    if (doc.uri.scheme !== 'file' || !folder || !config().get('scanOnSave', true) || !affectsScan(relative(folder, doc.uri))) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.scan({ quiet: true, saved: true }), SAVE_DELAY_MS);
  }

  /** Una scansione alla volta: se ne serve un'altra mentre gira, parte subito dopo. */
  async scan(options: { quiet: boolean; saved?: boolean }): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.scanOnce(options).finally(() => (this.running = undefined));
    await this.running;
    if (this.again) {
      this.again = false;
      await this.scan({ quiet: true, saved: options.saved });
    }
  }

  private async scanOnce({ quiet, saved }: { quiet: boolean; saved?: boolean }): Promise<void> {
    const folders = (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file');
    if (folders.length === 0) {
      this.reports.clear();
      this.render();
      if (!quiet) void vscode.window.showInformationMessage(tr('Open a project folder first.', 'Apri prima la cartella di un progetto.'));
      return;
    }
    this.render('scanning');
    const next = new Map<string, Report>();
    const introduced: Item[] = [];
    this.error = undefined;
    for (const folder of folders) {
      const id = folder.uri.toString();
      try {
        const args = ['scan', folder.uri.fsPath, '--editor', ...(config().get('offline', false) ? ['--offline'] : [])];
        const report = parseReport(await runOrThrow(this.context, args, folder.uri.fsPath, this.abort.signal));
        if (saved) introduced.push(...newlyIntroduced(this.reports.get(id)?.findings, report.findings).map((finding) => ({ finding, folder })));
        next.set(id, report);
      } catch (err) {
        if (this.abort.signal.aborted) return;
        this.error = tr(`Scan failed: ${messageOf(err)}`, `Analisi non riuscita: ${messageOf(err)}`);
        const previous = this.reports.get(id);
        if (previous) next.set(id, previous);
      }
    }
    this.reports = next;
    // Il problema aperto nei dettagli resta aperto finché esiste.
    if (this.selected?.folder) this.selected = this.items().find((i) => i.finding.key === this.selected?.finding.key && i.folder?.uri.toString() === this.selected.folder?.uri.toString());
    this.render();
    if (this.error && !quiet) void vscode.window.showErrorMessage(`VibeWarden: ${this.error}`);
    if (introduced[0] && config().get('warnOnNew', true)) void this.warn(introduced[0], introduced.length);
  }

  private async warn(item: Item, count: number): Promise<void> {
    const show = tr('Show', 'Mostra');
    const ask = tr('Fix with AI chat', 'Correggi con la chat AI');
    const rest = count > 1 ? tr(` (and ${count - 1} more)`, ` (e altri ${count - 1})`) : '';
    const answer = await vscode.window.showWarningMessage(`VibeWarden: ${item.finding.title}, ${item.finding.file}${item.finding.line ? `:${item.finding.line}` : ''}${rest}`, show, ask);
    if (answer === show) await this.show(item);
    if (answer === ask) await this.askAi(item);
  }

  private items(): Item[] {
    return (vscode.workspace.workspaceFolders ?? []).flatMap((folder) => (this.reports.get(folder.uri.toString())?.findings ?? []).map((finding) => ({ finding, folder })));
  }

  /** Con più cartelle aperte il riepilogo mostra quella messa peggio. */
  private worst(): Report | undefined {
    return [...this.reports.values()].sort((a, b) => (a.score ?? 101) - (b.score ?? 101))[0];
  }

  private render(status?: 'scanning'): void {
    const items = this.items();
    const report = this.worst();
    const siteItems = this.site.map((finding) => ({ finding }));
    this.tree.update(items, siteItems);

    this.diagnostics.clear();
    const byFile = new Map<string, vscode.Diagnostic[]>();
    for (const { finding, folder } of items) {
      const uri = folder && !finding.commit ? inside(folder, finding.file) : undefined;
      if (!uri) continue;
      byFile.set(uri.toString(), [...(byFile.get(uri.toString()) ?? []), toDiagnostic(finding)]);
    }
    for (const [uri, list] of byFile) this.diagnostics.set(vscode.Uri.parse(uri), list);

    const urgent = items.filter((i) => i.finding.severity === 'critical' || i.finding.severity === 'high').length;
    this.treeView.badge = urgent ? { value: urgent, tooltip: tr(`${plural(urgent, 'problem', 'problems')} to fix first`, `${plural(urgent, 'problema', 'problemi')} da correggere per primi`) } : undefined;
    const state: OverviewState['status'] = status ?? (this.error ? 'error' : report ? 'done' : 'idle');
    void vscode.commands.executeCommand('setContext', 'vibewarden.state', status ?? (report ? (items.length + siteItems.length ? 'problems' : report.score === null ? 'idle' : 'clean') : 'idle'));
    this.overview.update({ status: state, error: this.error, report, selected: this.selected });

    if (status === 'scanning' && !report) this.status.text = `$(sync~spin) VibeWarden`;
    else if (report) this.status.text = report.score === null ? '$(shield) VibeWarden' : `$(shield) ${report.score}/100`;
    this.status.tooltip = report ? tr(`VibeWarden: ${plural(items.length, 'problem', 'problems')}`, `VibeWarden: ${plural(items.length, 'problema', 'problemi')}`) : SOURCE;
    this.status.backgroundColor = report && report.summary.critical > 0 ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    if (report || status) this.status.show();
    else this.status.hide();
  }

  // ---------- un problema ----------

  private onAction(action: string): void {
    if (action === 'back') {
      this.selected = undefined;
      this.render();
    } else if (action === 'plans') void vscode.env.openExternal(page(isItalian() ? 'prezzi' : 'pricing'));
    else void vscode.commands.executeCommand(`vibewarden.${action}`);
  }

  /** Dalla lista arriva il problema, dall'editor la sua impronta, dal riquadro niente (vale quello aperto). */
  private resolve(target: Item | string | undefined): Item {
    const item = typeof target === 'string' ? this.items().find((i) => i.finding.key === target) : (target ?? this.selected);
    if (!item) throw new Error(tr('This problem is no longer there: scan again.', 'Questo problema non c\'è più: analizza di nuovo.'));
    return item;
  }

  private async show(item: Item): Promise<void> {
    this.selected = item;
    this.render();
    const uri = item.folder && !item.finding.commit ? inside(item.folder, item.finding.file) : undefined;
    if (!uri) return;
    const line = Math.max(0, (item.finding.line ?? 1) - 1);
    try {
      const doc = await vscode.workspace.openTextDocument(uri);
      const editor = await vscode.window.showTextDocument(doc, { preview: true, preserveFocus: true });
      const target = doc.lineAt(Math.min(line, doc.lineCount - 1)).range;
      // La riga si evidenzia ma non si seleziona: le chat AI allegano da sole il testo selezionato, e lì c'è il segreto in chiaro.
      editor.selection = new vscode.Selection(target.start, target.start);
      editor.revealRange(target, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
      editor.setDecorations(this.highlight, [target]);
      clearTimeout(this.highlightTimer);
      this.highlightTimer = setTimeout(() => editor.setDecorations(this.highlight, []), 1500);
    } catch {
      // File binario, troppo grande o appena cancellato: restano i dettagli nel riquadro.
    }
  }

  private async copyPrompt(item: Item): Promise<void> {
    await vscode.env.clipboard.writeText(item.finding.fixPrompt);
    vscode.window.setStatusBarMessage(tr('$(check) Fix prompt copied', '$(check) Prompt copiato'), 3000);
  }

  /** Il prompt finisce nella chat dell'editor, ma lo invia la persona: qui non parte niente da solo. */
  private async askAi(item: Item): Promise<void> {
    await vscode.env.clipboard.writeText(item.finding.fixPrompt);
    const prompt = item.finding.fixPrompt;
    const commands = new Set(await vscode.commands.getCommands(true));
    const inCursor = vscode.env.uriScheme === 'cursor';
    const ready = () =>
      vscode.window.setStatusBarMessage(tr('$(check) Check the prompt in the chat, then send it. It is also in the clipboard.', '$(check) Controlla il prompt nella chat, poi invialo. È anche negli appunti.'), 8000);
    try {
      // Il comando standard di VS Code: c'è anche in Cursor (ora Grok Build). Scrive il testo e non lo invia.
      if (commands.has('workbench.action.chat.open')) {
        await vscode.commands.executeCommand('workbench.action.chat.open', { query: prompt, isPartialQuery: true });
        ready();
        return;
      }
      // Versioni di Cursor senza quel comando: il link documentato, se il testo è tra quelli che accetta.
      const link = inCursor ? cursorPromptLink(prompt) : null;
      // Passato come testo: un Uri verrebbe ricodificato, e "&" o "#" nel prompt lo taglierebbero.
      if (link && (await vscode.env.openExternal(link as unknown as vscode.Uri))) {
        ready();
        return;
      }
      const newChat = ['composer.newAgentChat', 'aichat.newchataction'].find((c) => commands.has(c));
      if (newChat) {
        await vscode.commands.executeCommand(newChat);
        void vscode.window.showInformationMessage(tr('Prompt copied: paste it into the chat and send it.', 'Prompt copiato: incollalo nella chat e invialo.'));
        return;
      }
    } catch {
      // La chat non è disponibile: il prompt è comunque negli appunti.
    }
    void vscode.window.showInformationMessage(tr('Prompt copied: paste it into your AI assistant.', 'Prompt copiato: incollalo nel tuo assistente AI.'));
  }

  private async ignore(item: Item): Promise<void> {
    const { finding, folder } = item;
    const comment = ignoreComment(finding.file, finding.ruleId);
    const uri = folder && inside(folder, finding.file);
    if (!uri || !comment || !finding.line || !canIgnore(finding)) throw new Error(tr('This problem cannot be ignored with a comment.', 'Questo problema non si può ignorare con un commento.'));
    const doc = await vscode.workspace.openTextDocument(uri);
    const line = doc.lineAt(Math.min(finding.line, doc.lineCount) - 1);
    const edit = new vscode.WorkspaceEdit();
    edit.insert(uri, line.range.start, `${/^\s*/.exec(line.text)?.[0] ?? ''}${comment}\n`);
    if (!(await vscode.workspace.applyEdit(edit))) throw new Error(tr('The file could not be changed.', 'Non è stato possibile modificare il file.'));
    this.selected = undefined;
    await doc.save(); // il salvataggio fa ripartire la scansione
    if (!config().get('scanOnSave', true)) await this.scan({ quiet: true });
  }

  private findingsAt(doc: vscode.TextDocument, test: (f: Finding) => boolean): Item[] {
    return this.items().filter((i) => i.folder && !i.finding.commit && inside(i.folder, i.finding.file)?.toString() === doc.uri.toString() && test(i.finding));
  }

  private codeActions(doc: vscode.TextDocument, diagnostics: readonly vscode.Diagnostic[]): vscode.CodeAction[] {
    return diagnostics
      .filter((d) => d.source === SOURCE)
      .flatMap((d) => {
        const item = this.findingsAt(doc, (f) => f.ruleId === codeOf(d) && (f.line ?? 1) - 1 === d.range.start.line)[0];
        if (!item) return [];
        const action = (title: string, command: string, preferred = false) => {
          const a = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
          a.command = { command, title, arguments: [item] };
          a.diagnostics = [d];
          a.isPreferred = preferred;
          return a;
        };
        return [
          action(tr('Fix with AI chat (VibeWarden)', 'Correggi con la chat AI (VibeWarden)'), 'vibewarden.askAi', true),
          action(tr('Copy fix prompt', 'Copia il prompt di correzione'), 'vibewarden.copyPrompt'),
          ...(canIgnore(item.finding) ? [action(tr(`Ignore ${item.finding.ruleId}: false alarm`, `Ignora ${item.finding.ruleId}: falso allarme`), 'vibewarden.ignore')] : []),
        ];
      });
  }

  private hover(doc: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
    const items = this.findingsAt(doc, (f) => f.line !== undefined && f.line - 1 === position.line);
    if (items.length === 0) return undefined;
    return new vscode.Hover(
      items.map(({ finding }) => {
        const md = new vscode.MarkdownString();
        md.isTrusted = { enabledCommands: ['vibewarden.askAi', 'vibewarden.copyPrompt'] };
        md.appendMarkdown(escapeMarkdown(finding.risk));
        const arg = encodeURIComponent(JSON.stringify([finding.key]));
        md.appendMarkdown(`\n\n[${tr('Fix with AI chat', 'Correggi con la chat AI')}](command:vibewarden.askAi?${arg}) · [${tr('Copy fix prompt', 'Copia il prompt')}](command:vibewarden.copyPrompt?${arg})`);
        return md;
      }),
    );
  }

  // ---------- strumenti ----------

  private async pickFolder(): Promise<vscode.WorkspaceFolder> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    const folder = folders.length > 1 ? await vscode.window.showWorkspaceFolderPick() : folders[0];
    if (!folder) throw new Error(tr('Open a project folder first.', 'Apri prima la cartella di un progetto.'));
    return folder;
  }

  private async installHook(): Promise<void> {
    const folder = await this.pickFolder();
    const out = await runOrThrow(this.context, ['install-hook', folder.uri.fsPath], folder.uri.fsPath);
    void vscode.window.showInformationMessage(`VibeWarden: ${out.trim().replace(/\s+/g, ' ')}`);
  }

  private async scanSite(): Promise<void> {
    const folder = await this.pickFolder();
    const last = this.context.workspaceState.get<string>('site');
    const input = await vscode.window.showInputBox({
      title: tr('Check your published site', 'Controlla il sito pubblicato'),
      prompt: tr('Only a site you own: VibeWarden first checks for the verification file.', 'Solo un sito tuo: VibeWarden controlla prima che ci sia il file di verifica.'),
      placeHolder: 'https://my-app.com',
      value: last,
      ignoreFocusOut: true,
      validateInput: (v) => (normalizeUrl(v) ? undefined : tr('Enter an https address.', 'Inserisci un indirizzo https.')),
    });
    const url = input && normalizeUrl(input);
    if (!url) return;
    await this.context.workspaceState.update('site', url);
    const cwd = folder.uri.fsPath;
    const pro = this.worst()?.pro.active ?? false;
    const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: tr(`Checking ${url}`, `Controllo di ${url}`) }, () =>
      runScanner(this.context, ['scan-url', url, '--editor', '--no-report', ...(pro ? ['--active'] : [])], cwd),
    );
    if (result.code !== 0) {
      const create = tr('Create verification file', 'Crea il file di verifica');
      const hasKey = await vscode.workspace.fs.stat(vscode.Uri.joinPath(folder.uri, '.vibewarden')).then(() => true, () => false);
      const text = hasKey
        ? cleanError(result.stderr)
        : tr('First prove that the site is yours: create the verification file, publish it with your site, then check again.', 'Prima dimostra che il sito è tuo: crea il file di verifica, pubblicalo insieme al sito, poi ricontrolla.');
      const answer = await vscode.window.showWarningMessage(`VibeWarden: ${text}`, ...(hasKey ? [] : [create]));
      if (answer === create) {
        const out = await runOrThrow(this.context, ['init', cwd], cwd);
        this.print(out);
      }
      return;
    }
    const report = parseReport(result.stdout);
    this.site = report.findings;
    this.render();
    void vscode.window.showInformationMessage(
      report.findings.length
        ? tr(`${url}: ${plural(report.findings.length, 'problem', 'problems')}, listed under "Published site".`, `${url}: ${plural(report.findings.length, 'problema', 'problemi')}, sotto "Sito pubblicato".`)
        : tr(`${url}: no problems found.`, `${url}: nessun problema trovato.`),
    );
  }

  /** Testo da leggere, non da salvare: va nel pannello Output invece che in un file nuovo. */
  private print(text: string): void {
    this.output.clear();
    this.output.append(text);
    this.output.show(true);
  }

  private async createReport(): Promise<void> {
    const folder = await this.pickFolder();
    const args = ['scan', folder.uri.fsPath, '--html', '--no-report', '--no-prompts', '--fail-on', 'none'];
    if (this.reports.get(folder.uri.toString())?.pro.active) {
      const saved = this.context.globalState.get<string>('brand');
      const brand = await vscode.window.showInputBox({ title: tr('Report (1/2)', 'Report (1/2)'), prompt: tr('Your name or studio, shown on the report', 'Il tuo nome o studio, mostrato nel report'), value: saved, ignoreFocusOut: true });
      if (brand === undefined) return;
      const client = await vscode.window.showInputBox({ title: tr('Report (2/2)', 'Report (2/2)'), prompt: tr('Client name (optional)', 'Nome del cliente (facoltativo)'), ignoreFocusOut: true });
      if (client === undefined) return;
      await this.context.globalState.update('brand', brand);
      if (brand.trim()) args.push('--brand', brand.trim());
      if (client.trim()) args.push('--client', client.trim());
    }
    const target = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.joinPath(folder.uri, 'vibewarden-report.html'), filters: { HTML: ['html'] } });
    if (!target) return;
    await runOrThrow(this.context, [...args, '--html-file', target.fsPath], folder.uri.fsPath);
    const open = tr('Open', 'Apri');
    const answer = await vscode.window.showInformationMessage(tr('Report ready. Print it from the browser to save a PDF.', 'Report pronto. Per avere un PDF, stampalo dal browser.'), open);
    if (answer === open) await vscode.env.openExternal(target);
  }

  private async autoFix(): Promise<void> {
    const folder = await this.pickFolder();
    const report = this.reports.get(folder.uri.toString());
    if (!report?.autoFixes.length) {
      void vscode.window.showInformationMessage(tr('No automatic fixes here: use the fix prompt of each problem.', 'Nessuna correzione automatica qui: usa il prompt di ogni problema.'));
      return;
    }
    if (!report.pro.active) {
      const details = tr('See Pro', 'Scopri Pro');
      const answer = await vscode.window.showInformationMessage(
        tr('Automatic fixes are part of Pro. The fix prompts are free for every problem.', 'Le correzioni automatiche fanno parte di Pro. I prompt di correzione sono gratis per ogni problema.'),
        { modal: true, detail: report.autoFixes.map((f) => `• ${f.summary}`).join('\n') },
        details,
      );
      if (answer === details) this.onAction('plans');
      return;
    }
    const picks = await vscode.window.showQuickPick(
      report.autoFixes.map((f) => ({ label: f.summary, detail: f.afterwards, picked: true, id: f.id })),
      { canPickMany: true, ignoreFocusOut: true, title: tr('Choose the fixes to apply', 'Scegli le correzioni da applicare') },
    );
    if (!picks?.length) return;
    // Le correzioni lavorano sui file su disco: le modifiche non salvate andrebbero in conflitto.
    if (!(await vscode.workspace.saveAll(false))) throw new Error(tr('Save the open files first.', 'Salva prima i file aperti.'));
    const out = await runOrThrow(this.context, ['fix', folder.uri.fsPath, '--yes', '--only', picks.map((p) => p.id).join(',')], folder.uri.fsPath);
    this.print(out);
    await this.scan({ quiet: true });
  }

  private async activateLicense(): Promise<void> {
    const key = await vscode.window.showInputBox({ title: 'VibeWarden Pro', prompt: tr('Paste the licence key from the purchase email', 'Incolla la chiave di licenza dell\'email di acquisto'), password: true, ignoreFocusOut: true });
    if (!key?.trim()) return;
    try {
      const out = await runOrThrow(this.context, ['activate', key.trim()], this.context.extensionPath);
      void vscode.window.showInformationMessage(out.trim());
      await this.scan({ quiet: true });
    } catch (err) {
      if (!(err instanceof ScannerError)) throw err;
      const plans = tr('See Pro', 'Scopri Pro');
      if ((await vscode.window.showErrorMessage(`VibeWarden: ${err.message}`, plans)) === plans) this.onAction('plans');
    }
  }
}

const LEVEL: Record<Severity, vscode.DiagnosticSeverity> = {
  critical: vscode.DiagnosticSeverity.Error,
  high: vscode.DiagnosticSeverity.Error,
  medium: vscode.DiagnosticSeverity.Warning,
  low: vscode.DiagnosticSeverity.Information,
};

function toDiagnostic(f: Finding): vscode.Diagnostic {
  const line = Math.max(0, (f.line ?? 1) - 1);
  const d = new vscode.Diagnostic(new vscode.Range(line, 0, line, Number.MAX_SAFE_INTEGER), f.title, LEVEL[f.severity]);
  d.source = SOURCE;
  d.code = f.ruleId;
  return d;
}

const codeOf = (d: vscode.Diagnostic): string => String(typeof d.code === 'object' ? d.code.value : d.code);
const relative = (folder: vscode.WorkspaceFolder, uri: vscode.Uri): string => path.relative(folder.uri.fsPath, uri.fsPath).split(path.sep).join('/');

/** Il file di un problema, solo se sta davvero dentro la cartella aperta. */
function inside(folder: vscode.WorkspaceFolder, file: string): vscode.Uri | undefined {
  const uri = vscode.Uri.joinPath(folder.uri, file);
  const rel = relative(folder, uri);
  return rel && !rel.startsWith('../') && !path.isAbsolute(rel) ? uri : undefined;
}
