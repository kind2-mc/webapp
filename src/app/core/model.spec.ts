import { WireComponent, WireCutSets, WireNodeResult, WireProperty } from './lsp/protocol';
import {
  KComponent,
  actionsOf,
  analysisLabel,
  applyCheck,
  applyCutSets,
  applyRealizability,
  componentStates,
  displayState,
  lineMarkers,
  selectSet,
  summarize,
  toComponents,
} from './model';

const URI = 'inmemory://kind2/program.lus';

/** As `kind2/getComponents` answers for a file with one of each declaration. */
const WIRE: WireComponent[] = [
  {
    kind: 'typeDecl',
    name: 'Nat',
    containsRefinementType: 'true',
    startLine: 2,
    endLine: 2,
    file: URI,
  },
  { kind: 'constDecl', name: 'N', startLine: 4, endLine: 4, file: URI },
  { kind: 'paramDecl', name: 'M', startLine: 5, endLine: 5, file: URI },
  {
    kind: 'node',
    name: 'Ext',
    imported: 'true',
    startLine: 7,
    endLine: 8,
    contractStartLine: 8,
    file: URI,
  },
  { kind: 'function', name: 'f', imported: 'false', startLine: 9, endLine: 10, file: URI },
  {
    kind: 'node',
    name: 'top',
    imported: 'false',
    startLine: 11,
    endLine: 15,
    contractStartLine: 12,
    file: URI,
  },
  {
    kind: 'node',
    name: 'other',
    imported: 'false',
    startLine: 3,
    endLine: 3,
    file: 'inmemory://kind2/included.lus',
  },
];

const components = () => toComponents(WIRE, URI);
const find = (list: KComponent[], name: string) =>
  list.find((component) => component.name === name)!;

function property(
  name: string,
  line: number,
  answer: string,
  extra: Partial<WireProperty> = {},
): WireProperty {
  return { name, line, column: 3, answer: { source: 'ind', value: answer }, ...extra };
}

function check(name: string, properties: WireProperty[], extra: object = {}): WireNodeResult {
  return { name, analyses: [{ abstract: [], concrete: ['f'], properties, ...extra }] };
}

describe('toComponents', () => {
  it('keeps the components of the document, in source order', () => {
    expect(components().map((c) => [c.name, c.kind, c.line])).toEqual([
      ['Nat', 'typeDecl', 2],
      ['N', 'constDecl', 4],
      ['M', 'paramDecl', 5],
      ['Ext', 'nodeDecl', 7],
      ['f', 'nodeDecl', 9],
      ['top', 'nodeDecl', 11],
    ]);
  });

  it('reads where the contract is, and what is imported', () => {
    const list = components();
    expect(find(list, 'top').contractLine).toBe(12);
    expect(find(list, 'f').contractLine).toBe(9);
    expect(find(list, 'Ext').imported).toBe(true);
    expect(find(list, 'Nat').hasRefType).toBe(true);
    expect(list.every((c) => c.idleState === 'pending' && !c.running)).toBe(true);
  });
});

describe('actionsOf', () => {
  it('offers the code lenses of the VS Code extension', () => {
    const list = components();
    expect(actionsOf(find(list, 'top'))).toEqual([
      'check',
      'minimalCutSet',
      'realizability',
      'simulate',
      'raw',
      'reveal',
    ]);
    expect(actionsOf(find(list, 'Ext'))).toEqual(['realizability', 'simulate', 'reveal']);
    expect(actionsOf(find(list, 'Nat'))).toEqual(['realizability', 'reveal']);
    expect(actionsOf(find(list, 'M'))).toEqual(['realizability', 'reveal']);
    expect(actionsOf(find(list, 'N'))).toEqual(['check', 'realizability', 'reveal']);
    expect(actionsOf({ ...find(list, 'top'), running: true })).toEqual([
      'cancel',
      'simulate',
      'raw',
      'reveal',
    ]);
  });
});

describe('applyCheck', () => {
  it('turns answers into states', () => {
    const list = applyCheck(components(), 'top', [
      check('top', [
        property('a', 13, 'valid'),
        property('b', 14, 'falsifiable', {
          counterExample: [{ blockType: 'node', name: 'top', streams: [] }],
        }),
        property('c', 14, 'reachable'),
        property('d', 14, 'unreachable'),
        property('e', 14, 'unknown'),
        property('candidate', 14, 'valid', { isCandidate: true }),
      ]),
    ]);
    const top = find(list, 'top');
    expect(top.analyses[0].properties.map((p) => p.state)).toEqual([
      'passed',
      'failed',
      'reachable',
      'unreachable',
      'unknown',
    ]);
    expect(top.analyses[0].properties[0].detail).toBe('valid · ind');
    expect(top.analyses[0].properties[1].trace).toHaveLength(1);
    expect(componentStates(top)).toEqual(['failed']);
    expect(analysisLabel(top.analyses[0])).toBe('Abstract: none - Concrete: [f]');
  });

  it('counts a component with nothing to prove as passed', () => {
    const top = find(applyCheck(components(), 'top', [{ name: 'top', analyses: [] }]), 'top');
    expect(componentStates(top)).toEqual(['passed']);
  });

  it('does not hold a property against a component when another analysis proves it', () => {
    const top = find(
      applyCheck(components(), 'top', [
        {
          name: 'top',
          analyses: [
            { abstract: ['f'], concrete: [], properties: [property('p', 13, 'unknown')] },
            { abstract: [], concrete: ['f'], properties: [property('p', 13, 'valid')] },
          ],
        },
      ]),
      'top',
    );
    expect(componentStates(top)).toEqual(['passed']);
    expect(summarize([top])).toEqual({ passed: 1, failed: 0, unknown: 0 });
  });

  it('gives the nodes called by the component their results, with modular analysis', () => {
    const list = applyCheck(components(), 'top', [
      check('top', [property('a', 13, 'valid')]),
      check('f', [property('g', 10, 'falsifiable')]),
    ]);
    expect(componentStates(find(list, 'top'))).toEqual(['passed']);
    expect(componentStates(find(list, 'f'))).toEqual(['failed']);
  });

  it('finds a generic node by its base name', () => {
    const list = applyCheck(components(), 'top', [
      check('top<<int>>', [property('a', 13, 'valid')]),
    ]);
    expect(componentStates(find(list, 'top'))).toEqual(['passed']);
  });

  it('shows the first IVC, and keeps the selection across updates', () => {
    const ivc = (line: number) => ({
      nodes: [{ name: 'top', elements: [{ name: 'eq', line, column: 3 }] }],
    });
    const results = [
      check('top', [property('a', 13, 'valid')], {
        ivcAnalysis: [ivc(13), ivc(14)],
        ivcMust: ivc(13),
      }),
    ];
    let list = applyCheck(components(), 'top', results);
    const analysis = find(list, 'top').analyses[0];
    expect(analysis.activeIvc).toBe(0);
    expect(analysis.ivcs).toHaveLength(2);
    expect(analysis.must).toHaveLength(1);

    list = selectSet(list, 'top', analysis.id, 'ivc', -1);
    list = applyCheck(list, 'top', results);
    expect(find(list, 'top').analyses[0].activeIvc).toBe(-1);
    expect(lineMarkers(list).find((marker) => marker.state === 'ivc')?.line).toBe(13);
  });
});

describe('applyRealizability', () => {
  const results: WireNodeResult[] = [
    {
      name: 'Ext',
      analyses: [
        {
          context: 'contract',
          realizabilityResult: 'unrealizable',
          conflictingSet: [
            {
              name: 'Ext',
              elements: [
                { name: 'G1', line: 8, column: 3 },
                { name: 'G2', line: 9, column: 3 },
              ],
            },
          ],
        },
        { context: 'environment', realizabilityResult: 'realizable', conflictingSet: [] },
      ],
    },
  ];

  it('reports each part that was checked, and the conflicting set of a contract', () => {
    const ext = find(applyRealizability(components(), results), 'Ext');
    expect(componentStates(ext)).toEqual(['contract unrealizable', 'inputs realizable']);
    expect(displayState(ext)).toBe('unrealizable');
    expect(ext.analyses.map(analysisLabel)).toEqual(['contract: conflicting set', 'inputs']);
    expect(ext.analyses[0].properties.map((p) => [p.name, p.state])).toEqual([
      ['G1', 'conflicting'],
      ['G2', 'conflicting'],
    ]);
    expect(ext.analyses[0].context).toBe('contract');
  });

  it('replaces the previous results instead of adding to them', () => {
    const twice = applyRealizability(applyRealizability(components(), results), results);
    expect(find(twice, 'Ext').analyses).toHaveLength(2);
  });

  it('treats a type without a refinement type as trivially realizable', () => {
    const type = (name: string): WireNodeResult[] => [
      { name, analyses: [{ context: 'type', realizabilityResult: 'realizable' }] },
    ];
    const plain = toComponents(
      [
        {
          kind: 'typeDecl',
          name: 'Color',
          containsRefinementType: 'false',
          startLine: 1,
          file: URI,
        },
      ],
      URI,
    );
    expect(componentStates(applyRealizability(plain, type('Color'))[0])).toEqual([
      'type realizable',
    ]);
    expect(componentStates(find(applyRealizability(components(), type('Nat')), 'Nat'))).toEqual([
      'type realizable',
    ]);
    const constant: WireNodeResult[] = [
      {
        name: 'M',
        analyses: [{ context: 'global constant', realizabilityResult: 'unrealizable' }],
      },
    ];
    expect(componentStates(find(applyRealizability(components(), constant), 'M'))).toEqual([
      'type unrealizable',
    ]);
  });
});

describe('applyCutSets', () => {
  const cut: WireCutSets = {
    mcsAnalysis: [
      {
        property: 'p',
        line: 14,
        col: 3,
        nodes: [{ name: 'f', elements: [{ name: 'eq', line: 10, column: 3 }] }],
      },
      { property: 'q', line: 13, col: 3, nodes: [] },
    ],
  };

  it('lists each cut set with the property it falsifies first', () => {
    const list = applyCutSets(components(), 'top', [cut]);
    const analysis = find(list, 'top').analyses[0];
    expect(analysisLabel(analysis)).toBe('Minimal cut sets');
    expect(analysis.mcss.map((mcs) => mcs.map((p) => [p.name, p.state]))).toEqual([
      [
        ['p', 'mcs property'],
        ['eq', 'mcs cut'],
      ],
      [['q', 'mcs property']],
    ]);
    expect(analysis.activeMcs).toBe(0);
    expect(componentStates(find(list, 'top'))).toEqual(['failed']);
    // Line 10 is in `f`, outside `top`: it gets the arrow of a cut element.
    expect(
      lineMarkers(list)
        .filter((m) => m.state.startsWith('mcs'))
        .map((m) => [m.line, m.state]),
    ).toEqual([
      [10, 'mcs cut'],
      [14, 'mcs property'],
    ]);
  });

  it('passes a component without cut sets', () => {
    const top = find(applyCutSets(components(), 'top', [{ mcsAnalysis: [] }]), 'top');
    expect(componentStates(top)).toEqual(['passed']);
  });
});

describe('lineMarkers', () => {
  it('marks every component as pending before any check', () => {
    expect(lineMarkers(components()).map((m) => [m.line, m.state])).toEqual([
      [2, 'pending'],
      [4, 'pending'],
      [5, 'pending'],
      [7, 'pending'],
      [9, 'pending'],
      [11, 'pending'],
    ]);
  });

  it('puts the state of a contract on the line of the contract', () => {
    const list = applyRealizability(components(), [
      {
        name: 'top',
        analyses: [
          { context: 'contract', realizabilityResult: 'realizable', conflictingSet: [] },
          { context: 'environment', realizabilityResult: 'realizable' },
        ],
      },
    ]);
    const markers = lineMarkers(list);
    expect(markers.find((m) => m.line === 12)?.state).toBe('contract realizable');
    expect(markers.find((m) => m.line === 11)?.state).toBe('inputs realizable');
  });

  it('shows the worst result of a line, and offers its trace', () => {
    const list = applyCheck(components(), 'top', [
      check('top', [
        property('ok', 14, 'valid'),
        property('bad', 14, 'falsifiable', {
          counterExample: [{ blockType: 'node', name: 'top', streams: [] }],
        }),
      ]),
    ]);
    const marker = lineMarkers(list).find((m) => m.line === 14)!;
    expect(marker.state).toBe('failed');
    expect(marker.trace).toEqual({ component: 'top', property: 'bad' });
    expect(marker.title).toContain('ok: passed');
    expect(marker.title).toContain('bad: failed');
  });
});
