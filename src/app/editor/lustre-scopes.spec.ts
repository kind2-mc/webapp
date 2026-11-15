import { SCOPE_RULES, escapeMarkdown, tokenType } from './lustre-scopes';

describe('tokenType', () => {
  it('uses the innermost scope that has a color', () => {
    expect(tokenType(['source.lus', 'keyword.other.lustre'])).toBe('keyword.other.lustre');
    expect(tokenType(['source.lus', 'comment.block.lustre', 'temp'])).toBe('comment.block.lustre');
    expect(tokenType(['source.lus', 'comment.block.lustre', 'keyword.other.lustre'])).toBe(
      'keyword.other.lustre',
    );
  });

  it('leaves plain code without a type', () => {
    expect(tokenType(['source.lus'])).toBe('');
    expect(tokenType([])).toBe('');
  });

  it('has a color for every kind of scope in the grammar', () => {
    const colored = (scope: string) => SCOPE_RULES.some((rule) => scope.startsWith(rule.token));
    for (const scope of [
      'comment.line.double-dash.lustre',
      'constant.language.lustre',
      'constant.numeric.lustre',
      'entity.name.function.lustre',
      'entity.name.tag.lustre',
      'invalid.lustre',
      'keyword.control.lustre',
      'keyword.modifier.lustre',
      'keyword.operator.lustre',
      'storage.modifier.lustre',
      'string.quoted.double.lustre',
      'support.function.lustre',
      'support.type.lustre',
      'variable.parameter.lustre',
    ]) {
      expect(colored(scope), scope).toBe(true);
    }
  });
});

describe('escapeMarkdown', () => {
  it('keeps names and markup from being read as Markdown or HTML', () => {
    expect(escapeMarkdown('stopwatchSpec._one_mode_active: valid')).toBe(
      'stopwatchSpec\\.\\_one\\_mode\\_active: valid',
    );
    expect(escapeMarkdown('<img src=x onerror=alert(1)> [a](b)')).toBe(
      '\\<img src=x onerror=alert\\(1\\)\\> \\[a\\]\\(b\\)',
    );
  });

  it('keeps line breaks', () => {
    expect(escapeMarkdown('one\ntwo')).toBe('one  \ntwo');
  });
});
