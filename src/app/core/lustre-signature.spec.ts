import { mainNodeSignature, seedInput } from './lustre-signature';

describe('mainNodeSignature', () => {
  it('reads the inputs of a node', () => {
    expect(
      mainNodeSignature('node f(x, y: int; b: bool) returns (z: int); let z = x; tel'),
    ).toEqual({
      name: 'f',
      inputs: [
        { name: 'x', type: 'int' },
        { name: 'y', type: 'int' },
        { name: 'b', type: 'bool' },
      ],
    });
  });

  it('picks the last node by default', () => {
    const code = `
      node a(x: int) returns (y: int); let y = x; tel
      function b(p: real) returns (q: real); let q = p; tel`;
    expect(mainNodeSignature(code)?.name).toBe('b');
  });

  it('picks the node annotated with --%MAIN', () => {
    const code = `
      node a(x: int) returns (y: int);
      let
        --%MAIN;
        y = x;
      tel
      node b(p: real) returns (q: real); let q = p; tel`;
    expect(mainNodeSignature(code)?.name).toBe('a');
  });

  it('reads the annotation as strictly as Kind 2 does', () => {
    const code = `
      node a(x: int) returns (y: int);
      let
        -- %MAIN ;
        y = x;
      tel
      node b(p: real) returns (q: real); let q = p; tel`;
    expect(mainNodeSignature(code)?.name).toBe('b');
  });

  it('ignores comments and contracts', () => {
    const code = `
      -- node hidden(x: int) returns (y: int);
      (* node hidden2(x: int) returns (y: int); *)
      contract spec(a: bool) returns (b: bool); let guarantee b; tel
      node real(toggle, reset : bool) returns (count : int);
      (*@contract import spec(toggle) returns (count > 0); *)
      let count = 0; tel`;
    expect(mainNodeSignature(code)).toEqual({
      name: 'real',
      inputs: [
        { name: 'toggle', type: 'bool' },
        { name: 'reset', type: 'bool' },
      ],
    });
  });

  it('does not start a block comment inside a line comment', () => {
    const code = `
      node a(x: int) returns (y: int); let y = x; tel -- see (* below
      node b(p: real) returns (q: real); let q = p; tel -- done *)`;
    expect(mainNodeSignature(code)?.name).toBe('b');
  });

  it('returns nothing when there is no node', () => {
    expect(mainNodeSignature('type t = int;')).toBeNull();
  });
});

describe('seedInput', () => {
  it('gives a valid value for the first simple input', () => {
    expect(seedInput('node f(c: color; x: real) returns (y: real); let y = x; tel')).toEqual({
      name: 'x',
      value: '0.0',
    });
  });

  it('follows simple type aliases', () => {
    const code =
      'type event = bool; node f(cruise: event; const v0: real) returns (y: real); let y = v0; tel';
    expect(seedInput(code)).toEqual({ name: 'cruise', value: 'false' });
  });

  it('uses the lower bound of a subrange', () => {
    expect(seedInput('node f(r: subrange [2, 5] of int) returns (y: int); let y = r; tel')).toEqual(
      {
        name: 'r',
        value: '2',
      },
    );
  });

  it('gives up when no input has a simple type', () => {
    expect(seedInput('node f(c: color) returns (y: int); let y = 0; tel')).toBeNull();
    expect(seedInput('node f() returns (y: int); let y = 0; tel')).toBeNull();
  });
});
