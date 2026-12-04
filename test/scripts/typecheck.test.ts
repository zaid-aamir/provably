import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PROJECTS } from '../../scripts/typecheck';

describe('typecheck script', () => {
  it('lists only tsconfig files that exist', () => {
    for (const p of PROJECTS) expect(existsSync(p), p).toBe(true);
  });
});
