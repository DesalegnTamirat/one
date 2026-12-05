import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
    API_PORT: z.coerce.number().int().positive().default(4000),
    API_PREFIX: z.string().min(1).default('api/v1'),
    CORS_ORIGIN: z.string().min(1).default('http://localhost:3000'),
    DATABASE_URL: z.string().min(1).optional(),
    REDIS_HOST: z.string().min(1).default('localhost'),
    REDIS_PORT: z.coerce.number().int().positive().default(6381),
    REDIS_URL: z.string().min(1).optional(),
    S3_ENDPOINT: z.string().min(1).default('http://localhost:9000'),
    S3_REGION: z.string().min(1).default('us-east-1'),
    S3_BUCKET: z.string().min(1).default('flowdesk-files'),
    S3_ACCESS_KEY: z.string().min(1).default('flowdesk_minio'),
    S3_SECRET_KEY: z.string().min(1).default('flowdesk_minio_secret'),
    JWT_ACCESS_SECRET: z
      .string()
      .min(32)
      .default('dev_only_jwt_access_secret_replace_in_production_32ch'),
    JWT_ACCESS_TTL: z.string().min(2).default('15m'),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().max(90).default(30),
    CSRF_SECRET: z
      .string()
      .min(32)
      .default('dev_only_csrf_secret_replace_in_production_32chars'),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' || env.NODE_ENV === 'staging') {
      if (env.JWT_ACCESS_SECRET.startsWith('dev_only_')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_ACCESS_SECRET'],
          message: 'Must be overridden with a real secret in staging/production',
        });
      }
      if (env.CSRF_SECRET.startsWith('dev_only_')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CSRF_SECRET'],
          message: 'Must be overridden with a real secret in staging/production',
        });
      }
    }
  });

export type AppEnv = z.infer<typeof envSchema>;

/**
 * Validates environment variables at application boot so misconfigured deployments fail fast.
 */
export function validateEnv(config: Record<string, unknown>): AppEnv {
  const parsed = envSchema.safeParse(config);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  return parsed.data;
}
