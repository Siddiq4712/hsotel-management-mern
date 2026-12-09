import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { outpassAPI, studentAPI } from '../../services/api';
import StudentDashboard from './StudentDashboard';

vi.mock('react-chartjs-2', () => ({
  Bar: ({ 'aria-label': label }) => <div role="img" aria-label={label} />,
}));

vi.mock('../../services/api', () => ({
  default: {},
  outpassAPI: { getCurrentOutpass: vi.fn() },
  studentAPI: {
    getProfile: vi.fn(),
    getMonthlyMessExpensesChart: vi.fn(),
    getMonthlyAttendanceChart: vi.fn(),
    getMyAttendance: vi.fn(),
  },
}));

vi.mock('../../context/PermissionContext', () => ({
  usePermissions: () => ({ can: screenId => screenId !== 'my-food' }),
}));

it('shows permitted services with direct routes and keeps attendance visible when chart requests fail', async () => {
  studentAPI.getProfile.mockResolvedValue({ data: { data: {
    userName: 'Sample Resident',
    Hostel: { name: 'North Hostel' },
    tbl_RoomAllotments: [{ HostelRoom: { room_number: 'B-204' } }],
  } } });
  studentAPI.getMonthlyMessExpensesChart.mockRejectedValue(new Error('Chart unavailable'));
  studentAPI.getMonthlyAttendanceChart.mockResolvedValue({ data: { data: [] } });
  studentAPI.getMyAttendance.mockImplementation(({ from_date }) =>
    Promise.resolve({ data: { data: [{ date: from_date, status: 'P' }] } }));
  outpassAPI.getCurrentOutpass.mockResolvedValue({ data: { data: { status: 'approved' } } });

  render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <Routes>
        <Route path="/dashboard" element={<StudentDashboard />} />
        <Route path="/apply-leave" element={<h1>Leave Application</h1>} />
      </Routes>
    </MemoryRouter>
  );

  expect(await screen.findByText('B-204')).toBeInTheDocument();
  expect(await screen.findByRole('link', { name: 'Gate pass Approved' })).toHaveAttribute('href', '/outpass');
  expect(screen.queryByRole('link', { name: 'Additional food' })).toBeNull();
  expect(await screen.findByText('Mess expenses are unavailable.')).toBeInTheDocument();
  expect(await screen.findByRole('img', { name: /, Present$/ })).toBeInTheDocument();

  fireEvent.click(screen.getByRole('link', { name: 'Apply for leave' }));
  expect(screen.getByRole('heading', { name: 'Leave Application' })).toBeInTheDocument();
});
