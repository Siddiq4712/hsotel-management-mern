import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('./entryHostel',()=>({requestEntryHostel:vi.fn()}));
import { requestEntryHostel } from './entryHostel';
import api, { inventoryAPI, menuPlanningAPI, messAPI } from './api';

describe('entry hostel request handling',()=>{
  const originalAdapter=api.defaults.adapter;
  afterEach(()=>{api.defaults.adapter=originalAdapter;vi.clearAllMocks();sessionStorage.clear();});
  it('passes the selected staff account to operational requests and leaves Admin setup global', async () => {
    sessionStorage.setItem('adminWorkspace', 'warden');
    sessionStorage.setItem('activeAdminStaffId', '17');
    sessionStorage.setItem('activeAdminStaffScope', '2:');
    const calls = [];
    api.defaults.adapter = async config => { calls.push(config); return { config, status: 200, data: {}, headers: {} }; };
    await api.get('/warden/students');
    await api.post('/warden/holidays', { name: 'Holiday' });
    await api.get('/admin/hostels');
    expect(calls[0].headers.get('X-Staff-Workspace-Id')).toBe('17');
    expect(calls[0].headers.get('X-Staff-Workspace-Scope')).toBe('2:');
    expect(calls[1].headers.get('X-Staff-Workspace-Id')).toBe('17');
    expect(calls[2].headers.get('X-Staff-Workspace-Id')).toBeUndefined();
  });
  it('confirms the inventory and hostel before sending an admin edit', async () => {
    sessionStorage.setItem('adminWorkspace', 'mess');
    sessionStorage.setItem('adminWorkspaceScope', JSON.stringify({
      hostel: { id: 2, name: 'South Hostel' },
      inventory: { id: 10, name: 'Shared Inventory' },
    }));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const adapter = vi.fn(async config => ({ config, status: 200, data: {}, headers: {} }));
    api.defaults.adapter = adapter;
    try {
      await expect(api.post('/mess/stock', { item_id: 1 })).rejects.toThrow('Changes cancelled');
      expect(adapter).not.toHaveBeenCalled();
      await api.post('/mess/stock', { item_id: 1 });
      expect(confirm).toHaveBeenLastCalledWith('Apply these changes in Shared Inventory (inventory), South Hostel (hostel)?');
      const { headers } = adapter.mock.calls[0][0];
      expect(headers.get('X-Admin-Workspace-Hostel')).toBe('2');
      expect(headers.get('X-Admin-Workspace-Inventory')).toBe('10');
    } finally {
      confirm.mockRestore();
    }
  });
  it('confirms inventory-only writes and confirms the member hostel on a billing retry', async () => {
    sessionStorage.setItem('adminWorkspace', 'mess');
    const member = { id: 2, name: 'South Hostel' };
    sessionStorage.setItem('adminWorkspaceScope', JSON.stringify({
      inventory: { id: 10, name: 'Shared Inventory' }, hostels: [member],
    }));
    requestEntryHostel.mockResolvedValue(member.id);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const adapter = vi.fn()
      .mockImplementationOnce(async config => {
        throw { config, response: { status: 409, data: { code: 'HOSTEL_REQUIRED', hostels: [member] } } };
      })
      .mockImplementationOnce(async config => ({ config, status: 201, data: {}, headers: {} }));
    api.defaults.adapter = adapter;
    try {
      await api.post('/mess/daily-expenses', { amount: 10 });
      const [[initial], [retry]] = adapter.mock.calls;
      expect(initial.headers.get('X-Admin-Workspace-Inventory')).toBe('10');
      expect(initial.headers.get('X-Admin-Workspace-Hostel')).toBeUndefined();
      expect(retry.headers.get('X-Entry-Hostel-Id')).toBe('2');
      expect(confirm.mock.calls).toEqual([
        ['Apply these changes in Shared Inventory (inventory)?'],
        ['Apply these changes in Shared Inventory (inventory), South Hostel (hostel)?'],
      ]);
    } finally {
      confirm.mockRestore();
    }
  });

  it('keeps stock, planning and reports on the selected inventory while loading the global picker options', async () => {
    sessionStorage.setItem('adminWorkspace', 'mess');
    sessionStorage.setItem('adminWorkspaceScope', JSON.stringify({ inventory: { id: 20, name: 'Annex' } }));
    const calls = [];
    api.defaults.adapter = async config => { calls.push(config); return { config, status: 200, data: {}, headers: {} }; };
    await messAPI.getItemStock();
    await menuPlanningAPI.metadata();
    await inventoryAPI.report(20, { kind: 'stock' });
    await inventoryAPI.list({ workspaceCatalogue: true });
    for (const { headers } of calls.slice(0, 3)) {
      expect(headers.get('X-Admin-Workspace-Inventory')).toBe('20');
      expect(headers.has('X-Admin-Workspace-Hostel')).toBe(false);
    }
    expect(calls[3].headers.get('X-Workspace')).toBe('admin');
    expect(calls[3].headers.has('X-Admin-Workspace-Inventory')).toBe(false);
  });

  it('discards a hostel prompt if the inventory changes while it is open', async () => {
    sessionStorage.setItem('adminWorkspace', 'mess');
    sessionStorage.setItem('adminWorkspaceScope', JSON.stringify({ inventory: { id: 10, name: 'Central' } }));
    requestEntryHostel.mockImplementationOnce(async () => {
      sessionStorage.setItem('adminWorkspaceScope', JSON.stringify({ inventory: { id: 20, name: 'Annex' } }));
      return 2;
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const adapter = vi.fn(async config => {
      throw { config, response: { status: 409, data: { code: 'HOSTEL_REQUIRED', hostels: [{ id: 2, name: 'South' }] } } };
    });
    api.defaults.adapter = adapter;
    try {
      await expect(messAPI.createMessDailyExpense({ amount: 10 })).rejects.toThrow('Workspace changed');
      expect(adapter).toHaveBeenCalledTimes(1);
    } finally {
      confirm.mockRestore();
    }
  });

  it('retries only that entry with the chosen hostel',async()=>{
    requestEntryHostel.mockResolvedValue(2);
    const calls=[];
    api.defaults.adapter=async config=>{
      calls.push(config);
      if(calls.length===1)throw {config,response:{status:409,data:{code:'HOSTEL_REQUIRED',hostels:[{id:2,name:'Hostel 2'}]}}};
      return {config,status:200,data:{success:true},headers:{}};
    };
    await api.post('/mess/stock',{item_id:1});
    expect(calls).toHaveLength(2);
    expect(calls[1].headers.get('X-Entry-Hostel-Id')).toBe('2');
    expect(api.defaults.headers.common['X-Entry-Hostel-Id']).toBeUndefined();
    expect(calls[1].data).toBe(calls[0].data);
  });
  it('does not retry a cancelled entry',async()=>{
    requestEntryHostel.mockRejectedValue(new Error('Cancelled. No entry was saved.'));
    let calls=0;
    api.defaults.adapter=async config=>{calls++;throw {config,response:{status:409,data:{code:'HOSTEL_REQUIRED',hostels:[]}}};};
    await expect(api.post('/mess/stock',{})).rejects.toThrow('Cancelled');
    expect(calls).toBe(1);
  });
});
