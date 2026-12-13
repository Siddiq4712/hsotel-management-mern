import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import UiKitPage from './UiKitPage';

afterEach(() => vi.unstubAllGlobals());

test('sample components expose decision, sort and step changes through their controls', () => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addListener() {}, removeListener() {} })));
  render(<MemoryRouter><UiKitPage /></MemoryRouter>);

  expect(screen.getByRole('heading', { level: 1, name: 'Warden UI kit' })).toBeInTheDocument();
  const table = screen.getByRole('table', { name: 'Sample attendance' });
  const days = within(table).getByRole('columnheader', { name: 'Days present' });
  expect(days).toHaveAttribute('aria-sort', 'descending');
  fireEvent.click(within(days).getByRole('button'));
  expect(days).toHaveAttribute('aria-sort', 'ascending');
  expect(table.tBodies[0].rows[0]).toHaveTextContent('Arjun Krishnan');

  fireEvent.click(screen.getByRole('button', { name: 'Show next' }));
  expect(screen.getByText('Opened the next sample')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  const progress = screen.getByRole('list', { name: 'Progress' });
  expect(within(progress).getByText('Room').closest('li')).toHaveAttribute('aria-current', 'step');
  fireEvent.click(within(progress).getByRole('button', { name: /Student/ }));
  expect(within(progress).getByText('Student').closest('li')).toHaveAttribute('aria-current', 'step');
});

test('the sample drawer renders the shared timeline and can be closed', async () => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addListener() {}, removeListener() {} })));
  render(<MemoryRouter><UiKitPage /></MemoryRouter>);

  fireEvent.click(screen.getByRole('button', { name: 'Open sample drawer' }));
  const dialog = await screen.findByRole('dialog', { name: 'Sample gate pass' });
  expect(within(dialog).getByRole('list', { name: 'Gate pass times' })).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: /close/i }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Sample gate pass' })).not.toBeInTheDocument());
});
