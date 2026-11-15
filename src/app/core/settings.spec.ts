import {
  DEFAULT_SETTINGS,
  SETTING_GROUPS,
  SettingGroup,
  sanitizeSettings,
  toServerConfiguration,
} from './settings';

describe('toServerConfiguration', () => {
  it('nests the settings as the language server reads them', () => {
    const config = toServerConfiguration({
      ...DEFAULT_SETTINGS,
      modular: true,
      compositional: true,
      smt_solver: 'Z3',
      timeout: 30,
    });
    expect(config).toMatchObject({
      modular: true,
      timeout: 30,
      contracts: { compositional: true },
      smt: { smt_solver: 'Z3', smt_qe_solver: 'detect', check_sat_assume: true, z3_bin: '' },
      ind: { ind_print_cex: false },
      ic3ia: { max: 2 },
      ivc: false,
      ivc_categories: ['node_calls', 'contracts', 'equations', 'assertions', 'annotations'],
      log_level: 'note',
      other_options: [],
    });
  });

  it('has every key the server asks for', () => {
    // From getPresetKind2Api and getCheckKind2Api of kind2-language-server.
    const config = toServerConfiguration(DEFAULT_SETTINGS);
    for (const key of [
      'kind2_path',
      'smt',
      'log_level',
      'ivc',
      'ivc_must',
      'ivc_all',
      'mcs_all',
      'ivc_categories',
      'mcs_categories',
      'ivc_uc_to',
      'minimize_program',
      'ind',
      'ic3ia',
      'test',
      'contracts',
      'certif',
      'output_dir',
      'timeout',
      'modules',
      'modular',
      'slice_nodes',
      'check_reach',
      'check_nonvacuity',
      'check_subproperties',
      'other_options',
    ]) {
      expect(config, key).toHaveProperty(key);
    }
    for (const key of [
      'smt_solver',
      'smt_qe_solver',
      'smt_itp_solver',
      'check_sat_assume',
      'bitwuzla_bin',
      'cvc5_bin',
      'mathsat_bin',
      'opensmt_bin',
      'smtinterpol_jar',
      'yices_bin',
      'yices2_bin',
      'z3_bin',
    ]) {
      expect(config['smt'], key).toHaveProperty(key);
    }
  });
});

describe('sanitizeSettings', () => {
  it('keeps what is valid and falls back to the defaults', () => {
    const settings = sanitizeSettings({
      modular: true,
      timeout: 'soon',
      modules: ['BMC'],
      ivc_categories: [1],
      extra: 1,
    });
    expect(settings.modular).toBe(true);
    expect(settings.timeout).toBe(DEFAULT_SETTINGS.timeout);
    expect(settings.modules).toEqual(['BMC']);
    expect(settings.ivc_categories).toEqual(DEFAULT_SETTINGS.ivc_categories);
    expect(settings).not.toHaveProperty('extra');
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  });
});

describe('SETTING_GROUPS', () => {
  it('has a control for every setting, once', () => {
    const keys = (groups: SettingGroup[]): string[] =>
      groups.flatMap((group) => [
        ...group.settings.map((def) => def.key),
        ...keys(group.groups ?? []),
      ]);
    expect(keys(SETTING_GROUPS).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort());
  });
});
