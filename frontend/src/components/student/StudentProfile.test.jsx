import React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { studentAPI } from '../../services/api';
import StudentProfile from './StudentProfile';

vi.mock('../../services/api', () => ({
  authAPI: {},
  studentAPI: { getProfile: vi.fn(), getRoommates: vi.fn() },
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shows saved account, hostel and room fields, including a zero floor', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: true, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  const resident = { userId: 3, userName: 'Sample Resident', roll_number: 'NEC003' };
  studentAPI.getProfile.mockResolvedValue({ data: { data: {
    ...resident,
    userMail: 'resident@example.test',
    resident_type: 'staff',
    status: true,
    Hostel: { name: 'North Hostel', contact_number: '555-0100' },
    tbl_RoomAllotments: [{
      allotment_date: '2026-12-01',
      HostelRoom: { room_number: 'B-01', floor: 0, occupancy_count: 2, RoomType: { name: 'Twin room', capacity: 2 } },
    }],
  } } });
  studentAPI.getRoommates.mockResolvedValue({ data: { data: [
    resident, { userId: 4, userName: 'Sample Roommate', roll_number: 'NEC004' },
  ] } });

  render(<StudentProfile />);
  expect(await screen.findByText('resident@example.test')).toBeInTheDocument();
  expect(screen.getByText('Staff resident')).toBeInTheDocument();
  expect(screen.getByText('555-0100')).toBeInTheDocument();
  expect(screen.getByText('Twin room')).toBeInTheDocument();
  expect(within(screen.getByText('Floor').parentElement).getByText('0')).toBeInTheDocument();
  expect(screen.getByText('01 Dec 2026')).toBeInTheDocument();
  expect(screen.queryByText('Address')).toBeNull();
  expect(screen.getAllByText('Sample Resident')).toHaveLength(1);
  expect(screen.getByText('Sample Roommate')).toBeInTheDocument();
});

it('shows IMS academics, family verification and campus attendance without requiring an account email', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: true, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  studentAPI.getProfile.mockResolvedValue({ data: { data: {
    userId: 4, userName: 'Example Student', roll_number: '240001', userMail: null, resident_type: 'student',
    ims: {
      academic: { course: 'Computer Science', department: 'Engineering', admissionYear: 2024 },
      tutor: { name: 'Example Tutor' },
      attendance: { present: 0, absent: 2, lastAvailableDate: '2026-12-05' },
      relatives: [{ id: 4, name: 'Example Parent', relationship: 'Father', approved: false }]
    }
  } } });
  render(<StudentProfile />);
  expect(await screen.findByText('Computer Science')).toBeInTheDocument();
  expect(studentAPI.getProfile).toHaveBeenCalledWith({ include: 'ims' });
  expect(screen.getByText('Example Tutor')).toBeInTheDocument();
  expect(screen.getByText('Unverified')).toBeInTheDocument();
  expect(within(screen.getByText('Present this month').parentElement).getByText('0')).toBeInTheDocument();
});
