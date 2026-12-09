import React from 'react';
import { afterEach, beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import WorkspaceSwitcher from './WorkspaceSwitcher';

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
});
afterAll(() => vi.unstubAllGlobals());
afterEach(cleanup);

describe('WorkspaceSwitcher', { timeout: 30000 }, () => {
  const hostels = [
    { id: 1, name: 'BOYS HOSTEL 1' },
    { id: 2, name: 'BOYS HOSTEL 2' },
  ];
  it('picks a hostel for Warden and an inventory for Mess', async () => {
    const onChange = vi.fn();
    render(
      <WorkspaceSwitcher
        selected="admin"
        hostelOptions={hostels}
        inventoryOptions={[
          { id: 10, name: 'Central Inventory', hostels },
          { id: 20, name: 'Annex Inventory' },
        ]}
        onChange={onChange}
        onLogout={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Workspace' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Warden/ }));

    const wardenGroup = await screen.findByRole('radiogroup', { name: 'Warden hostels' });
    expect(within(wardenGroup).getByRole('radio', { name: 'BOYS HOSTEL 1' })).toHaveAttribute('aria-checked', 'false');
    expect(within(wardenGroup).getByRole('radio', { name: 'BOYS HOSTEL 2' })).toHaveAttribute('aria-checked', 'false');
    const switchWarden = screen.getByRole('button', { name: 'Switch to Warden' });
    expect(switchWarden).toBeDisabled();

    fireEvent.click(within(wardenGroup).getByRole('radio', { name: 'BOYS HOSTEL 1' }));
    expect(switchWarden).toBeEnabled();
    fireEvent.click(switchWarden);
    expect(onChange).toHaveBeenCalledWith({ workspace: 'warden', hostelId: 1 });

    fireEvent.click(screen.getByRole('button', { name: 'Workspace' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Mess/ }));

    const messGroup = await screen.findByRole('radiogroup', { name: 'Mess inventories' });
    expect(within(messGroup).getAllByRole('radio')).toHaveLength(2);
    const messInventory = within(messGroup).getByRole('radio', { name: /Central Inventory/ });
    expect(messInventory).toHaveAttribute('aria-checked', 'false');
    const switchMess = screen.getByRole('button', { name: 'Switch to Mess' });
    expect(switchMess).toBeDisabled();

    fireEvent.click(messInventory);
    expect(switchMess).toBeEnabled();
    fireEvent.click(switchMess);
    expect(onChange).toHaveBeenCalledWith({ workspace: 'mess', inventoryId: 10 });
  });
});
