import * as vscode from 'vscode';
import { tr } from './i18n';
import { canIgnore, groupBySeverity, type Finding, type Severity } from './model';

/** Un problema con la cartella da cui viene; folder manca per quelli del sito pubblicato. */
export interface Item {
  finding: Finding;
  folder?: vscode.WorkspaceFolder;
}
type Node = { severity: Severity; items: Item[] } | { site: true; items: Item[] } | Item;

const isItem = (n: Node): n is Item => 'finding' in n;

export const severityName = (s: Severity): string =>
  ({ critical: tr('Critical', 'Critici'), high: tr('High', 'Alti'), medium: tr('Medium', 'Medi'), low: tr('Low', 'Bassi') })[s];

const ICON: Record<Severity, vscode.ThemeIcon> = {
  critical: new vscode.ThemeIcon('error', new vscode.ThemeColor('list.errorForeground')),
  high: new vscode.ThemeIcon('warning', new vscode.ThemeColor('list.warningForeground')),
  medium: new vscode.ThemeIcon('info', new vscode.ThemeColor('charts.blue')),
  low: new vscode.ThemeIcon('circle-outline'),
};

export class ProblemsTree implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private items: Item[] = [];
  private siteItems: Item[] = [];

  update(items: Item[], siteItems: Item[]): void {
    this.items = items;
    this.siteItems = siteItems;
    this.changed.fire();
  }

  getChildren(node?: Node): Node[] {
    if (node) return isItem(node) ? [] : node.items;
    const groups: Node[] = groupBySeverity(this.items.map((i) => i.finding)).map(([severity]) => ({ severity, items: this.items.filter((i) => i.finding.severity === severity) }));
    if (this.siteItems.length) groups.push({ site: true, items: this.siteItems });
    return groups;
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if (!isItem(node)) {
      const site = 'site' in node;
      const label = site ? tr('Published site', 'Sito pubblicato') : severityName(node.severity);
      const item = new vscode.TreeItem(label, !site && node.severity === 'low' ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.Expanded);
      item.id = site ? 'site' : node.severity;
      item.description = String(node.items.length);
      return item;
    }
    const f = node.finding;
    const item = new vscode.TreeItem(f.title);
    item.description = `${f.file}${f.line ? `:${f.line}` : ''}${f.commit ? ` · ${tr('in git history', 'nella cronologia git')}` : ''}`;
    item.iconPath = ICON[f.severity];
    const tip = new vscode.MarkdownString();
    tip.appendText(`${f.title}\n\n${f.risk}`);
    item.tooltip = tip;
    item.contextValue = node.folder && canIgnore(f) ? 'finding.ignorable' : 'finding';
    item.command = { command: 'vibewarden.show', title: '', arguments: [node] };
    return item;
  }
}
