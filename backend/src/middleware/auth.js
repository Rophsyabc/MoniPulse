import { jwtVerify } from 'jose';

export const JWT_ISSUER = 'naira-expense-api';
export const JWT_AUDIENCE = 'naira-expense-client';

/**
 * Encodes a required JWT secret env var into a Uint8Array for jose.
 * @param {'JWT_ACCESS_SECRET' | 'JWT_REFRESH_SECRET'} envName
 * @returns {Uint8Array}
 */
export function getJwtSecretBytes(envName) {
  const secret = process.env[envName];
  if (!secret || secret.length < 16) {
    throw new Error(`${envName} must be configured (at least 16 characters)`);
  }
  return new TextEncoder().encode(secret);
}

/**
 * Express middleware authenticating requests via Bearer JWT access tokens.
 */
export async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing or invalid authorization token' });
  }

  const token = authHeader.slice(7);
  try {
    const { payload } = await jwtVerify(token, getJwtSecretBytes('JWT_ACCESS_SECRET'), {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });

    req.user = { id: payload.sub, email: payload.email };
    return next();
  } catch {
    return res.status(401).json({ error: 'Token expired or invalid' });
  }
}
