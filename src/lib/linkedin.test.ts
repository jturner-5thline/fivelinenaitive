import { describe, expect, it } from 'vitest';
import { linkedInOpenUrl } from './linkedin';

describe('linkedInOpenUrl', () => {
  it('opens values that already start with http(s):// exactly as stored', () => {
    expect(linkedInOpenUrl('https://www.linkedin.com/in/jane-doe/?utm=1')).toBe('https://www.linkedin.com/in/jane-doe/?utm=1');
    expect(linkedInOpenUrl('HTTP://linkedin.com/in/jane')).toBe('HTTP://linkedin.com/in/jane');
  });
  it('normalizes values without a protocol before opening', () => {
    expect(linkedInOpenUrl('linkedin.com/in/jane-doe')).toBe('https://www.linkedin.com/in/jane-doe');
    expect(linkedInOpenUrl('www.linkedin.com/in/jane-doe/')).toBe('https://www.linkedin.com/in/jane-doe');
    expect(linkedInOpenUrl('in/jane-doe')).toBe('https://www.linkedin.com/in/jane-doe');
    expect(linkedInOpenUrl('@jane-doe')).toBe('https://www.linkedin.com/in/jane-doe');
  });
  it('returns nothing to open for an empty value', () => {
    expect(linkedInOpenUrl('')).toBeNull();
    expect(linkedInOpenUrl('   ')).toBeNull();
    expect(linkedInOpenUrl(null)).toBeNull();
  });
});
