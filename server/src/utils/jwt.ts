import jwt, { type SignOptions } from 'jsonwebtoken';
import { getJwtConfig } from '../config/env';
import type { JwtTokenPayload } from '../types/auth';

const JWT_ALGORITHM = 'HS256' as const;

/**
 * Signs an HS256 JWT containing only standard non-sensitive claims:
 * sub (user ID), iat, exp, iss, and aud. Never includes password hashes or PII.
 */
export function signAuthToken(userId: string): string {
  const jwtConfig = getJwtConfig();

  const options: SignOptions = {
    algorithm: JWT_ALGORITHM,
    subject: userId,
    issuer: jwtConfig.issuer,
    audience: jwtConfig.audience,
    expiresIn: jwtConfig.expiresIn as SignOptions['expiresIn'],
  };

  return jwt.sign({}, jwtConfig.secret, options);
}

/**
 * Strictly verifies an HS256 JWT: signature, algorithm, expiration, issuer, audience, and subject.
 * Throws if any check fails.
 */
export function verifyAuthToken(token: string): JwtTokenPayload {
  const jwtConfig = getJwtConfig();

  const decoded = jwt.verify(token, jwtConfig.secret, {
    algorithms: [JWT_ALGORITHM],
    issuer: jwtConfig.issuer,
    audience: jwtConfig.audience,
  });

  if (typeof decoded !== 'object' || decoded === null) {
    throw new Error('Invalid token payload');
  }

  const { sub, iat, exp, iss, aud } = decoded as Record<string, unknown>;

  if (
    typeof sub !== 'string' ||
    sub.trim().length === 0 ||
    typeof iat !== 'number' ||
    typeof exp !== 'number' ||
    typeof iss !== 'string' ||
    typeof aud !== 'string'
  ) {
    throw new Error('Invalid token claims');
  }

  return { sub, iat, exp, iss, aud };
}
