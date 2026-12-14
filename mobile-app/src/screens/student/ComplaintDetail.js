import React, { useCallback, useState } from 'react';
import { ScreenPermission } from '../../auth/PermissionContext';
import Header from '../../components/common/AppHeader';
import Button from '../../components/common/Button';
import Input from '../../components/common/Input';
import { Text } from '../../components/common/ReferenceDesign';
import { Page, Timeline, heading, useExitData, errorMessage } from '../exit/ExitUI';
import { openComplaintPhoto } from '../../utils/complaintPhotos';
import useUnsavedChangesGuard from '../../hooks/useUnsavedChangesGuard';
import { showNotice } from '../../utils/appAlert';
import api from '../../api/api';

function Detail({id,role}) {
  const url='/'+role+'/complaints/'+id;
  const state=useExitData(useCallback(async signal=>(await api.get(url,{signal})).data.data,[url]));
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  useUnsavedChangesGuard(!!note.trim(),()=>setNote(''));
  const row=state.data;
  async function reopen(){
    setBusy(true);
    try {
      await api.post(url+'/reopen',{note:note.trim()});
      setNote('');await state.refresh();showNotice('Complaint reopened');
    }catch(error){showNotice('Could not reopen',errorMessage(error));}
    finally{setBusy(false);}
  }
  return <>
    <Header title="Complaint details" back settings={false} notifications={false}/>
    <Page {...state}>
      {row&&<>
        <Text style={heading}>{row.subject}</Text>
        <Text>{row.category} · {row.status.replace('_',' ')}</Text>
        <Text>{row.description}</Text>
        {!!row.AssignedTo&&<Text>Assigned to {row.AssignedTo.userName}</Text>}
        {row.photos?.map((photo,i)=><Button key={photo.key} variant="secondary" onPress={()=>openComplaintPhoto(role,id,photo)}>Open photo {i+1}</Button>)}
        {!!row.resolution&&<Text>Resolution · {row.resolution}</Text>}
        <Timeline events={[{action:'Submitted',actor:'You',at:row.createdAt},...(row.events||[]).map(e=>({
          action:e.status==='submitted'?'Reopened':e.status.replace('_',' '),actor:e.status==='submitted'?'You':'Hostel',at:e.created_at,note:e.note
        })),...(!row.events?.length&&row.resolved_date?[{action:'Resolved',actor:'Hostel',at:row.resolved_date,note:row.resolution}]:[])]}/>
        {row.status==='resolved'&&<>
          <Input accessibilityLabel="Reason for reopening" placeholder="What still needs fixing?" multiline maxLength={1000} value={note} onChangeText={setNote}/>
          <Button permissionAction="create" disabled={!note.trim()} loading={busy} onPress={reopen}>Not fixed? Reopen</Button>
        </>}
      </>}
    </Page>
  </>;
}
export default function ComplaintDetail({route,guest=false}) {
  return <ScreenPermission screen={guest?'guest-complaints':'my-complaints'}>
    <Detail id={route.params.id} role={guest?'guest':'student'}/>
  </ScreenPermission>;
}
