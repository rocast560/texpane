import { describe, expect, it } from 'vitest';
import { folderHash, resolveInside, toRel } from '../../src/main/paths';

describe('resolveInside', () => {
  it('resolves a relative path inside the root', () => {
    expect(resolveInside('C:\\r', 'a/b.tex').toLowerCase()).toBe('c:\\r\\a\\b.tex');
  });

  it('accepts the root itself', () => {
    expect(resolveInside('C:\\r', '').toLowerCase()).toBe('c:\\r');
  });

  it.each(['../x', 'C:\\other\\x', 'a/../../x', '..\\r2\\x'])('refuses %s', (rel) => {
    expect(() => resolveInside('C:\\r', rel)).toThrow('Path outside folder');
  });

  it('refuses a sibling folder that shares the prefix', () => {
    expect(() => resolveInside('C:\\r', 'C:\\r2\\x')).toThrow();
  });

  it('is case-insensitive on Windows', () => {
    expect(() => resolveInside('c:\\r', 'A/B.TEX')).not.toThrow();
    expect(() => resolveInside('c:\\r', 'C:\\R\\A.tex')).not.toThrow();
  });
});

describe('toRel', () => {
  it('uses forward slashes', () => {
    expect(toRel('C:\\r', 'C:\\r\\sub\\a.tex')).toBe('sub/a.tex');
  });
});

describe('folderHash', () => {
  it('ignores case and trailing separators', () => {
    expect(folderHash('C:\\R\\')).toBe(folderHash('c:\\r'));
    expect(folderHash('c:\\r')).toHaveLength(16);
  });
});
