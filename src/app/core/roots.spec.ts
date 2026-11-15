import { toComponents } from './model';
import { mainComponent, topLevelComponents } from './roots';

const URI = 'inmemory://kind2/program.lus';

/** Components as the server reports them for `code`: each declaration is one line here. */
function parse(code: string) {
  const wire = code.split('\n').flatMap((line, index) => {
    const match = /^(node|function|const|type)\s+(imported\s+)?(\w+)/.exec(line);
    if (!match) {
      return [];
    }
    const kind = match[1] === 'const' ? 'constDecl' : match[1] === 'type' ? 'typeDecl' : match[1];
    return [
      {
        kind,
        name: match[3],
        imported: String(Boolean(match[2])),
        startLine: index + 1,
        endLine: index + 1,
        file: URI,
      },
    ];
  });
  return toComponents(wire, URI);
}

const names = (code: string) =>
  topLevelComponents(code, parse(code)).map((component) => component.name);

describe('topLevelComponents', () => {
  it('keeps the nodes that no other component calls', () => {
    const code = [
      'node Counter(r: bool) returns (c: int); let c = 0; tel',
      'function abs(x: int) returns (y: int); let y = x; tel',
      'node Top(r: bool) returns (ok: bool); let ok = abs(Counter(r)) >= 0; tel',
      'node Other(x: int) returns (y: int); let y = x; tel',
    ].join('\n');
    expect(names(code)).toEqual(['Top', 'Other']);
  });

  it('leaves out constants, types and imported nodes', () => {
    const code = [
      'const K: int = 3;',
      'type T = int;',
      'node imported Ext(x: int) returns (y: int);',
      'node A(x: int) returns (y: int); let y = x + K; tel',
    ].join('\n');
    expect(names(code)).toEqual(['A']);
  });

  it('does not count a name in a comment as a call', () => {
    const code = [
      'node A(x: int) returns (y: int); let y = x; tel',
      'node B(x: int) returns (y: int); let y = x; tel -- like A(x)',
    ].join('\n');
    expect(names(code)).toEqual(['A', 'B']);
  });
});

describe('mainComponent', () => {
  it('is the node annotated with --%MAIN', () => {
    const code = [
      'node A(x: int) returns (y: int); let y = x; --%MAIN; tel',
      'node B(x: int) returns (y: int); let y = x; tel',
    ].join('\n');
    expect(mainComponent(code, parse(code))?.name).toBe('A');
  });

  it('is the last top-level node otherwise', () => {
    const code = [
      'node A(x: int) returns (y: int); let y = x; tel',
      'node B(x: int) returns (y: int); let y = A(x); tel',
      'node C(x: int) returns (y: int); let y = x; tel -- %MAIN',
    ].join('\n');
    expect(mainComponent(code, parse(code))?.name).toBe('C');
  });

  it('is nothing when the program has no node', () => {
    expect(mainComponent('type T = int;', parse('type T = int;'))).toBeNull();
  });
});
