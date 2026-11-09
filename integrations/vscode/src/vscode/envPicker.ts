// The env each project runs against, picked from the status bar. Protected
// envs carry a lock; only readOnly tests run there (the run handler asks
// before running them and never sends the others).

import * as vscode from 'vscode';

import type { Listing } from '../cli/types';
import { NO_ENV, envOptions, envStatusText, resolvePickedEnv } from '../model/envs';
import type { Projects } from './projects';

const KEY = (root: string): string => `astral.env:${root}`;

export class EnvPicker implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem('astral.env', vscode.StatusBarAlignment.Left, 50);
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly state: vscode.Memento,
    private readonly projects: Projects,
  ) {
    this.item.name = vscode.l10n.t('Astral test env');
    this.item.command = 'astral.pickEnv';
    this.disposables.push(
      this.item,
      projects.onDidChange(() => this.update()),
      vscode.window.onDidChangeActiveTextEditor(() => this.update()),
      vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('astral.defaultEnv') && this.update()),
    );
  }

  /** The env to pass as `--env` for a project (undefined: none). */
  picked(listing: Listing): string | undefined {
    const setting = vscode.workspace.getConfiguration('astral').get<string>('defaultEnv');
    return resolvePickedEnv(listing, this.state.get<string>(KEY(listing.project.root)), setting);
  }

  /** The project the status bar is about: the active file's, else the first. */
  private current(): Listing | undefined {
    const file = vscode.window.activeTextEditor?.document.uri.fsPath;
    const fromFile = file ? this.projects.forFile(file)?.listing : undefined;
    return fromFile ?? this.projects.all().find((p) => p.listing)?.listing;
  }

  update(): void {
    const listing = this.current();
    if (!listing) {
      this.item.hide();
      return;
    }
    const s = envStatusText(listing, this.picked(listing));
    const multi = this.projects.all().filter((p) => p.listing).length > 1;
    const prefix = multi ? `${listing.project.name}: ` : '';
    if (s.env) {
      this.item.text = `${s.protected ? '$(lock)' : '$(beaker)'} ${prefix}${s.env}`;
      this.item.tooltip = s.protected
        ? vscode.l10n.t('Astral env {0} (protected: only readOnly tests run). Click to change.', s.env)
        : vscode.l10n.t('Astral env {0}. Click to change.', s.env);
      this.item.backgroundColor = s.protected ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    } else {
      this.item.text = `$(beaker) ${prefix}${vscode.l10n.t("each test's env")}`;
      this.item.tooltip = vscode.l10n.t("Astral: each test runs on its own env (else the project's defaultEnv). Click to pick one.");
      this.item.backgroundColor = undefined;
    }
    this.item.show();
  }

  /** `astral.pickEnv`: choose the project (when several), then the env. */
  async pick(): Promise<void> {
    const listed = this.projects.all().filter((p): p is typeof p & { listing: Listing } => !!p.listing);
    if (listed.length === 0) {
      void vscode.window.showInformationMessage(vscode.l10n.t('No Astral project (.astral/config.json) in this workspace.'));
      return;
    }
    let listing = this.current() ?? listed[0].listing;
    if (listed.length > 1) {
      const p = await vscode.window.showQuickPick(
        listed.map((s) => ({ label: s.listing.project.name, description: s.root, listing: s.listing })),
        { title: vscode.l10n.t('Astral: project') },
      );
      if (!p) return;
      listing = p.listing;
    }
    const picked = this.picked(listing);
    const items = envOptions(listing).map((o) => {
      const current = o.name === picked;
      if (o.name === undefined) {
        return {
          label: `${current ? '$(check) ' : ''}${vscode.l10n.t("Each test's own env")}`,
          description: listing.defaultEnv ? vscode.l10n.t('default: {0}', listing.defaultEnv) : undefined,
          detail: vscode.l10n.t('No --env: a test uses its own env, a collection the defaultEnv.'),
          value: NO_ENV,
        };
      }
      const tags = [o.isConfigDefault ? vscode.l10n.t('defaultEnv') : undefined, o.protected ? vscode.l10n.t('protected: only readOnly tests run') : undefined].filter(Boolean);
      return {
        label: `${current ? '$(check) ' : ''}${o.protected ? '$(lock) ' : ''}${o.name}`,
        description: o.baseUrl,
        detail: tags.length ? tags.join(' · ') : undefined,
        value: o.name,
      };
    });
    const choice = await vscode.window.showQuickPick(items, { title: vscode.l10n.t('Astral: env for {0}', listing.project.name) });
    if (!choice) return;
    await this.state.update(KEY(listing.project.root), choice.value);
    this.update();
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
