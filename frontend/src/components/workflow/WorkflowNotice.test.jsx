import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import WorkflowNotice from './WorkflowNotice';

test('workflow notices last five seconds and can be dismissed earlier', () => {
  vi.useFakeTimers();
  try {
    const { rerender } = render(<WorkflowNotice title="First notice"/>);
    act(() => vi.advanceTimersByTime(4999));
    expect(screen.getByText('First notice')).toBeVisible();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByText('First notice')).toBeNull();
    rerender(<WorkflowNotice key="next" type="success" title="Second notice"/>);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(screen.queryByText('Second notice')).toBeNull();
    rerender(<WorkflowNotice type="warning" title="Editing settings from Boys Hostel 1"
      description="Other hostels have different rules."/>);
    expect(screen.getByRole('button', { name: 'Dismiss notification' })).toBeVisible();
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.queryByText(/Editing settings/)).toBeNull();
    rerender(<WorkflowNotice type="error" title="Unable to load" action={<button>Retry</button>}/>);
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.queryByText('Unable to load')).toBeNull();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});
