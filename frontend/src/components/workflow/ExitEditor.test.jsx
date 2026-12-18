import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { test, expect, vi } from 'vitest';
import ExitEditor from './ExitEditor';
import { defaults, weeklyRows } from './simulation';
import { convertExit } from '../../../../shared/exitWorkflowV2';
import { workflowAPI } from '../../services/api';
vi.mock('../../services/api', () => ({ workflowAPI: { previewExitPolicy: vi.fn(), publishExitPolicy: vi.fn() } }));
test('holiday review preserves revisions for both hostels and shows no publish before review', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  }));
  const base = defaults();
  const policy = convertExit({ ...base, weekly: weeklyRows(base), officers: {} });
  const data = {
    id: 'assigned',
    scope: 'hostel',
    role: 'associate_warden',
    canEdit: true,
    serverTime: Date.parse('2027-01-03T19:00Z'),
    revisions: { 7: 3, 9: 2 },
    revision: 3,
    targets: [
      { id: 7, name: 'North', revision: 3, policy },
      { id: 9, name: 'South', revision: 2, policy },
    ],
    versions: [],
  };
  const changed = { key: 'holidays', before: [], after: [{ date: '2027-01-04', type: 'Holiday' }] };
  workflowAPI.previewExitPolicy.mockResolvedValue({
    data: { data: data.targets.map((t) => ({ ...t, diff: [changed], counts: {}, affected: 0 })) },
  });
  const reload = vi.fn();
  render(<ExitEditor data={data} reload={reload} onDirty={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Quick change' }));
  const drawer = within(await screen.findByRole('dialog'));
  expect(drawer.getByLabelText('Date · IST')).toHaveValue('2027-01-04');
  fireEvent.change(drawer.getByLabelText('Reason for change'), { target: { value: 'Campus holiday' } });
  fireEvent.click(drawer.getByRole('button', { name: 'Review' }));
  const apply = (await drawer.findByText('Apply changes')).closest('button');
  await waitFor(() => expect(apply).toBeEnabled());
  expect(workflowAPI.publishExitPolicy).not.toHaveBeenCalled();
  fireEvent.click(apply);
  await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  const payload = workflowAPI.previewExitPolicy.mock.calls[0][2];
  expect(payload.revisions).toEqual(data.revisions);
  expect(payload.operations).toEqual([{ type: 'setCalendarDay', date: '2027-01-04', value: 'Holiday' }]);
  expect(workflowAPI.publishExitPolicy.mock.calls[0][2]).toEqual(payload);
}, 30000);

test('assigned weekly policies open the schedule and review a boundary edit without conversion',async()=>{
  vi.stubGlobal('ResizeObserver',class {observe(){} unobserve(){} disconnect(){}});
  vi.stubGlobal('matchMedia',()=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}}));
  const policy={...defaults(),officers:{}};
  policy.weekly=weeklyRows(policy);
  const targets=[1,2].map(id=>({id,name:'BOYS HOSTEL '+id,revision:id+1,policy}));
  const data={targets,id:'assigned',scope:'hostel',role:'associate_warden',canEdit:true,serverTime:Date.now(),revision:2,revisions:{1:2,2:3},versions:[],residents:[]};
  workflowAPI.previewExitPolicy.mockResolvedValue({data:{data:[{id:1,name:targets[0].name,diff:[],counts:{},affected:0}]}});
  render(<ExitEditor data={data} onDirty={vi.fn()}/>);
  expect(screen.getByRole('tab',{name:'Regular schedule'})).toBeVisible();
  expect(screen.getByText(/Tutor review during college hours/)).toBeVisible();
  expect(screen.queryByText(/Leave required/i)).toBeNull();
  expect(screen.getByText('BOYS HOSTEL 2 · Rev. 3')).toBeVisible();
  expect(screen.getByRole('button',{name:'Quick change'})).toBeEnabled();
  fireEvent.click(screen.getByRole('tab',{name:'General'}));
  expect(await screen.findByText('College hours only')).toBeVisible();
  expect(screen.queryByRole('columnheader',{name:'Leave letter'})).toBeNull();
  expect(screen.getByLabelText('Warden · Gate pass')).toHaveValue('Approve');
  fireEvent.click(screen.getByRole('tab',{name:'Regular schedule'}));
  fireEvent.change(screen.getAllByLabelText('Until')[0],{target:{value:'08:15'}});
  fireEvent.click(screen.getByRole('button',{name:'Review changes'}));
  const drawer=within(await screen.findByRole('dialog'));
  fireEvent.change(drawer.getByLabelText('Reason for change'),{target:{value:'Revised hours'}});
  fireEvent.click(drawer.getByRole('button',{name:'Review'}));
  await drawer.findByText('Apply changes');
  const {operations}=workflowAPI.previewExitPolicy.mock.calls.at(-1)[2];
  expect(operations).toHaveLength(1);
  expect(operations[0]).toMatchObject({type:'setWeekly',hostelId:1});
  expect(operations[0].rows.find(r=>r.id==='0').to).toBe('08:15');
  expect(operations[0].rows.find(r=>r.id==='1').from).toBe('08:15');
},30000);
