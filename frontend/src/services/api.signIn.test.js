import { expect, it, vi } from 'vitest';
import api, { authAPI } from './api';
import { signInRequestMessage } from '../../../shared/signInMessages.js';

it.each([
  [403, 'This account is inactive. Contact your administrator.'],
  [429, 'Too many sign-in attempts. Try again in 15 minutes.'],
  [500, 'Sign-in is temporarily unavailable. Try again later.'],
])('keeps the sign-in response message for HTTP %i', async (status, message) => {
  const adapter = api.defaults.adapter;
  api.defaults.adapter = vi.fn(async config => {
    throw Object.assign(new Error('Request failed'), { config, response: { status, data: { message } } });
  });
  try {
    await expect(authAPI.login({ userName: 'test', password: 'test' }).catch(signInRequestMessage)).resolves.toBe(message);
  } finally {
    api.defaults.adapter = adapter;
  }
});
