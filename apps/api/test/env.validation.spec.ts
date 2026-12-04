import { validateEnv } from '../src/config/env.validation';

describe('validateEnv', () => {
  it('applies defaults for valid minimal config', () => {
    const env = validateEnv({});
    expect(env.NODE_ENV).toBe('development');
    expect(env.API_PORT).toBe(4000);
    expect(env.API_PREFIX).toBe('api/v1');
  });

  it('throws on invalid API_PORT', () => {
    expect(() => validateEnv({ API_PORT: 'not-a-number' })).toThrow(
      /Invalid environment configuration/,
    );
  });
});
