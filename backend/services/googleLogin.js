import { createHash, randomBytes } from 'node:crypto';
import { Op } from 'sequelize';
import sequelize from '../config/database.js';
import { GoogleLoginGrant } from '../models/googleLoginGrant.js';
import { credentialBinding } from './sessionTokens.js';

const randomValue = () => randomBytes(32).toString('hex');
const digest = value => createHash('sha256').update(value).digest('hex');
export const isGoogleLoginValue = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function prepareGoogleLogin() {
  const verifier = randomValue();
  return { verifier, challenge: digest(verifier) };
}

export async function issueGoogleLoginCode(user, challenge) {
  const code = randomValue();
  const now = new Date();
  await GoogleLoginGrant.destroy({ where: { expires_at: { [Op.lte]: now } } });
  await GoogleLoginGrant.create({
    code_hash: digest(code),
    challenge,
    user_id: user.userId,
    credential: credentialBinding(user.userId, user.password),
    expires_at: new Date(now.getTime() + 2 * 60_000),
  });
  return code;
}

export async function consumeGoogleLoginCode(code, verifier) {
  if (!isGoogleLoginValue(code) || !isGoogleLoginValue(verifier)) return null;
  return sequelize.transaction(async transaction => {
    const grant = await GoogleLoginGrant.findOne({
      where: { code_hash: digest(code), challenge: digest(verifier), expires_at: { [Op.gt]: new Date() } },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!grant || grant.expires_at <= new Date()) return null;
    await grant.destroy({ transaction });
    return grant;
  });
}
