import { describe, expect, it } from 'vitest';
import { getRequiredEnv } from '../src/config/database';

describe('Database Configuration Safety', () => {
  it('throws a safe error containing only the missing variable name', () => {
    const missingName = 'KRIKBUZZ_TEST_MISSING_DB_VAR';
    delete process.env[missingName];

    expect(() => getRequiredEnv(missingName)).toThrowError(
      `Missing required environment variable: ${missingName}`,
    );
  });
});
