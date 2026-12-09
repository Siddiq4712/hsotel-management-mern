import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeAll, beforeEach, afterEach, afterAll, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App, ConfigProvider } from 'antd';
import AdminDashboard from './AdminDashboard';
import WardenDashboard from '../warden/WardenDashboard';
import RoomOccupancyAnalysis from '../common/RoomOccupancyAnalysis';
import { adminAPI, wardenAPI } from '../../services/api';

vi.mock('react-chartjs-2', () => ({
  Doughnut: ({ data, 'aria-label': ariaLabel }) => (
    <div data-testid="doughnut-chart" aria-label={ariaLabel} data-labels={JSON.stringify(data.labels)} data-values={JSON.stringify(data.datasets[0].data)} />
  ),
  Bar: ({ data, 'aria-label': ariaLabel }) => (
    <div data-testid="bar-chart" aria-label={ariaLabel} data-labels={JSON.stringify(data?.labels || [])} />
  ),
  Line: ({ 'aria-label': ariaLabel }) => <div data-testid="line-chart" aria-label={ariaLabel} />,
}));

vi.mock('../../services/api', () => ({
  adminAPI: {
    getDashboardStats: vi.fn(),
    getAdminChartData: vi.fn(),
    getNotifications: vi.fn(),
    markNotificationRead: vi.fn(),
    getRoomOccupancy: vi.fn(),
  },
  wardenAPI: {
    getDashboardStats: vi.fn(),
    getErpSyncStatus: vi.fn(),
    syncErpRecords: vi.fn(),
    getRoomOccupancy: vi.fn(),
  },
}));

vi.mock('../warden/WardenWorkspace', () => ({ useWardenHostelName: () => 'Boys Hostel 1' }));
vi.mock('../../context/PermissionContext', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, usePermissions: () => ({ can: () => true }) };
});
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { role: 'warden', hostel_id: 1 } }) }));
vi.mock('../mess/DailyRateReport', () => ({ default: () => null }));

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
});

beforeEach(() => {
  vi.clearAllMocks();
  adminAPI.getNotifications.mockResolvedValue({ data: { data: [] } });
  adminAPI.getAdminChartData.mockResolvedValue({ data: { data: { userRoles: { labels: [], counts: [] }, monthlyFinancials: { labels: [], income: [], expenses: [] } } } });
  adminAPI.getRoomOccupancy.mockResolvedValue({
    data: {
      success: true,
      data: [
        {
          id: 541,
          hostel_id: 1,
          hostelName: 'Boys Hostel 1',
          room_number: '06',
          floor: 0,
          floorLabel: 'Ground Floor (0)',
          room_type_id: 6,
          roomTypeName: 'Triple Room',
          capacity: 3,
          occupied: 2,
          openSlots: 1,
          status: 'partial',
          occupants: [{ userId: 879, userName: 'S.MOHAN KUMAR', roll_number: '26205058' }],
        },
      ],
    },
  });
  wardenAPI.getErpSyncStatus.mockResolvedValue({ data: { success: true, data: { hasDifferences: false } } });
  wardenAPI.getRoomOccupancy.mockResolvedValue({
    data: {
      success: true,
      data: [
        {
          id: 541,
          hostel_id: 1,
          hostelName: 'Boys Hostel 1',
          room_number: '06',
          floor: 0,
          floorLabel: 'Ground Floor (0)',
          room_type_id: 6,
          roomTypeName: 'Triple Room',
          capacity: 3,
          occupied: 2,
          openSlots: 1,
          status: 'partial',
          occupants: [{ userId: 879, userName: 'S.MOHAN KUMAR', roll_number: '26205058' }],
        },
      ],
    },
  });
});

afterEach(cleanup);
afterAll(() => vi.unstubAllGlobals());

it('AdminDashboard shows detailed room occupancy analysis with hostel/floor breakdowns and drill-down modal', async () => {
  adminAPI.getDashboardStats.mockResolvedValue({
    data: {
      data: {
        totalHostels: 2,
        totalWardens: 2,
        totalStudents: 236,
        totalRooms: 206,
        occupiedRooms: 67,
        availableRooms: 139,
        emptyRooms: 139,
        fullRooms: 54,
        partiallyOccupiedRooms: 13,
        roomsWithVacancy: 152,
        roomOccupancyRate: 33,
        roomAnalysis: {
          summary: {
            totalRooms: 206,
            inactiveRooms: 0,
            occupiedRooms: 67,
            fullRooms: 54,
            partiallyOccupiedRooms: 13,
            emptyRooms: 139,
            roomsWithVacancy: 152,
            occupancyRate: 33,
            activeStudents: 236,
            allottedStudents: 188,
            unallottedStudents: 48,
            pendingRoomRequests: 1,
          },
          byHostel: [
            {
              hostelId: 1, hostelName: 'Boys Hostel 1', totalRooms: 206, occupiedRooms: 67,
              fullRooms: 54, partiallyOccupiedRooms: 13, emptyRooms: 139, roomsWithVacancy: 152,
              occupancyRate: 33, activeStudents: 203, allottedStudents: 188, unallottedStudents: 15,
            },
            {
              hostelId: 143, hostelName: 'Girls Hostel 1', totalRooms: 0, occupiedRooms: 0,
              fullRooms: 0, partiallyOccupiedRooms: 0, emptyRooms: 0, roomsWithVacancy: 0,
              occupancyRate: 0, activeStudents: 33, allottedStudents: 0, unallottedStudents: 33,
            },
          ],
          byRoomType: [
            { hostelId: 1, hostelName: 'Boys Hostel 1', roomTypeId: 6, roomTypeName: 'Triple Room', capacity: 3, totalRooms: 206, occupiedRooms: 67, fullRooms: 54, partiallyOccupiedRooms: 13, emptyRooms: 139, openSlots: 430, occupancyRate: 33 },
          ],
          byBatch: [
            { hostelId: 1, hostelName: 'Boys Hostel 1', sessionId: 30, batchName: '2025-2029', college: 'nec', activeStudents: 100, allottedStudents: 95, unallottedStudents: 5 },
          ],
        },
      },
    },
  });

  render(<AdminDashboard />);
  expect(await screen.findByRole('heading', { name: 'Room occupancy analysis' })).toBeInTheDocument();
  expect(screen.getByText('33% occupied')).toBeInTheDocument();
  expect(screen.getByText('Total rooms')).toBeInTheDocument();
  expect(screen.queryByText(/Room configuration & capacity notes/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/No rooms configured for/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/Unused floors:/i)).not.toBeInTheDocument();
  expect(screen.getByRole('tab', { name: 'By Floor' })).toBeInTheDocument();
  expect(screen.getByRole('tab', { name: /By Room Type/i })).toBeInTheDocument();
  expect(screen.queryByText(/Bed occupancy/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/Bed capacity/i)).not.toBeInTheDocument();

  const doughnut = screen.getByTestId('doughnut-chart');
  expect(doughnut).toHaveAttribute('data-labels', JSON.stringify(['Full rooms', 'Partially occupied', 'Empty rooms']));
  expect(doughnut).toHaveAttribute('data-values', JSON.stringify([54, 13, 139]));

  fireEvent.click(screen.getByRole('button', { name: /Inspect rooms/i }));
  const dialog = await screen.findByRole('dialog');
  await waitFor(() => expect(adminAPI.getRoomOccupancy).toHaveBeenCalled());
  const occupant = await within(dialog).findByText('S.MOHAN KUMAR');
  expect(within(occupant.closest('li')).getByText('26205058')).toBeInTheDocument();
  expect(dialog).toHaveStyle({ width: '1320px' });
}, 30000);

it('WardenDashboard shows detailed room occupancy analysis instead of bed availability', async () => {
  wardenAPI.getDashboardStats.mockResolvedValue({
    data: {
      success: true,
      data: {
        totalStudents: 200,
        totalRooms: 206,
        occupiedRooms: 67,
        availableRooms: 139,
        emptyRooms: 139,
        fullRooms: 54,
        partiallyOccupiedRooms: 13,
        roomsWithVacancy: 152,
        roomOccupancyRate: 33,
        roomAnalysis: {
          summary: {
            totalRooms: 206,
            inactiveRooms: 0,
            occupiedRooms: 67,
            fullRooms: 54,
            partiallyOccupiedRooms: 13,
            emptyRooms: 139,
            roomsWithVacancy: 152,
            occupancyRate: 33,
            activeStudents: 200,
            allottedStudents: 188,
            unallottedStudents: 12,
            pendingRoomRequests: 0,
          },
          byHostel: [],
          byRoomType: [
            { hostelId: 1, hostelName: 'Boys Hostel 1', roomTypeId: 6, roomTypeName: 'Triple Room', capacity: 3, totalRooms: 206, occupiedRooms: 67, fullRooms: 54, partiallyOccupiedRooms: 13, emptyRooms: 139, openSlots: 430, occupancyRate: 33 },
          ],
          byBatch: [
            { hostelId: 1, hostelName: 'Boys Hostel 1', sessionId: 30, batchName: '2025-2029', college: 'nec', activeStudents: 200, allottedStudents: 188, unallottedStudents: 12 },
          ],
        },
        attendanceTrend: [],
        complaintStatus: {},
        leaveStatus: {},
        attendanceStatus: {},
      },
    },
  });

  render(
    <MemoryRouter>
      <WardenDashboard />
    </MemoryRouter>
  );

  expect(await screen.findByText('Room Occupancy Analysis')).toBeInTheDocument();
  expect(screen.getByText('33% occupied')).toBeInTheDocument();
  expect(screen.getByText('Occupied rooms')).toBeInTheDocument();
  expect(screen.getByText('139 empty of 206 active rooms')).toBeInTheDocument();
  
  expect(screen.getByText('Triple Room')).toBeInTheDocument();
  expect(screen.getByRole('tab', { name: 'By Floor' })).toBeInTheDocument();
  expect(screen.queryByText(/Bed Availability/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/Occupied beds/i)).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: /Inspect rooms/i }));
  const dialog = await screen.findByRole('dialog');
  await waitFor(() => expect(wardenAPI.getRoomOccupancy).toHaveBeenCalled());
  const occupant = await within(dialog).findByText('S.MOHAN KUMAR');
  expect(within(occupant.closest('li')).getByText('26205058')).toBeInTheDocument();
}, 30000);

it('shows split tiles, filters the floor rooms, and refreshes the unavailable list after restoring a room', async () => {
  const studentRoom = {
    id: 1, hostel_id: 1, room_number: 'A01', floor: 0, floorLabel: 'Ground Floor (0)',
    capacity: 4, occupied: 1, categoryOpenSlots: 3, room_category: 'student', availability: 'available',
  };
  const staffRoom = {
    id: 2, hostel_id: 1, room_number: 'S02', floor: 2, floorLabel: 'Floor 2',
    capacity: 2, occupied: 1, categoryOpenSlots: 0, room_category: 'staff', availability: 'unavailable',
    unavailable_reason: 'Pipe repair', unavailable_since: '2026-12-08',
    unavailable_by_name: 'Room Manager', expected_available_on: '2026-12-15',
    occupants: [{ userId: 1, userName: 'Resident One', resident_type: 'staff' }],
  };
  const summary = {
    totalRooms: 2, occupiedRooms: 2, unavailableRooms: 1, staffInStudentRooms: 1,
    byCategory: { student: { availableBeds: 3, occupancyRate: 25 }, staff: { availableBeds: 0, occupancyRate: 0 } },
  };
  let rooms = [studentRoom, staffRoom];
  const fetchRoomDetails = vi.fn(async ({ category, availability }) => ({
    data: { data: rooms.filter(room => (!category || room.room_category === category) && (!availability || room.availability === availability)) },
  }));
  const setRoomAvailability = vi.fn(async () => {
    rooms = [studentRoom, { ...staffRoom, availability: 'available' }];
    return { data: { success: true } };
  });
  const onRoomsChanged = vi.fn();
  render(<ConfigProvider theme={{ token: { motion: false } }}><App><RoomOccupancyAnalysis
    stats={{ roomAnalysis: { summary } }} fetchRoomDetails={fetchRoomDetails} setRoomAvailability={setRoomAvailability}
    onRoomsChanged={onRoomsChanged} /></App></ConfigProvider>);

  const tiles = screen.getByLabelText('Bed occupancy by room category');
  for (const [name, value] of [['Student beds free', '3'], ['Staff beds free', '0'], ['Student bed occupancy', '25%'], ['Staff bed occupancy', '0%'], ['Staff in student rooms', '1']]) {
    expect(within(within(tiles).getByText(name).parentElement).getByText(value)).toBeInTheDocument();
  }
  fireEvent.click(screen.getByRole('tab', { name: 'By Floor' }));
  expect(await screen.findByText('A01')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio', { name: 'Staff' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Unavailable' }));
  await waitFor(() => expect(fetchRoomDetails).toHaveBeenLastCalledWith({ category: 'staff', availability: 'unavailable' }));
  expect(await screen.findByText('S02')).toBeInTheDocument();
  expect(screen.getByText(/Unavailable · Pipe repair · since 8 Dec 2026/)).toBeInTheDocument();
  expect(screen.queryByText('Ground Floor (0)')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'View unavailable rooms' }));
  const unavailablePanel = within(screen.getByRole('tabpanel', { name: 'Unavailable rooms' }));
  expect(await unavailablePanel.findByText('Room Manager')).toBeInTheDocument();
  expect(unavailablePanel.getByText('15 Dec 2026')).toBeInTheDocument();
  expect(unavailablePanel.getByText('Resident One · Staff')).toBeInTheDocument();
  fireEvent.click(unavailablePanel.getByRole('button', { name: 'Mark available: room S02' }));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: 'Mark available' }));
  await waitFor(() => expect(setRoomAvailability).toHaveBeenCalledExactlyOnceWith(2, { availability: 'available' }));
  expect(await screen.findByText('No unavailable rooms.')).toBeInTheDocument();
  expect(onRoomsChanged).toHaveBeenCalledOnce();
}, 60000);

it.each([['Rooms with vacancy', 'available'], ['Partially occupied', 'partial']])(
  'assigns a waiting resident in the %s pop-up and refreshes the vacancy',
  async (label, status) => {
    const room = {
      id: 18, hostel_id: 2, hostelName: 'Maple Hall', room_number: 'A-18',
      roomTypeName: 'Double', capacity: 2, occupied: 1, openSlots: 1, status: 'partial',
      openSlotsByResident: { student: 0, staff: 1 },
    };
    let allotted = false;
    const fetchRoomDetails = vi.fn(async () => ({ data: { data: allotted ? [] : [room] } }));
    const assignment = {
      loadResidents: vi.fn(async () => [
        { userId: 30, hostel_id: 2, userName: 'Waiting Staff', roll_number: '300001', resident_type: 'staff' },
        { userId: 31, hostel_id: 3, userName: 'Wrong Hostel', resident_type: 'staff' },
        { userId: 32, hostel_id: 2, userName: 'Staff With Room', resident_type: 'staff', tbl_RoomAllotments: [{ is_active: true }] },
        { userId: 33, hostel_id: 2, userName: 'Waiting Student', resident_type: 'student' },
      ]),
      assign: vi.fn(async () => { allotted = true; }),
    };
    render(<ConfigProvider theme={{ token: { motion: false } }}><RoomOccupancyAnalysis
      stats={{ partiallyOccupiedRooms: 1, roomsWithVacancy: 1 }} fetchRoomDetails={fetchRoomDetails} assignment={assignment}
    /></ConfigProvider>);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: new RegExp(label) })); });
    expect(fetchRoomDetails).toHaveBeenLastCalledWith({ status });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Assign a resident to room A-18' })); });
    const picker = screen.getByRole('textbox', { name: 'Resident without a room' });
    const assignButton = screen.getByRole('button', { name: 'Assign resident', exact: true });
    expect(assignButton).toBeDisabled();
    for (const name of ['Wrong Hostel', 'Staff With Room', 'Waiting Student']) {
      expect(screen.queryByText(new RegExp(name))).not.toBeInTheDocument();
    }
    fireEvent.change(picker, { target: { value: 'unknown' } });
    expect(screen.getByText('No residents match your search.')).toBeInTheDocument();
    fireEvent.change(picker, { target: { value: '300001' } });
    const option = screen.getByRole('radio', { name: /Waiting Staff/ });
    fireEvent.click(option);
    await act(async () => { fireEvent.click(assignButton); });
    expect(assignment.assign).toHaveBeenCalledExactlyOnceWith(room, 30);
    expect(fetchRoomDetails).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Assign a resident to room A-18' })).not.toBeInTheDocument();
  },
  120000,
);
