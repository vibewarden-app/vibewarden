import * as vscode from 'vscode';

/** Molti italiani usano l'editor in inglese: per loro c'è l'impostazione vibewarden.language. */
export function isItalian(): boolean {
  const chosen = vscode.workspace.getConfiguration('vibewarden').get<string>('language', 'auto');
  return (chosen === 'auto' ? vscode.env.language : chosen).toLowerCase().startsWith('it');
}
export const tr = (en: string, it: string): string => (isItalian() ? it : en);
