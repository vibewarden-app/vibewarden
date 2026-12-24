import { execFile } from 'node:child_process';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { isItalian } from './i18n';
import { cleanError } from './model';

export class ScannerError extends Error {}

export interface RunResult {
  stdout: string;
  stderr: string;
  code: number;
}

/**
 * Esegue lo scanner incluso nell'estensione, con il motore Node di VS Code: niente da installare.
 * Nessuna shell: gli argomenti arrivano così come sono.
 */
export function runScanner(context: vscode.ExtensionContext, args: string[], cwd: string, signal?: AbortSignal): Promise<RunResult> {
  const cli = context.asAbsolutePath(path.join('scanner', 'dist', 'cli.js'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    NO_COLOR: '1',
    VIBEWARDEN_LANG: isItalian() ? 'it' : 'en',
    VIBEWARDEN_CACHE_DIR: path.join(context.globalStorageUri.fsPath, 'osv'),
  };
  delete env.NODE_OPTIONS; // quelle del debugger di VS Code non servono qui
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [cli, ...args], { cwd, env, signal, maxBuffer: 64 * 1024 * 1024, timeout: 180_000, windowsHide: true }, (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') {
        reject(error);
        return;
      }
      resolve({ stdout, stderr, code: error ? Number(error.code) : 0 });
    });
  });
}

/** Come runScanner, ma un codice di uscita diverso da 0 diventa un errore con il messaggio dello scanner. */
export async function runOrThrow(context: vscode.ExtensionContext, args: string[], cwd: string, signal?: AbortSignal): Promise<string> {
  const result = await runScanner(context, args, cwd, signal);
  if (result.code !== 0) throw new ScannerError(cleanError(result.stderr) || result.stdout.trim().slice(0, 600) || `exit code ${result.code}`);
  return result.stdout;
}
