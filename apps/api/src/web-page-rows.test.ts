import { APP_TYPES } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { IS_BUILT_IN_APP } from './web-page-rows.ts';

describe('the rows of app that are built-in apps', () => {
  it('are named by a positive test over exactly the contract’s built-in types', () => {
    expect(IS_BUILT_IN_APP).toBe(`a.type IN (${APP_TYPES.map((type) => `'${type}'`).join(', ')})`);
  });
});
