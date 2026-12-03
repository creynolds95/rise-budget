import { describe, expect, it } from 'vitest';
import { readBrand } from '../../scripts/brand.mjs';

describe('readBrand', () => {
  it('is inactive with nothing set, so the neutral build is untouched', () => {
    expect(readBrand({})).toEqual({ active: false, name: 'Reserve', initial: '', est: '' });
  });
  it('takes the initial from the name when only the name is set', () => {
    expect(readBrand({ APP_NAME: ' Acme Reserve ' })).toEqual({
      active: true,
      name: 'Acme Reserve',
      initial: 'A',
      est: '',
    });
  });
  it('lets an explicit initial win and upper-cases it', () => {
    expect(readBrand({ APP_NAME: 'Acme Reserve', APP_INITIAL: 'q' }).initial).toBe('Q');
  });
  it('builds an icon set with only an initial', () => {
    expect(readBrand({ APP_INITIAL: 'z' })).toEqual({
      active: true,
      name: 'Reserve',
      initial: 'Z',
      est: '',
    });
  });
});

describe('readBrand est', () => {
  it('reads the optional Est. year and trims it', () => {
    expect(readBrand({ APP_NAME: 'Acme', APP_EST: ' 2022 ' }).est).toBe('2022');
    expect(readBrand({ APP_NAME: 'Acme' }).est).toBe('');
  });
});
