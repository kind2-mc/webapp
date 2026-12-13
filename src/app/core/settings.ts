import { Injectable, signal } from '@angular/core';

import { readStored, writeStored } from './storage';

/**
 * The settings of the Kind 2 extension for VS Code (`kind2.*` in its
 * package.json), with the same names, defaults and meaning.
 *
 * Left out, because they are paths on the machine that runs Kind 2, which a
 * public server ignores: `kind2_path`, the solver executables, `output_dir`,
 * and the options that only write files there (`testgen`, `certif`).
 */
export interface Kind2Settings {
  smt_solver: string;
  smt_qe_solver: string;
  smt_itp_solver: string;
  check_sat_assume: boolean;
  ind_print_cex: boolean;
  ic3ia_max: number;
  compositional: boolean;
  modular: boolean;
  ivc: boolean;
  ivc_must: boolean;
  ivc_all: boolean;
  ivc_uc_to: number;
  ivc_categories: string[];
  minimize_program: string;
  mcs_all: boolean;
  mcs_categories: string[];
  timeout: number;
  modules: string[];
  slice_nodes: boolean;
  check_reach: boolean;
  check_nonvacuity: boolean;
  check_subproperties: boolean;
  log_level: string;
  other_options: string[];
}

export const CATEGORIES = ['node_calls', 'contracts', 'equations', 'assertions', 'annotations'];

export const DEFAULT_SETTINGS: Kind2Settings = {
  smt_solver: 'detect',
  smt_qe_solver: 'detect',
  smt_itp_solver: 'detect',
  check_sat_assume: true,
  ind_print_cex: false,
  ic3ia_max: 2,
  compositional: false,
  modular: false,
  ivc: false,
  ivc_must: false,
  ivc_all: false,
  ivc_uc_to: 0,
  ivc_categories: [...CATEGORIES],
  minimize_program: 'no',
  mcs_all: false,
  mcs_categories: [...CATEGORIES],
  timeout: 120,
  modules: [],
  slice_nodes: true,
  check_reach: true,
  check_nonvacuity: true,
  check_subproperties: true,
  log_level: 'note',
  other_options: [],
};

export type SettingKey = keyof Kind2Settings;

/** How a setting is edited. */
export interface SettingDef {
  key: SettingKey;
  title: string;
  description: string;
  /** `toggle` boolean, `number`, `choice` one of `choices`, `set` several of `choices`, `list` free text items. */
  control: 'toggle' | 'number' | 'choice' | 'set' | 'list';
  choices?: { value: string; label: string }[];
  /** For `set`: how many must stay selected. */
  min?: number;
}

const choices = (...values: string[]) => values.map((value) => ({ value, label: value }));
const CATEGORY_CHOICES = [
  { value: 'node_calls', label: 'Node calls' },
  { value: 'contracts', label: 'Contracts' },
  { value: 'equations', label: 'Equations' },
  { value: 'assertions', label: 'Assertions' },
  { value: 'annotations', label: 'Annotations' },
];

/** A group of settings; groups nest like the "Kind 2 Settings" view of the extension. */
export interface SettingGroup {
  title: string;
  settings: SettingDef[];
  groups?: SettingGroup[];
}

/** The "Kind 2 Settings" view of the extension, followed by its other settings. */
export const SETTING_GROUPS: SettingGroup[] = [
  {
    title: 'Contracts',
    settings: [
      {
        key: 'compositional',
        title: 'Compositional',
        description: 'Abstract subnodes with a contract.',
        control: 'toggle',
      },
      {
        key: 'modular',
        title: 'Modular',
        description: 'Bottom-up analysis of each node.',
        control: 'toggle',
      },
    ],
  },
  {
    title: 'Merit Assignment',
    settings: [
      {
        key: 'ivc',
        title: 'Inductive Validity Core (IVC) Generation',
        description:
          'Enable inductive validity core generation: the parts of the model that a proof needs.',
        control: 'toggle',
      },
    ],
    groups: [
      {
        title: 'IVC Properties',
        settings: [
          {
            key: 'ivc_all',
            title: 'IVC All',
            description: 'Compute all the Minimal Inductive Validity Cores.',
            control: 'toggle',
          },
          {
            key: 'ivc_categories',
            title: 'IVC Categories',
            description: 'Minimize only a specific category of elements.',
            control: 'set',
            choices: CATEGORY_CHOICES,
            min: 1,
          },
          {
            key: 'ivc_uc_to',
            title: 'Unsat core timeout',
            description:
              'Timeout in milliseconds for each unsat core check sent to the solver. 0 means no timeout.',
            control: 'number',
          },
          {
            key: 'ivc_must',
            title: 'IVC Must Set',
            description: 'Compute the MUST set in addition to the IVCs.',
            control: 'toggle',
          },
        ],
      },
    ],
  },
  {
    title: 'Blame Assignment',
    settings: [],
    groups: [
      {
        title: 'MCS Properties',
        settings: [
          {
            key: 'mcs_all',
            title: 'MCS all',
            description: 'Compute all the Minimal Cut Sets instead of just one.',
            control: 'toggle',
          },
          {
            key: 'mcs_categories',
            title: 'MCS categories',
            description: 'Minimize only a specific category of elements.',
            control: 'set',
            choices: CATEGORY_CHOICES,
            min: 1,
          },
        ],
      },
    ],
  },
  {
    title: 'Analysis',
    settings: [
      {
        key: 'timeout',
        title: 'Timeout',
        description: 'Wallclock timeout in seconds.',
        control: 'number',
      },
      {
        key: 'modules',
        title: 'Modules',
        description: 'Enabled Kind modules. Leave empty for the default ones.',
        control: 'set',
        choices: choices(
          'IC3',
          'IC3QE',
          'IC3IA',
          'BMC',
          'IND',
          'IND2',
          'INVGEN',
          'INVGENOS',
          'INVGENINT',
          'INVGENINTOS',
          'INVGENMACH',
          'INVGENMACHOS',
          'INVGENREAL',
          'INVGENREALOS',
          'C2I',
          'interpreter',
          'MCS',
          'CONTRACTCK',
        ),
      },
      {
        key: 'slice_nodes',
        title: 'Slice nodes',
        description:
          'Only equations that are relevant for checking the contract and properties of a node are considered.',
        control: 'toggle',
      },
      {
        key: 'check_reach',
        title: 'Check reachability',
        description: 'Check reachability properties (including non-vacuity checks).',
        control: 'toggle',
      },
      {
        key: 'check_nonvacuity',
        title: 'Check non-vacuity',
        description:
          'Check non-vacuity of contract modes and conditional properties. Ignored if reachability is off.',
        control: 'toggle',
      },
      {
        key: 'check_subproperties',
        title: 'Check subproperties',
        description: 'Check properties of subnodes in addition to properties of the main node.',
        control: 'toggle',
      },
      {
        key: 'ind_print_cex',
        title: 'Induction: print counterexamples',
        description: 'Print counterexamples to induction.',
        control: 'toggle',
      },
      {
        key: 'ic3ia_max',
        title: 'IC3IA processes',
        description: 'Maximum number of IC3IA parallel processes.',
        control: 'number',
      },
      {
        key: 'minimize_program',
        title: 'Minimize program',
        description:
          'Minimize the source Lustre program according to the inductive validity core(s) computed.',
        control: 'choice',
        choices: choices('no', 'valid_lustre', 'concise'),
      },
      {
        key: 'log_level',
        title: 'Log level',
        description: 'Levels of log messages.',
        control: 'choice',
        choices: choices('off', 'fatal', 'error', 'warn', 'note', 'info', 'debug', 'trace'),
      },
      {
        key: 'other_options',
        title: 'Other options',
        description:
          'Other options to pass to Kind 2, one per item. Example: --smt_logic, then ALL.',
        control: 'list',
      },
    ],
  },
  {
    title: 'SMT Solvers',
    settings: [
      {
        key: 'smt_solver',
        title: 'Main SMT solver',
        description:
          'Set the main SMT solver. It must be installed on the server. In the browser: Z3, or cvc5 for any other choice.',
        control: 'choice',
        choices: choices(
          'detect',
          'Bitwuzla',
          'cvc5',
          'MathSAT',
          'SMTInterpol',
          'Yices',
          'Yices2',
          'Z3',
        ),
      },
      {
        key: 'smt_qe_solver',
        title: 'QE SMT solver',
        description: 'Set the SMT solver to use for quantifier elimination.',
        control: 'choice',
        choices: choices('detect', 'cvc5', 'Z3'),
      },
      {
        key: 'smt_itp_solver',
        title: 'ITP SMT solver',
        description: 'Set the SMT solver to use for interpolation.',
        control: 'choice',
        choices: choices(
          'detect',
          'cvc5qe',
          'MathSAT',
          'OpenSMT',
          'SMTInterpol',
          'Z3qe',
          'Bitwuzla',
        ),
      },
      {
        key: 'check_sat_assume',
        title: 'Check-sat assuming',
        description: 'Use check-sat-assuming, or simulate with push/pop.',
        control: 'toggle',
      },
    ],
  },
];

/**
 * The answer to the server's `workspace/configuration` request for the
 * section `kind2`: the settings, nested as in the extension.
 */
export function toServerConfiguration(settings: Kind2Settings): Record<string, unknown> {
  return {
    // Paths: the server uses its own in safe mode. These are the extension's defaults.
    kind2_path: '',
    output_dir: '',
    smt: {
      smt_solver: settings.smt_solver,
      smt_qe_solver: settings.smt_qe_solver,
      smt_itp_solver: settings.smt_itp_solver,
      check_sat_assume: settings.check_sat_assume,
      mathsat_bin: 'mathsat',
      opensmt_bin: 'opensmt',
      smtinterpol_jar: 'smtinterpol.jar',
      bitwuzla_bin: 'bitwuzla',
      z3_bin: '',
      cvc5_bin: 'cvc5',
      yices_bin: 'yices',
      yices2_bin: 'yices-smt2',
    },
    ind: { ind_print_cex: settings.ind_print_cex },
    ic3ia: { max: settings.ic3ia_max },
    test: { testgen: false },
    certif: { certif: false },
    contracts: { compositional: settings.compositional },
    ivc: settings.ivc,
    ivc_must: settings.ivc_must,
    ivc_all: settings.ivc_all,
    ivc_uc_to: settings.ivc_uc_to,
    ivc_categories: settings.ivc_categories,
    minimize_program: settings.minimize_program,
    mcs: false,
    mcs_all: settings.mcs_all,
    mcs_categories: settings.mcs_categories,
    timeout: settings.timeout,
    modules: settings.modules,
    modular: settings.modular,
    slice_nodes: settings.slice_nodes,
    check_reach: settings.check_reach,
    check_nonvacuity: settings.check_nonvacuity,
    check_subproperties: settings.check_subproperties,
    log_level: settings.log_level,
    other_options: settings.other_options,
  };
}

/** Keeps what is valid in stored settings; anything else gets its default. */
export function sanitizeSettings(stored: unknown): Kind2Settings {
  const settings: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  if (stored && typeof stored === 'object') {
    for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
      const value = (stored as Record<string, unknown>)[key];
      if (Array.isArray(fallback)) {
        if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
          settings[key] = value;
        }
      } else if (
        typeof value === typeof fallback &&
        (typeof value !== 'number' || Number.isFinite(value))
      ) {
        settings[key] = value;
      }
    }
  }
  return settings as unknown as Kind2Settings;
}

const SETTINGS_KEY = 'kind2.settings';

/** The Kind 2 settings of this browser. */
@Injectable({ providedIn: 'root' })
export class Settings {
  readonly values = signal<Kind2Settings>(sanitizeSettings(readStored(SETTINGS_KEY)));

  set<K extends SettingKey>(key: K, value: Kind2Settings[K]): void {
    this.values.update((settings) => ({ ...settings, [key]: value }));
    writeStored(SETTINGS_KEY, this.values());
  }

  toggle(key: SettingKey): void {
    const value = this.values()[key];
    if (typeof value === 'boolean') {
      this.set(key, !value as never);
    }
  }

  /** Adds or removes one item of a `set` setting, keeping at least `min` items. */
  toggleItem(def: SettingDef, item: string): boolean {
    const current = this.values()[def.key] as string[];
    const next = current.includes(item)
      ? current.filter((value) => value !== item)
      : [...current, item];
    if (next.length < (def.min ?? 0)) {
      return false;
    }
    this.set(def.key, next as never);
    return true;
  }

  reset(): void {
    this.values.set({
      ...DEFAULT_SETTINGS,
      ivc_categories: [...CATEGORIES],
      mcs_categories: [...CATEGORIES],
    });
    writeStored(SETTINGS_KEY, this.values());
  }
}
