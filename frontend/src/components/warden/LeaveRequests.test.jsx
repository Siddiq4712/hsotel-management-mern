import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, test } from 'vitest';
import Redirect from './LeaveRequests';

test('old bookmarks open the unified exit workflow', async () => {
  render(<MemoryRouter initialEntries={['/old']}>
    <Routes>
      <Route path="/old" element={<Redirect />} />
      <Route path='/exit-approvals' element={<h1>Hostel exits</h1>} />
    </Routes>
  </MemoryRouter>);
  expect(await screen.findByRole('heading', { name: 'Hostel exits' })).toBeVisible();
});
