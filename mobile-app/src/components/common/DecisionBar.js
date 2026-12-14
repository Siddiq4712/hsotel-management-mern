import React, { useState } from 'react';
import { View } from 'react-native';
import ReviewSheet from './ReviewSheet';
import Input from './Input';
import Button from './Button';
import useUnsavedChangesGuard from '../../hooks/useUnsavedChangesGuard';

export default function DecisionBar({onDecision,busy,parent,permissionScreen,permissionAction=parent?"edit":"approve"}) {
  const [action,choose]=useState('');
  const [note,setNote]=useState('');
  const close=()=>{choose('');setNote('');};
  const guard=useUnsavedChangesGuard(!!note.trim(),close);
  return <>
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>
      {!parent&&<Button permissionScreen={permissionScreen} permissionAction={permissionAction} disabled={busy} variant="secondary" onPress={()=>choose('Correction')}>Send back</Button>}
      <Button permissionScreen={permissionScreen} permissionAction={permissionAction} disabled={busy} variant="danger" onPress={()=>choose('Rejected')}>Reject</Button>
      <Button permissionScreen={permissionScreen} permissionAction={permissionAction} style={{flexGrow:1}} loading={busy} onPress={()=>onDecision('Approved','')}>Approve</Button>
    </View>
    <ReviewSheet visible={!!action} busy={busy} title={action==='Rejected'?'Reject request':'Send back for correction'} onClose={()=>guard(close)}>
      <Input maxLength={1000} multiline accessibilityLabel="Required note" placeholder="Explain your decision" value={note} onChangeText={setNote}/>
      <Button permissionScreen={permissionScreen} permissionAction={permissionAction} disabled={!note.trim()} loading={busy} onPress={async()=>{if(await onDecision(action,note.trim()))close();}}>Confirm</Button>
    </ReviewSheet>
  </>;
}
