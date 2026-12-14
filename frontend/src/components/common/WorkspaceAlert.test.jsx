import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import WorkspaceAlert from './WorkspaceAlert';

afterEach(() => vi.useRealTimers());

it.each(['success', 'error', 'warning', 'info'])('dismisses %s notifications after five seconds', type => {
  vi.useFakeTimers();
  render(<WorkspaceAlert type={type} title="Operation finished" />);
  expect(screen.getByRole('button', { name: 'Dismiss notification' })).toBeVisible();
  act(() => vi.advanceTimersByTime(4999));
  expect(screen.getByText('Operation finished')).toBeVisible();
  act(() => vi.advanceTimersByTime(1));
  expect(screen.queryByText('Operation finished')).toBeNull();
});

it('dismisses manually, leaves Retry available, and shows a subsequent error', () => {
  const { rerender } = render(<WorkspaceAlert title="Choose a hostel" action={<button>Retry</button>} />);
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
  expect(screen.queryByText('Choose a hostel')).toBeNull();
  expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible();

  rerender(<WorkspaceAlert type="error" title="Could not load hostels" />);
  expect(screen.getByText('Could not load hostels')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Dismiss notification' })).toBeVisible();
});
