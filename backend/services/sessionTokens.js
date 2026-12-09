import { timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { secretHash } from './passwordSecurity.js';

export function credentialBinding(userId, passwordHash) {
  if (typeof passwordHash !== 'string' || !passwordHash) return null;
  return secretHash(`hostel-session:v1:${userId}:${passwordHash}`);
}

export function matchesCredentialBinding(user, binding) {
  if (typeof binding !== 'string' || !/^[a-f0-9]{64}$/.test(binding)) return false;
  const current = credentialBinding(user.userId, user.password);
  return current !== null && timingSafeEqual(Buffer.from(binding, 'hex'), Buffer.from(current, 'hex'));
}

export function issueSessionToken(user, role, expiresIn = '24h', mobile = false) {
  const binding = credentialBinding(user.userId, user.password);
  if (!binding) throw new Error('Session requires an account credential.');
  return jwt.sign({ userId: user.userId, role, hostelId: user.hostel_id, credential: binding, ...(mobile ? { mobile: true } : {}) },
    process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn });
}
