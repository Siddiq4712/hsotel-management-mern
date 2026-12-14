import React, { StrictMode } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { message } from 'antd';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import OAuthCallback from './OAuthCallback';
import { AuthProvider } from '../../context/AuthContext';
import { authAPI } from '../../services/api';

vi.mock('../../services/api', () => ({ authAPI: { googleExchange: vi.fn() } }));

afterEach(async () => {
  cleanup();
  await act(async () => message.destroy());
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('shows one welcome toast and redirects after a Google sign-in under Strict Mode', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const user = { first_name: 'Sam', role: 'warden' };
  sessionStorage.setItem('googleLoginVerifier', 'test-verifier');
  authAPI.googleExchange.mockResolvedValue({ data: { token: 'test-token', user } });

  render(
    <StrictMode>
      <AuthProvider>
        <MemoryRouter initialEntries={['/auth/callback#code=test-code']}>
          <Routes>
            <Route path="/auth/callback" element={<OAuthCallback />} />
            <Route path="/dashboard" element={<h1>Warden dashboard</h1>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </StrictMode>
  );

  await screen.findAllByText('Welcome back, Sam!');
  expect(await screen.findByRole('heading', { name: 'Warden dashboard' }, { timeout: 3000 })).toBeInTheDocument();
  expect(screen.getAllByText('Welcome back, Sam!')).toHaveLength(1);
  expect(localStorage.getItem('token')).toBe('test-token');
  expect(authAPI.googleExchange).toHaveBeenCalledExactlyOnceWith({ code: 'test-code', verifier: 'test-verifier' });
});

it('does not accept a login token or user record from the callback URL', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const query = new URLSearchParams({ token: 'old-url-token', user: JSON.stringify({ role: 'warden' }) });
  render(<AuthProvider>
    <MemoryRouter initialEntries={[`/auth/callback?${query}`]}>
      <Routes><Route path="/auth/callback" element={<OAuthCallback />} /></Routes>
    </MemoryRouter>
  </AuthProvider>);
  expect(await screen.findAllByText('Google sign-in could not be completed. Please try again.')).not.toHaveLength(0);
  expect(localStorage.getItem('token')).toBeNull();
  expect(authAPI.googleExchange).not.toHaveBeenCalled();
});

it('shows the reason Google sign-in was refused by the server', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  sessionStorage.setItem('googleLoginVerifier', 'test-verifier');
  const reason = 'Sign in with your password in the NEC Hostel mobile app.';
  authAPI.googleExchange.mockRejectedValue({ response: { status: 403, data: { message: reason } } });

  render(<AuthProvider>
    <MemoryRouter initialEntries={['/auth/callback#code=test-code']}>
      <Routes><Route path="/auth/callback" element={<OAuthCallback />} /></Routes>
    </MemoryRouter>
  </AuthProvider>);

  expect(await screen.findAllByText(reason)).not.toHaveLength(0);
  expect(localStorage.getItem('token')).toBeNull();
});
