import { randomBytes } from 'crypto';
import crypto from 'crypto';
import { z } from 'zod';
import { INITIAL_ADMIN } from './initialAdmin';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(10000),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters').optional(),
  MASTER_DATABASE_URL: z.string().url().optional(),
  TENANT_SECRET_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'TENANT_SECRET_KEY must be 64 hex characters').optional(),
  TENANT_CACHE_MAX: z.coerce.number().min(1).max(50).default(10),
  REQUIRE_MFA_FOR_PRIVILEGED: z.enum(['true','false']).default('false'),
  BCRYPT_COST: z.coerce.number().min(4).max(14).default(12),
  SESSION_HOURS: z.coerce.number().min(1).max(72).default(8),
  FRONTEND_ORIGINS: z.string().optional(),
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('none'),
  COOKIE_DOMAIN: z.string().optional().transform((v) => (v ? v : undefined)),
  BOOTSTRAP_ADMIN_EMAIL: z.string().email().default(INITIAL_ADMIN.email),
  BOOTSTRAP_ADMIN_NAME: z.string().default(INITIAL_ADMIN.fullName),
  BOOTSTRAP_ADMIN_PASSWORD_HASH: z.string().startsWith('$2').default('$2a$12$tAndz09IcVNfoMA2tQG2PuXdR9KVwNaw/X2KfE0xDv7DqGMfmyHJG'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

// Empty FRONTEND_ORIGINS = allow any origin (prototype convenience). Set it to lock CORS to your frontend.

if (!parsed.data.JWT_SECRET) {
  console.warn('JWT_SECRET not set: using a random per-start secret. Everyone is signed out whenever the server restarts.');
}
if (!parsed.data.FRONTEND_ORIGINS) {
  console.warn('FRONTEND_ORIGINS not set: accepting requests from any origin. Set it once your frontend domain is final.');
}

export const env = {
  ...parsed.data,
  JWT_SECRET: parsed.data.JWT_SECRET ?? crypto.randomBytes(48).toString('hex'),
  anyOrigin: !parsed.data.FRONTEND_ORIGINS,
  requireMfa: parsed.data.REQUIRE_MFA_FOR_PRIVILEGED === 'true',
  isProd: parsed.data.NODE_ENV === 'production',
  origins: (parsed.data.FRONTEND_ORIGINS ?? '').split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean),
};
