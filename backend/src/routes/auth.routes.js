import express from 'express';
import * as argon2 from 'argon2';
import { SignJWT, jwtVerify } from 'jose';
import { pool } from '../config/db.js';
import { getJwtSecretBytes, JWT_AUDIENCE, JWT_ISSUER } from '../middleware/auth.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function issueTokens(user) {
  const accessSecret = getJwtSecretBytes('JWT_ACCESS_SECRET');
  const refreshSecret = getJwtSecretBytes('JWT_REFRESH_SECRET');

  const accessToken = await new SignJWT({ email: user.email })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(accessSecret);

  const refreshToken = await new SignJWT({ type: 'refresh' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('30d')
    .sign(refreshSecret);

  return { accessToken, refreshToken };
}

/**
 * Creates the authentication router (register, login, token refresh).
 * @param {{ dbPool?: import('pg').Pool }} [deps]
 */
export function createAuthRouter({ dbPool = pool } = {}) {
  const router = express.Router();

  router.post('/register', async (req, res) => {
    const { email, password } = req.body ?? {};
    if (
      typeof email !== 'string' ||
      !EMAIL_REGEX.test(email.trim()) ||
      typeof password !== 'string' ||
      password.length < 8
    ) {
      return res.status(400).json({ error: 'Valid email and 8+ char password required' });
    }

    try {
      const normalizedEmail = email.trim().toLowerCase();
      const existing = await dbPool.query('SELECT id FROM users WHERE email = $1', [
        normalizedEmail,
      ]);
      if (existing.rows.length > 0) {
        return res.status(409).json({ error: 'Email already registered' });
      }

      const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
      const result = await dbPool.query(
        'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email',
        [normalizedEmail, passwordHash]
      );

      const user = result.rows[0];
      const tokens = await issueTokens(user);
      return res.status(201).json({ user, ...tokens });
    } catch (err) {
      if (err?.code === '23505') {
        return res.status(409).json({ error: 'Email already registered' });
      }
      console.error('Register error:', err);
      return res.status(500).json({ error: 'Registration failed' });
    }
  });

  router.post('/login', async (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
      return res.status(400).json({ error: 'Email and password required' });
    }

    try {
      const normalizedEmail = email.trim().toLowerCase();
      const result = await dbPool.query(
        'SELECT id, email, password_hash FROM users WHERE email = $1',
        [normalizedEmail]
      );
      if (result.rows.length === 0) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      const user = result.rows[0];
      const valid = await argon2.verify(user.password_hash, password);
      if (!valid) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      const tokens = await issueTokens(user);
      return res.json({
        user: { id: user.id, email: user.email },
        ...tokens,
      });
    } catch (err) {
      console.error('Login error:', err);
      return res.status(500).json({ error: 'Login failed' });
    }
  });

  router.post('/refresh', async (req, res) => {
    const { refreshToken } = req.body ?? {};
    if (typeof refreshToken !== 'string' || !refreshToken) {
      return res.status(400).json({ error: 'Refresh token required' });
    }

    try {
      const { payload } = await jwtVerify(
        refreshToken,
        getJwtSecretBytes('JWT_REFRESH_SECRET'),
        {
          algorithms: ['HS256'],
          issuer: JWT_ISSUER,
          audience: JWT_AUDIENCE,
        }
      );

      if (payload.type !== 'refresh' || !payload.sub) {
        return res.status(401).json({ error: 'Invalid refresh token' });
      }

      const result = await dbPool.query('SELECT id, email FROM users WHERE id = $1', [
        payload.sub,
      ]);
      if (result.rows.length === 0) {
        return res.status(401).json({ error: 'User not found' });
      }

      const tokens = await issueTokens(result.rows[0]);
      return res.json(tokens);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired refresh token' });
    }
  });

  return router;
}

export default createAuthRouter();
