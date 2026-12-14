import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import WorkflowPreview from './WorkflowPreview';

test('weekly rules support changes and temporary rules use dates only', async () => {
  vi.stubGlobal('matchMedia', () => ({matches:false,addListener(){},removeListener(){}}));
  try {
    render(<WorkflowPreview />);
    const click = label => fireEvent.click(screen.getByRole('button',{name:label}));
    click('Default Rules');
    expect(screen.getAllByRole('button',{name:'Delete'})).toHaveLength(7);
    const row=screen.getByText('Sunday · outing').closest('tr');
    expect(within(row).queryByText('Edit')).toBeNull();
    const gate=within(row).getByLabelText('Sunday · outing Gate pass');
    fireEvent.change(gate,{target:{value:'Optional'}});
    expect(gate).toHaveValue('Optional');
    click('Custom Rules');
    click('Create rule');
    click('Continue');
    expect(screen.getByLabelText('Start date')).toBeVisible();
    expect(screen.queryByText('Day type')).toBeNull();
    click('Continue');
    expect(screen.queryByText('Campus exit')).toBeNull();
    expect(screen.queryByText('Mess reduction')).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
},30000);
