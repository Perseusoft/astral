// "Astral: Open Report": a run's report.html in a webview limited to the
// run's --out folder, with a strict CSP; or in the default browser.

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';

import { isExternalLink, prepareReportHtml, resolveReportLink } from '../model/report';

const panels = new Map<string, vscode.WebviewPanel>();

export function showReport(reportHtml: string, title: string): void {
  const dir = path.dirname(reportHtml);
  const existing = panels.get(reportHtml);
  const panel =
    existing ??
    vscode.window.createWebviewPanel('astral.report', title, vscode.ViewColumn.Beside, {
      enableScripts: true, // only scripts with the per-render nonce (see prepareReportHtml)
      enableForms: false,
      localResourceRoots: [vscode.Uri.file(dir)],
      retainContextWhenHidden: false,
    });
  if (!existing) {
    panels.set(reportHtml, panel);
    panel.onDidDispose(() => panels.delete(reportHtml));
    panel.webview.onDidReceiveMessage((m: unknown) => {
      if (typeof m !== 'object' || m === null) return;
      const { type, href } = m as { type?: unknown; href?: unknown };
      if (type !== 'open' || typeof href !== 'string') return;
      if (isExternalLink(href)) {
        void vscode.env.openExternal(vscode.Uri.parse(href));
        return;
      }
      const file = resolveReportLink(dir, href);
      if (file && existsSync(file)) void vscode.commands.executeCommand('vscode.open', vscode.Uri.file(file), vscode.ViewColumn.Active);
    });
  }
  panel.title = title;
  const html = readFileSync(reportHtml, 'utf8');
  panel.webview.html = prepareReportHtml(html, {
    cspSource: panel.webview.cspSource,
    baseHref: `${panel.webview.asWebviewUri(vscode.Uri.file(dir)).toString()}/`,
    nonce: randomBytes(16).toString('base64').replace(/[^A-Za-z0-9]/g, ''),
  });
  panel.reveal(undefined, true);
}

export async function openReportExternally(reportHtml: string): Promise<void> {
  await vscode.env.openExternal(vscode.Uri.file(reportHtml));
}
