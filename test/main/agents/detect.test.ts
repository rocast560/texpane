import { describe, expect, it } from 'vitest';
import { INSTALL_URLS, detectClis, refreshedPath } from '../../../src/main/agents/detect';

describe('detectClis', () => {
  it('returns claude then codex with a consistent shape', async () => {
    const r = await detectClis();
    expect(r.map((s) => s.id)).toEqual(['claude', 'codex']);
    for (const s of r) {
      if (s.installed) {
        expect(s.path).toBeTruthy();
        expect(typeof s.version).toBe('string');
      } else {
        expect(s.path).toBeNull();
        expect(s.version).toBeNull();
      }
    }
  });

  it('refreshedPath has no duplicates and exposes install urls', async () => {
    const parts = (await refreshedPath()).split(';').map((p) => p.toLowerCase().replace(/[\\/]+$/, ''));
    expect(new Set(parts).size).toBe(parts.length);
    expect(INSTALL_URLS.claude).toMatch(/^https:/);
    expect(INSTALL_URLS.codex).toMatch(/^https:/);
  });
});
