import { normalizeOption, searchOptions, toOptionDefs } from './options';
import { WireArgument } from './wire';

function arg(extra: Partial<WireArgument>): WireArgument {
  return {
    type: null,
    prefix: '--',
    allowedValues: null,
    description: '',
    defaultValue: '',
    min: 0,
    max: 0,
    ...extra,
  };
}

const defs = toOptionDefs({
  timeout: arg({
    type: 'float',
    defaultValue: '0',
    min: 0,
    max: 300,
    description: 'Wallclock timeout',
  }),
  smt_solver: arg({
    type: 'string',
    allowedValues: ['Z3', 'cvc5'],
    defaultValue: 'Z3',
    description: 'Choose an SMT solver',
  }),
  enable: arg({
    type: 'string',
    allowedValues: ['IC3', 'BMC'],
    defaultValue: '[BMC, IND]',
    description: 'Enable a module',
  }),
  ic3_check_inductive: arg({
    type: 'boolean',
    defaultValue: 'true',
    description: 'Check inductiveness',
  }),
  unroll_max: arg({
    type: 'int',
    defaultValue: '0',
    min: 0,
    max: 1000,
    description: 'Maximal iterations for BMC',
  }),
  smt_trace: arg({ description: 'Write all SMT commands to files' }),
  xml: arg({ description: 'Output in XML' }),
});
const byName = new Map(defs.map((def) => [def.name, def]));

describe('toOptionDefs', () => {
  it('hides the options the server sets itself', () => {
    expect(byName.has('xml')).toBe(false);
  });

  it('starts each option with a value the server accepts', () => {
    expect(byName.get('smt_solver')?.initial).toBe('Z3');
    // The default of `enable` is a list, which is not one of its allowed values.
    expect(byName.get('enable')?.initial).toBe('IC3');
    // Adding a boolean option means flipping its default.
    expect(byName.get('ic3_check_inductive')?.initial).toBe('false');
    expect(byName.get('smt_trace')).toMatchObject({ type: 'flag', initial: '' });
  });
});

describe('normalizeOption', () => {
  it('clamps numbers to their range', () => {
    expect(normalizeOption(byName.get('timeout')!, '500')).toBe('300');
    expect(normalizeOption(byName.get('unroll_max')!, '-3')).toBe('0');
  });

  it('sends the timeout as whole seconds', () => {
    expect(normalizeOption(byName.get('timeout')!, '12.6')).toBe('13');
  });

  it('rejects what the server would reject', () => {
    expect(normalizeOption(byName.get('timeout')!, 'soon')).toBeNull();
    expect(normalizeOption(byName.get('smt_solver')!, 'Yices')).toBeNull();
    expect(normalizeOption(byName.get('ic3_check_inductive')!, 'yes')).toBeNull();
  });
});

describe('searchOptions', () => {
  it('ranks names that start with the query first', () => {
    const names = searchOptions(defs, 'smt', new Set()).map((def) => def.name);
    expect(names).toEqual(['smt_solver', 'smt_trace']);
  });

  it('searches descriptions and skips options already in use', () => {
    expect(searchOptions(defs, 'bmc', new Set()).map((def) => def.name)).toEqual(['unroll_max']);
    expect(searchOptions(defs, 'smt', new Set(['smt_solver'])).map((def) => def.name)).toEqual([
      'smt_trace',
    ]);
    expect(searchOptions(defs, '  ', new Set())).toEqual([]);
  });
});
