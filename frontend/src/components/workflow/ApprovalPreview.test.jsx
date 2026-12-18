import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import ApprovalPreview from './ApprovalPreview';
import api from '../../services/api';

test('review assigned applications and advance one trip without changing the next', async()=>{
  vi.stubGlobal('matchMedia',()=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}}));
  vi.stubGlobal('ResizeObserver',class {observe(){} unobserve(){} disconnect(){}});
  localStorage.clear();
  try{
    render(<ApprovalPreview/>);
    fireEvent.click(screen.getAllByText('Review')[0]);
    const box=within(await screen.findByRole('dialog'));
    expect(box.getByText('Request 1042')).toBeVisible();
    fireEvent.click(box.getByLabelText('Gate pass'));
    fireEvent.click(box.getByText(/Approve selected/));
    fireEvent.click(await screen.findByText('Confirm approval'));
    await waitFor(()=>expect(box.getByText(/Approve & next/)).toHaveTextContent('(1)'));
    fireEvent.click(box.getByText(/Approve & next/));
    fireEvent.click(await screen.findByText('Confirm approval'));
    await screen.findByText('Request 1043');
    const rows=JSON.parse(localStorage.getItem('approval-demo-v1'));
    expect(rows[0].status).toBe('Approved');
    expect(rows[1].status).toBe('Pending');
    fireEvent.click(box.getByText('Open full page'));
    await screen.findByRole('heading',{name:'Request 1043'});
    const main=within(screen.getByRole('main'));
    fireEvent.click(main.getByText('Request correction'));
    const save=await screen.findByText('Save correction');
    expect(save.closest('button')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Remarks'),{target:{value:'Please confirm the return time.'}});
    fireEvent.click(save);
    await main.findByText('Please confirm the return time.');
    fireEvent.click(main.getByText('Queue'));
    fireEvent.click(main.getByText('Corrections'));
    fireEvent.change(main.getByLabelText('Search requests'),{target:{value:'Pranav'}});
    expect(main.getByText('Pranav Iyer')).toBeVisible();
    expect(main.queryByText('Vijay Anand')).toBeNull();
  }finally{vi.unstubAllGlobals();localStorage.clear();}
},45000);

test('live queue uses only server requests and submits the selected revision',async()=>{
  vi.stubGlobal('matchMedia',()=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}}));
  vi.stubGlobal('ResizeObserver',class {observe(){} unobserve(){} disconnect(){}});
  const row={id:321,tutorMail:{label:'Delivery failed',canResend:true},name:'Test Reviewer Trip',dept:'CSE',room:'101',hostel:'Test Hostel',roll:'T1',batch:2025,
    start:Date.now()+3600000,submitted:Date.now(),status:'Pending',events:[],revision:3,
    trip:{depart:'2099-05-05T09:00',returnAt:'2099-05-05T18:00',destination:'Salem',purpose:'Medical'},
    items:[{title:'Checkout',status:'Pending'},{title:'Gate pass',status:'Awaiting Parent'}]};
  const reply=data=>({data:{role:'Warden',hostels:['Test Hostel'],data}});
  const get=vi.spyOn(api,'get').mockResolvedValueOnce(reply([row])).mockResolvedValueOnce(reply([{...row,tutorMail:{label:'Queued',canResend:false}}])).mockResolvedValue(reply([]));
  const post=vi.spyOn(api,'post').mockResolvedValue({data:{success:true}});
  try{
    render(<ApprovalPreview live/>);
    fireEvent.click(await screen.findByText('Review'));
    const box=within(await screen.findByRole('dialog'));
    expect(box.getByLabelText('Gate pass')).toBeDisabled();
    expect(box.getByText('Delivery failed')).toBeVisible();
    fireEvent.click(box.getByText('Resend tutor email'));
    await box.findByText('Queued');
    expect(post).toHaveBeenCalledWith('/exit-approvals/321/resend-tutor');
    expect(box.queryByText('Resend tutor email')).toBeNull();
    fireEvent.click(box.getByText(/Approve & next/));
    fireEvent.click(await screen.findByText('Confirm approval'));
    await waitFor(()=>expect(post).toHaveBeenCalledWith('/exit-approvals/321/decision',
      expect.objectContaining({action:'Approved',selected:['Checkout'],revision:3})));
    expect(get).toHaveBeenCalledWith('/exit-approvals');
    expect(screen.queryByText('Reset demo')).toBeNull();
  }finally{vi.restoreAllMocks();vi.unstubAllGlobals();}
},45000);
