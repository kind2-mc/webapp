import { KObject, ObjectStream } from './browser-kind2';
import { checkArgs, logToDiagnostic, nodeResults, presetArgs } from './browser-server';

describe('ObjectStream', () => {
  it('splits the incremental JSON of Kind 2 into objects, across chunks', () => {
    const seen: KObject[] = [];
    const stream = new ObjectStream((o) => seen.push(o));
    stream.push('{\n  "objectType" : "log",\n  "value" : "a } in \\" a string"');
    expect(seen).toEqual([]);
    stream.push('\n}\n\n{"objectType" : "analysisStart", "concrete" : ["A", "B"]}\n\n{"obj');
    expect(seen.map((o) => o.objectType)).toEqual(['log', 'analysisStart']);
    expect(seen[0]['value']).toBe('a } in " a string');
    stream.push('ectType" : "analysisStop"}');
    expect(seen.map((o) => o.objectType)).toEqual(['log', 'analysisStart', 'analysisStop']);
  });
});

describe('the arguments of Kind 2', () => {
  it('use Z3 when it is chosen, cvc5 otherwise: the solvers in the browser', () => {
    expect(presetArgs({ log_level: 'note', smt: { smt_solver: 'Z3' } })).toEqual([
      '-ijson',
      '--smt_solver',
      'Z3',
    ]);
    expect(presetArgs({ log_level: 'note', smt: { smt_solver: 'Yices2' } })).toEqual([
      '-ijson',
      '--smt_solver',
      'cvc5',
    ]);
    expect(presetArgs({ log_level: 'note', smt: { smt_solver: 'detect' } })).toContain('cvc5');
    expect(presetArgs({ log_level: 'info' })).toContain('-v');
  });

  it('follow the settings, as kind2-language-server does', () => {
    const args = checkArgs(
      {
        timeout: 60,
        modules: ['BMC', 'IND'],
        slice_nodes: false,
        check_reach: true,
        ivc: false,
        ivc_categories: ['contracts'],
        ic3ia: { max: 2 },
      },
      'Top',
      'nodeDecl',
    );
    expect(args.join(' ')).toContain('--ivc false --ivc_category contracts');
    expect(args.join(' ')).toContain('--timeout 60 --enable BMC --enable IND --slice_nodes false');
    expect(args).not.toContain('--check_reach');
    expect(args).not.toContain('--ic3ia_max');
    expect(args.slice(-2)).toEqual(['--lus_main', 'Top']);
  });

  it('name the component by its kind', () => {
    expect(checkArgs({}, 'N', 'constDecl').slice(-2)).toEqual(['--lus_main_const', 'N']);
    expect(checkArgs({}, 'Color', 'typeDecl').slice(-2)).toEqual(['--lus_main_type', 'Color']);
  });
});

describe('logToDiagnostic', () => {
  it('places a message of Kind 2 at its line', () => {
    expect(
      logToDiagnostic({
        objectType: 'log',
        level: 'error',
        source: 'parse',
        value: 'Bad',
        line: 3,
        column: 11,
      }),
    ).toEqual({
      range: { start: { line: 2, character: 10 }, end: { line: 3, character: 0 } },
      severity: 1,
      source: 'Kind 2: parse',
      message: 'Bad',
    });
  });
});

describe('nodeResults', () => {
  const objects: KObject[] = [
    { objectType: 'analysisStart', top: 'Top', concrete: ['Counter'], abstract: [] },
    { objectType: 'property', name: 'ok', file: '/input.lus', line: 9, answer: { value: 'valid' } },
    { objectType: 'analysisStop' },
    { objectType: 'analysisStart', top: 'Mid', concrete: [], abstract: [] },
    {
      objectType: 'property',
      name: 'p',
      file: '/input.lus',
      line: 2,
      answer: { value: 'unknown' },
    },
  ];

  it('groups the properties by node, once their analysis is over', () => {
    const results = nodeResults('check', objects, 'inmemory://kind2/program.lus').map((r) =>
      JSON.parse(r),
    );
    // Mid has not reached analysisStop yet
    expect(results.map((r) => r.name)).toEqual(['Top']);
    expect(results[0].analyses[0].concrete).toEqual(['Counter']);
    expect(results[0].analyses[0].properties).toEqual([
      expect.objectContaining({ name: 'ok', file: 'inmemory://kind2/program.lus' }),
    ]);
  });

  it('gives the realizability of each contract, and why it is not realizable', () => {
    const results = nodeResults(
      'realizability',
      [
        { objectType: 'analysisStart', top: 'Bad', context: 'contract' },
        {
          objectType: 'realizabilityCheck',
          result: 'unrealizable',
          conflictingSet: { nodes: [{ name: 'Bad' }] },
        },
        { objectType: 'analysisStop' },
      ],
      'u',
    ).map((r) => JSON.parse(r));
    expect(results[0].analyses[0]).toEqual(
      expect.objectContaining({
        realizabilityResult: 'unrealizable',
        conflictingSet: [{ name: 'Bad' }],
      }),
    );
  });

  it('gives the minimal cut sets', () => {
    const mcs = { objectType: 'modelElementSet', class: 'mcs', nodes: [] };
    expect(nodeResults('minimalCutSet', [mcs], 'u')).toEqual([
      JSON.stringify({ mcsAnalysis: [mcs] }),
    ]);
  });
});
