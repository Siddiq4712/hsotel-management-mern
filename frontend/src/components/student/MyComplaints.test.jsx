import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import MyComplaints from './MyComplaints';

const mocks = vi.hoisted(() => ({
  getMyComplaints: vi.fn(),
  createComplaint: vi.fn(),
  message: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { role: 'student' } }) }));
vi.mock('../../services/api', () => ({
  studentAPI: {
    getMyComplaints: mocks.getMyComplaints,
    createComplaint: mocks.createComplaint,
  },
}));
vi.mock('../common/ComplaintPhotos', () => ({
  default: ({ complaint }) => <span>{complaint.photos?.length ? `${complaint.photos.length} photo(s)` : 'No photos'}</span>,
}));
vi.mock('antd', async importOriginal => {
  const { Tabs } = await importOriginal();
  const Wrap = ({ children, title, extra }) => <div>{typeof title === 'string' ? <h3>{title}</h3> : title}{extra}{children}</div>;
  const Input = ({ allowClear, prefix, ...props }) => <input {...props} />;
  Input.TextArea = props => <textarea {...props} />;
  return {
    Tabs,
    App: { useApp: () => ({ message: mocks.message }) },
    Card: Wrap,
    Space: Wrap,
    Tag: Wrap,
    Typography: { Title: Wrap, Text: Wrap, Paragraph: Wrap },
    Input,
    Alert: ({ message, description }) => <div>{message}{description}</div>,
    Select: ({ options, value, onChange, 'aria-label': label }) => (
      <select aria-label={label} value={value} onChange={e => onChange(e.target.value)}>
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    ),
    Button: ({ children, onClick, disabled, htmlType, loading, 'aria-label': label }) => (
      <button type={htmlType || 'button'} onClick={onClick} disabled={disabled || loading} aria-label={label}>{children}</button>
    ),
    Modal: () => null,
    Table: ({ dataSource, columns }) => (
      <table>
        <tbody>
          {dataSource.map(row => (
            <tr key={row.id}>
              {columns.map(col => <td key={col.key}>{col.render ? col.render(null, row) : row[col.dataIndex]}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    ),
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() });
  mocks.getMyComplaints.mockResolvedValue({
    data: {
      data: [
        {
          id: 9,
          subject: 'Broken fan',
          description: 'Ceiling fan wobbling',
          category: 'maintenance',
          priority: 'high',
          status: 'submitted',
          createdAt: '2026-11-20T00:00:00Z',
          photos: [{ key: 'p1.jpg', name: 'fan.jpg', mime: 'image/jpeg' }],
        },
      ],
    },
  });
  mocks.createComplaint.mockResolvedValue({ data: { message: 'Complaint submitted successfully' } });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shows complaint history and submits attached photos from the shared request tabs', async () => {
  render(<MyComplaints />);

  expect(screen.getByRole('tab', { name: 'New request', selected: true })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Complaint subject'), { target: { value: 'Water leakage' } });
  fireEvent.click(screen.getByRole('tab', { name: 'Request history' }));
  expect(await screen.findByText('Broken fan')).toBeInTheDocument();
  expect(screen.getByText('1 photo(s)')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('tab', { name: 'New request' }));
  expect(screen.getByLabelText('Complaint subject')).toHaveValue('Water leakage');
  fireEvent.change(screen.getByLabelText('Complaint category'), { target: { value: 'maintenance' } });
  fireEvent.change(screen.getByLabelText('Complaint priority'), { target: { value: 'urgent' } });
  fireEvent.change(screen.getByLabelText('Complaint description'), { target: { value: 'Pipe leaking near bathroom sink' } });

  const photoFile = new File(['img-bytes'], 'leak.jpg', { type: 'image/jpeg' });
  fireEvent.change(screen.getByLabelText('Complaint photos'), { target: { files: [photoFile] } });
  expect(screen.getByText('leak.jpg')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Submit complaint' }));

  await waitFor(() => expect(mocks.createComplaint).toHaveBeenCalledTimes(1));
  const payload = mocks.createComplaint.mock.calls[0][0];
  expect(payload).toBeInstanceOf(FormData);
  expect(payload.get('subject')).toBe('Water leakage');
  expect(payload.get('category')).toBe('maintenance');
  expect(payload.get('priority')).toBe('urgent');
  expect(payload.getAll('photos')).toHaveLength(1);
});
