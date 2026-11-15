import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { SETTING_GROUPS, SettingDef, SettingGroup, Settings } from '../core/settings';
import { Workspace } from '../core/workspace';

/** A line of the panel: the title of a group, or a setting. */
type Row = { group: string; depth: number } | { def: SettingDef; depth: number };

function rowsOf(groups: SettingGroup[], depth = 0): Row[] {
  return groups.flatMap((group) => [
    { group: group.title, depth },
    ...group.settings.map((def) => ({ def, depth })),
    ...rowsOf(group.groups ?? [], depth + 1),
  ]);
}

/**
 * The settings of the VS Code extension: its "Kind 2 Settings" view first
 * (contracts, merit and blame assignment), then its other settings.
 */
@Component({
  selector: 'app-settings-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './settings-panel.html',
  styleUrl: './settings-panel.css',
})
export class SettingsPanel {
  protected readonly settings = inject(Settings);
  private readonly ws = inject(Workspace);

  protected readonly rows = rowsOf(SETTING_GROUPS);

  protected isOn(def: SettingDef): boolean {
    return this.settings.values()[def.key] === true;
  }

  protected text(def: SettingDef): string {
    return String(this.settings.values()[def.key]);
  }

  protected has(def: SettingDef, item: string): boolean {
    return (this.settings.values()[def.key] as string[]).includes(item);
  }

  protected lines(def: SettingDef): string {
    return (this.settings.values()[def.key] as string[]).join('\n');
  }

  protected setNumber(def: SettingDef, input: HTMLInputElement): void {
    const value = input.valueAsNumber;
    if (Number.isFinite(value) && value >= 0) {
      this.settings.set(def.key, value as never);
    }
    input.value = this.text(def);
  }

  protected setChoice(def: SettingDef, value: string): void {
    this.settings.set(def.key, value as never);
  }

  protected toggleItem(def: SettingDef, item: string): void {
    if (!this.settings.toggleItem(def, item)) {
      this.ws.notify(`${def.title} needs at least ${def.min} selected.`, 'error');
    }
  }

  /** One option per line. Example: `--smt_logic` then `ALL`. */
  protected setLines(def: SettingDef, text: string): void {
    const items = text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '');
    this.settings.set(def.key, items as never);
  }
}
