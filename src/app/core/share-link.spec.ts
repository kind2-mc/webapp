import { PROGRAM_PREFIX, programFromFragment, programToFragment } from './share-link';

describe('share links', () => {
  it('give back the program', async () => {
    const code =
      'node top(x: int) returns (y: int);\nlet\n  y = x -> pre y + 1; -- «ünïcode»\ntel\n';
    const fragment = await programToFragment(code);
    expect(fragment.startsWith(PROGRAM_PREFIX)).toBe(true);
    expect(fragment).toMatch(/^program\/[A-Za-z0-9_-]+$/);
    expect(await programFromFragment(fragment)).toBe(code);
  });

  it('are shorter than the program', async () => {
    const code = 'node n(x: int) returns (y: int); let y = x; tel\n'.repeat(50);
    expect((await programToFragment(code)).length).toBeLessThan(code.length / 5);
  });

  it('fail when damaged', async () => {
    await expect(programFromFragment(PROGRAM_PREFIX + 'not-a-program')).rejects.toThrow();
  });
});
