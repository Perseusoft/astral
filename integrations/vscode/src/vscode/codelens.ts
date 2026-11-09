// CodeLens on saved tests (`.astral/tests/*.astral.js`): ▶ Run and
// ▶ Open in Astral, on the header line.

import * as vscode from 'vscode';

import { parseTestHeader } from '../model/discovery';

export const TEST_FILE_SELECTOR: vscode.DocumentSelector = { scheme: 'file', pattern: '**/.astral/tests/*.astral.js' };

export class AstralCodeLens implements vscode.CodeLensProvider {
  provideCodeLenses(doc: vscode.TextDocument): vscode.CodeLens[] {
    const header = parseTestHeader(doc.lineAt(0).text);
    if (!header) return [];
    const range = new vscode.Range(0, 0, 0, 0);
    return [
      new vscode.CodeLens(range, { title: `▶ ${vscode.l10n.t('Run')}`, command: 'astral.runFile', arguments: [doc.uri], tooltip: vscode.l10n.t('Run {0} with astral-test', header.id) }),
      new vscode.CodeLens(range, {
        title: `▶ ${vscode.l10n.t('Open in Astral')}`,
        command: 'astral.openInAstral',
        arguments: [doc.uri],
        tooltip: vscode.l10n.t('Show {0} in the Astral app, ready to Play', header.id),
      }),
    ];
  }
}
