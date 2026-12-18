import { expect, it } from 'vitest';
import api from './api';

it('keeps the selected hostel on approval reads and decisions in the Admin Warden workspace', async () => {
  const original = api.defaults.adapter;
  const saved = Object.entries(sessionStorage);
  const originalConfirm = window.confirm;
  const seen = [];
  api.defaults.adapter = async config => {
    seen.push(config.headers);
    return { config, status: 200, statusText: 'OK', headers: {}, data: {} };
  };
  window.confirm = () => true;
  sessionStorage.clear();
  try {
    sessionStorage.setItem('adminWorkspace', 'warden');
    sessionStorage.setItem('adminWorkspaceScope', JSON.stringify({ hostel: { id: 7, name: 'Test Hostel' } }));
    await api.get('/exit-approvals');
    await api.post('/exit-approvals/14/decision', { selected: ['Checkout'] });
    expect(seen.map(headers => headers.get('X-Admin-Workspace-Hostel'))).toEqual(['7', '7']);
    sessionStorage.setItem('adminWorkspace', 'admin');
    await api.get('/exit-approvals');
    expect(seen[2].has('X-Admin-Workspace-Hostel')).toBe(false);
  } finally {
    api.defaults.adapter = original;
    window.confirm = originalConfirm;
    sessionStorage.clear();
    for (const [key, value] of saved) sessionStorage.setItem(key, value);
  }
});
