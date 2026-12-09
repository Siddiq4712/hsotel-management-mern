import React from 'react';
import { beforeAll, beforeEach, afterEach, it, expect, vi } from 'vitest';
import { act, render, screen, within, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { ConfigProvider, Modal, message } from 'antd';
import { wardenAPI } from '../../services/api';
import ManageStudents from './ManageStudents';

vi.mock('../../services/api', () => ({ wardenAPI: {
  getStudents: vi.fn(), getSessions: vi.fn(), bulkEnrollStudents: vi.fn(), vacateStudents: vi.fn(),
  getStudentMonthlyAttendance: vi.fn(), getRoomOccupants: vi.fn(), getStudentProfileRecords: vi.fn(),
  getAvailableRooms: vi.fn(), getHostels: vi.fn(), transferStudentRoom: vi.fn(),
} }));
vi.mock('react-chartjs-2', () => ({ Bar: props => <div role="img" aria-label={props['aria-label']} /> }));
const mockAuthState = { user: { role: 'warden', hostel_id: 2 } };
vi.mock('../../context/AuthContext', () => ({ useAuth: () => mockAuthState }));
const local = [
  { id: 10, userName: 'Existing Student', roll_number: '24100000', erp_batch_year: 2024, session_id: 2, hostel_id: 2 },
  { id: 11, userName: 'Needs Update', roll_number: '23999000', erp_batch_year: null, hostel_id: 2, tbl_Enrollment: [{ requires_bed: true }] }
];
const ready = Array.from({ length: 7 }, (_, index) => ({
  id: index + 100,
  username: `IMS Student ${index}`,
  roll_number: `2399990${index}`,
  registerNumber: `2399990${index}`,
  session_id: 2,
  hostel_id: 2,
}));
const unchanged = { ...ready[0], id: 200, roll_number: '24100000', registerNumber: '24100000',
  username: 'Existing Student', existing: true, changes: [] };
const updated = { ...ready[0], id: 201, roll_number: '23999000', registerNumber: '23999000',
  username: 'Updated Student', oldName: 'Needs Update', existing: true, changes: ['Name'] };
beforeAll(() => {
  window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
beforeEach(() => {
  vi.clearAllMocks();
  mockAuthState.user = { role: 'warden', hostel_id: 2 };
  localStorage.setItem('token', 'test-session-token');
  wardenAPI.getStudents.mockResolvedValue({ data: { data: local } });
  wardenAPI.getSessions.mockResolvedValue({ data: { data: [
    { id: 2, name: '2024-2028', erp_batch_year: 2024, gender: 'male', hostel_id: 2, hostel_name: 'BOYS HOSTEL 2', is_active: true }
  ] } });
  wardenAPI.bulkEnrollStudents.mockResolvedValue({ data: { success: true, data: { successful: 8, skipped: 0, errors: [] } } });
  wardenAPI.vacateStudents.mockResolvedValue({ data: { success: true, message: 'Vacated 1 student(s) from hostel.' } });
});
afterEach(() => { cleanup(); Modal.destroyAll(); message.destroy(); localStorage.clear(); vi.restoreAllMocks(); });

async function openImsImport() {
  render(<ManageStudents />);
  fireEvent.click(await screen.findByRole('button', { name: 'Fetch from IMS' }));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: 'Fetch Students' }));
  return dialog;
}

it('shows separate student and staff tables and transfers a staff member to an eligible room', async () => {
  const staff = { id: 70, userId: 70, userName: 'Staff Resident', resident_type: 'staff', roll_number: 'ST70', department: 'Facilities' };
  wardenAPI.getStudents.mockResolvedValue({ data: { data: [...local, staff] } });
  wardenAPI.getAvailableRooms.mockResolvedValue({ data: { data: [
    { id: 3, room_number: 'S03', room_category: 'staff', occupancy: { openSlotsByResident: { staff: 2, student: 0 } } },
    { id: 4, room_number: 'A04', occupancy: { openSlotsByResident: { staff: 0, student: 2 } } },
  ] } });
  wardenAPI.transferStudentRoom.mockResolvedValue({ data: { success: true } });
  await act(async () => { render(<ConfigProvider theme={{ token: { motion: false } }}><ManageStudents /></ConfigProvider>); });
  expect(screen.getByRole('heading', { name: 'Manage Residents' })).toBeInTheDocument();
  const studentPanel = within(screen.getByRole('tabpanel', { name: 'Students' }));
  expect(await studentPanel.findByText('Existing Student')).toBeInTheDocument();
  expect(studentPanel.queryByText('Staff Resident')).not.toBeInTheDocument();
  expect(studentPanel.getByRole('button', { name: 'Fetch from IMS' })).toBeInTheDocument();

  fireEvent.click(screen.getByRole('tab', { name: 'Staff' }));
  const staffPanel = within(screen.getByRole('tabpanel', { name: 'Staff' }));
  const staffRow = within(await staffPanel.findByRole('row', { name: /Staff Resident/ }));
  expect(staffPanel.queryByText('Existing Student')).not.toBeInTheDocument();
  expect(staffPanel.queryByRole('columnheader', { name: 'Course / Batch' })).not.toBeInTheDocument();
  expect(staffPanel.queryByRole('button', { name: 'Fetch from IMS' })).not.toBeInTheDocument();
  fireEvent.click(staffRow.getByRole('button', { name: 'View Profile' }));
  const profile = within(await screen.findByRole('dialog', { name: 'Staff Profile' }));
  expect(profile.getByText('ST70')).toBeInTheDocument();
  expect(wardenAPI.getStudentProfileRecords).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(profile.getByRole('button', { name: 'Close Profile' })); });

  await act(async () => { fireEvent.click(staffRow.getByRole('button', { name: 'Transfer' })); });
  const confirm = await screen.findByRole('button', { name: 'Confirm Transfer' }, { timeout: 10000 });
  const transfer = within(confirm.closest('[role="dialog"]'));
  expect(transfer.getByText('Transfer Staff Member · Staff Resident')).toBeInTheDocument();
  expect(transfer.queryByRole('tab', { name: 'Transfer Hostel' })).not.toBeInTheDocument();
  fireEvent.mouseDown(transfer.getByRole('combobox', { name: 'Room selection mode' }));
  fireEvent.click(await screen.findByText('Select specific target room manually', { selector: '.ant-select-item-option-content' }));
  fireEvent.mouseDown(transfer.getByRole('combobox', { name: 'Select target room' }));
  const room = await screen.findByText(/Room S03/, { selector: '.ant-select-item-option-content' });
  expect(screen.queryByText(/Room A04/)).not.toBeInTheDocument();
  fireEvent.click(room);
  fireEvent.click(confirm);
  await waitFor(() => expect(wardenAPI.transferStudentRoom).toHaveBeenCalledWith(70, expect.objectContaining({ target_room_id: 3 })));
}, 120000);

it('imports new students and changed records across pages and excludes unchanged students', async () => {
  vi.spyOn(Modal, 'confirm').mockImplementation(options => { options.onOk(); return { destroy() {} }; });
  wardenAPI.getStudents.mockImplementation(params =>
    Promise.resolve({ data: { data: params?.source === 'ims' ? [unchanged, updated, ...ready] : local } }));
  const dialog = await openImsImport();
  expect(wardenAPI.getStudents).toHaveBeenCalledWith({ source: 'ims' });
  const unchangedRow = within(await dialog.findByRole('row', { name: /Existing Student/ }));
  expect(unchangedRow.getByRole('checkbox')).toBeDisabled();
  expect(dialog.getByText('Update available', { exact: true })).toBeInTheDocument();
  fireEvent.click(dialog.getByRole('button', { name: 'Select all matching eligible students (8)' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Import Selected Students (8)' }));
  await dialog.findByText('Imported 8 · Skipped 0 · Failed 0');
  const payload = wardenAPI.bulkEnrollStudents.mock.calls[0][0];
  expect(payload.import_source).toBe('ims');
  expect(payload.students.map(student => student.roll_number)).toEqual([updated, ...ready].map(student => student.roll_number));
  expect(dialog.getByText('All fetched students are up to date.')).toBeInTheDocument();
  expect(dialog.queryByRole('button', { name: /Import Selected/ })).not.toBeInTheDocument();
  expect(wardenAPI.getStudents).toHaveBeenCalledTimes(3);
}, 30000);

it('shows Fetch Again and hides import controls when the roster is already up to date', async () => {
  wardenAPI.getStudents.mockResolvedValueOnce({ data: { data: local } })
    .mockResolvedValueOnce({ data: { data: [unchanged] } });
  const dialog = await openImsImport();
  expect(await dialog.findByText('All fetched students are up to date.')).toBeInTheDocument();
  expect(dialog.getByRole('button', { name: 'Fetch Again' })).toBeEnabled();
  expect(dialog.queryByRole('button', { name: /Import Selected/ })).not.toBeInTheDocument();
  expect(dialog.queryByRole('checkbox')).not.toBeInTheDocument();
  expect(wardenAPI.bulkEnrollStudents).not.toHaveBeenCalled();
}, 30000);

it('lets staff import an update when all fetched students already have records', async () => {
  vi.spyOn(Modal, 'confirm').mockImplementation(options => { options.onOk(); return { destroy() {} }; });
  wardenAPI.getStudents.mockResolvedValueOnce({ data: { data: local } })
    .mockResolvedValueOnce({ data: { data: [unchanged, updated] } });
  wardenAPI.bulkEnrollStudents.mockResolvedValueOnce({ data: { success: true, data: { successful: 1, skipped: 0, errors: [] } } });
  const dialog = await openImsImport();
  const row = within(await dialog.findByRole('row', { name: /Updated Student/ }));
  fireEvent.click(row.getByRole('checkbox'));
  fireEvent.click(dialog.getByRole('button', { name: 'Import Selected Updates (1)' }));
  await dialog.findByText('Imported 1 · Skipped 0 · Failed 0');
  expect(wardenAPI.bulkEnrollStudents.mock.calls[0][0].students).toEqual([
    { roll_number: updated.roll_number, session_id: 2, hostel_id: 2, requires_bed: false },
  ]);
}, 30000);

it('reports empty fetches and timeouts without leaving old results visible', async () => {
  wardenAPI.getStudents.mockResolvedValueOnce({ data: { data: local } })
    .mockResolvedValueOnce({ data: { data: [] } })
    .mockRejectedValueOnce({ code: 'ECONNABORTED' });
  const dialog = await openImsImport();
  await dialog.findByText('No IMS students to show.');
  fireEvent.click(dialog.getByRole('button', { name: 'Fetch Again' }));
  await dialog.findByText('The IMS request timed out. Try again.');
  expect(dialog.queryByText('No IMS students to show.')).not.toBeInTheDocument();
}, 30000);

it('shows monthly attendance under the selected student’s profile', async () => {
  wardenAPI.getStudents.mockResolvedValue({ data: { data: [{ ...local[0], userMail: 'student@example.invalid',
    tbl_RoomAllotments: [{ is_active: true, HostelRoom: { id: 7, room_number: '01', floor: 0, RoomType: { name: 'Triple' } } }],
  }] } });
  wardenAPI.getRoomOccupants.mockResolvedValue({ data: { data: [
    { userId: 10, userName: 'Existing Student' }, { userId: 12, userName: 'Roommate', roll_number: '24100002' },
  ] } });
  wardenAPI.getStudentProfileRecords.mockResolvedValue({ data: { data: {
    outpasses: [{ id: 2, status: 'completed', purpose: 'Collect a certificate', destination: 'College office' }],
    roomRequests: [{ id: 1, status: 'pending', requested_at: '2026-11-18' }],
    messBills: [{ id: 3, amount: '2400.00', status: 'pending', due_date: '2026-11-30' }],
    fees: { annualHostelRate: '8000.00', hostelCharges: [{ fee_type: 'hostel', status: 'paid', amount: '7500.00' }],
      messCharges: [{ fee_type: 'bed_charge', status: 'pending', amount: '500.00' }] },
    metrics: { pendingRoomRequests: 8, lateReturnsThisMonth: 2, currentLeave: { to_date: '2026-11-24' }, approvedReductionDaysThisMonth: 3,
      currentGatePass: { purpose: 'Dental appointment', to_date: '2026-11-25T18:00:00+05:30' } },
    ims: {
      personal: {
        presentAddress: '12 College Road, Kovilpatti',
        permanentAddress: '45 Main Street, Madurai',
      },
    },
  } } });
  wardenAPI.getStudentMonthlyAttendance.mockResolvedValue({ data: { data: [
    { month: '2026-10', present: 19, absent: 2, onDuty: 1, importedMessDays: null },
    { month: '2026-11', present: null, absent: null, onDuty: null, importedMessDays: 17 },
  ] } });
  render(<ManageStudents />);
  const row = within(await screen.findByRole('row', { name: /Existing Student/ }, { timeout: 5000 }));
  fireEvent.click(row.getByRole('button', { name: 'View Profile' }));
  const profile = within(await screen.findByRole('dialog'));
  const details = within(profile.getByRole('region', { name: 'Student profile details' }));
  expect(profile.getByRole('heading', { name: 'Existing Student' })).toBeInTheDocument();
  expect(await profile.findByRole('img', { name: 'Monthly attendance by recorded days' })).toBeInTheDocument();
  expect(details.queryByRole('img', { name: 'Monthly attendance by recorded days' })).not.toBeInTheDocument();
  expect(details.getByRole('heading', { name: 'Attendance and mess summary' })).toBeInTheDocument();
  expect(profile.getByText('student@example.invalid')).toBeInTheDocument();
  expect(profile.getByText('Triple')).toBeInTheDocument();
  expect(await profile.findByText('Roommate', { exact: true })).toBeInTheDocument();
  expect(profile.getAllByText('Existing Student')).toHaveLength(1);
  expect(profile.queryByText('Phone', { exact: true })).not.toBeInTheDocument();
  expect(await profile.findByText('Recent room requests')).toBeInTheDocument();
  expect(profile.getByText('Purpose of visit · Dental appointment')).toBeInTheDocument();
  const gatePassHistory = within(profile.getByText('Recent gate passes').closest('details'));
  expect(gatePassHistory.getByText('Purpose of visit · Collect a certificate')).toBeInTheDocument();
  expect(profile.getByText('86% (19 of 22)')).toBeInTheDocument();
  expect(profile.getByText('8', { exact: true })).toBeInTheDocument();
  expect(profile.getByText('Late gate-pass returns this month')).toBeInTheDocument();
  expect(profile.getByText('On approved leave')).toBeInTheDocument();
  expect(profile.getByText('Approved reduction days')).toBeInTheDocument();
  expect(details.getByText('Personal details')).toBeInTheDocument();
  expect(details.getByText('Present address')).toBeInTheDocument();
  expect(details.getByText('12 College Road, Kovilpatti')).toBeInTheDocument();
  expect(details.getByText('Permanent address')).toBeInTheDocument();
  expect(details.getByText('45 Main Street, Madurai')).toBeInTheDocument();
  const fees = within(details.getByRole('heading', { name: 'Fees' }).closest('section'));
  expect(fees.getByText('Hostel fees · Paid')).toBeInTheDocument();
  expect(fees.getByText('₹7,500.00')).toBeInTheDocument();
  expect(fees.getByText('₹2,400.00')).toBeInTheDocument();
  fireEvent.click(fees.getByText('Recorded mess charges this month'));
  expect(fees.getByText('Bed charge · Pending')).toBeInTheDocument();
  expect(fees.queryByText('₹2,900.00')).not.toBeInTheDocument();
  expect(profile.queryByText('Recent suspensions')).not.toBeInTheDocument();
  expect(wardenAPI.getStudentMonthlyAttendance).toHaveBeenCalledWith(10, { signal: expect.any(AbortSignal) });
  fireEvent.click(profile.getByText('View attendance values'));
  expect(profile.getByText('Imported mess days', { exact: true })).toBeInTheDocument();
  expect(within(profile.getByRole('table')).getByText('17', { exact: true })).toBeInTheDocument();
}, 90000);

it('allows removing a student record from the fetch and import popup', async () => {
  wardenAPI.getStudents
    .mockResolvedValueOnce({ data: { data: local } })
    .mockResolvedValueOnce({ data: { data: [
      { id: 301, roll_number: '24104026', registerNumber: '24104026', username: 'SREE RAM R G', email: '24104026@nec.edu.in', erp_batch_year: 2024, batch: '2024-2028', assigned_hostel: 'BOYS HOSTEL 2', hostel_id: 2, session_id: 2, gender: 'Male', course: 'BE', blocked: null, tutor_approved: true },
      { id: 302, roll_number: '24104028', registerNumber: '24104028', username: 'MUTHU NAVEEN N', email: '24104028@nec.edu.in', erp_batch_year: 2024, batch: '2024-2028', assigned_hostel: 'BOYS HOSTEL 2', hostel_id: 2, session_id: 2, gender: 'Male', course: 'BE', blocked: null, tutor_approved: true }
    ] } });

  render(<ManageStudents />);
  fireEvent.click(await screen.findByRole('button', { name: 'Fetch from IMS' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Fetch Students' }));
  await within(dialog).findByText('SREE RAM R G');

  const row = within(await within(dialog).findByRole('row', { name: /SREE RAM R G/ }, { timeout: 5000 }));
  fireEvent.click(row.getByRole('button', { name: 'Remove' }));

  await waitFor(() => expect(within(dialog).queryByText('SREE RAM R G')).not.toBeInTheDocument());
  expect(within(dialog).getByText('MUTHU NAVEEN N')).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Select all matching eligible students (1)' })).toBeEnabled();
}, 90000);

it('allows admin to override teacher approval when importing IMS students', async () => {
  mockAuthState.user = { role: 'admin' };
  vi.spyOn(Modal, 'confirm').mockImplementation(options => { options.onOk(); return { destroy() {} }; });
  wardenAPI.getStudents
    .mockResolvedValueOnce({ data: { data: local } })
    .mockResolvedValueOnce({ data: { data: [
      { id: 301, roll_number: '24104026', registerNumber: '24104026', username: 'SREE RAM R G', email: '24104026@nec.edu.in', erp_batch_year: 2024, batch: '2024-2028', assigned_hostel: 'BOYS HOSTEL 2', hostel_id: 2, session_id: 2, gender: 'Male', course: 'BE', blocked: 'Waiting for tutor approval', tutor_approved: false }
    ] } })
    .mockResolvedValueOnce({ data: { data: local } });
  wardenAPI.bulkEnrollStudents.mockResolvedValueOnce({ data: { success: true, data: { successful: 1, skipped: 0, errors: [] } } });

  render(<ManageStudents />);
  fireEvent.click(await screen.findByRole('button', { name: 'Fetch from IMS' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Fetch Students' }));
  await within(dialog).findByText('Waiting for tutor approval');
  expect(within(dialog).getByRole('button', { name: 'Select all matching eligible students (0)' })).toBeDisabled();

  fireEvent.click(within(dialog).getByLabelText('Override teacher approval'));
  const selectAll = within(dialog).getByRole('button', { name: 'Select all matching eligible students (1)' });
  expect(selectAll).toBeEnabled();
  fireEvent.click(selectAll);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Import Selected Students (1)' }));

  await waitFor(() => expect(wardenAPI.bulkEnrollStudents).toHaveBeenCalledWith({
    import_source: 'ims',
    override_tutor_approval: true,
    students: [{ roll_number: '24104026', session_id: 2, hostel_id: 2, requires_bed: false }]
  }));
}, 90000);

it('applies a selected guardian override to an already imported student from the IMS review', async () => {
  vi.spyOn(Modal, 'confirm').mockImplementation(options => { options.onOk(); return { destroy() {} }; });
  const guardian = { id: 41, name: 'Example Guardian', relationship: 'Mother', phone: '9876543210', approved: false, canOverrideLogin: true };
  wardenAPI.getStudents.mockResolvedValueOnce({ data: { data: local } })
    .mockResolvedValueOnce({ data: { data: [{ ...unchanged, blocked: 'Waiting for tutor approval', relatives: [guardian] }] } });
  wardenAPI.bulkEnrollStudents.mockResolvedValueOnce({ data: { success: true, data: {
    successful: 1, errors: [], guardianOverrides: [{ roll_number: unchanged.roll_number, relation_ids: ['41'] }],
  } } });
  const dialog = await openImsImport();
  const row = within(await dialog.findByRole('row', { name: /Existing Student/ }));
  fireEvent.click(row.getByRole('button', { name: /expand row/i }));
  fireEvent.click(dialog.getByRole('checkbox', { name: 'Override for parent sign-in for Example Guardian' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Import Selected Updates (1)' }));
  await dialog.findByText('Parent sign-in override active');
  expect(wardenAPI.bulkEnrollStudents).toHaveBeenCalledWith({
    import_source: 'ims', override_tutor_approval: false,
    students: [{ roll_number: unchanged.roll_number, session_id: 2, hostel_id: 2, requires_bed: false,
      guardian_overrides_only: true, guardian_login_overrides: [{ relation_id: '41', phone: '9876543210' }] }],
  });
}, 30000);
