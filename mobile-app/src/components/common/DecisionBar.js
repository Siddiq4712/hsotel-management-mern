import colors from '../../theme/colors';
import { Text } from './ReferenceDesign';
import React, { useState } from 'react';
import { View } from 'react-native';
import ReviewSheet from './ReviewSheet';
import Input from './Input';
import Button from './Button';
import useUnsavedChangesGuard from '../../hooks/useUnsavedChangesGuard';

export default function DecisionBar({onDecision,busy,parent,context,error,permissionScreen,permissionAction=parent?"edit":"approve"}) {
  const [action,choose]=useState('');
  const [note,setNote]=useState('');
  const close=()=>{choose('');setNote('');};
  const guard=useUnsavedChangesGuard(!!note.trim(),close);
  const actionStyle={flexGrow:1,flexBasis:84,paddingHorizontal:8,minHeight:48};
  return <>
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>
      {!parent&&<Button permissionScreen={permissionScreen} permissionAction={permissionAction} style={actionStyle} disabled={busy} variant="secondary" onPress={()=>choose('Correction')}>Send back</Button>}
      <Button permissionScreen={permissionScreen} permissionAction={permissionAction} style={actionStyle} disabled={busy} variant="secondary" onPress={()=>choose('Rejected')}>Reject</Button>
      <Button permissionScreen={permissionScreen} permissionAction={permissionAction} style={actionStyle} loading={busy} onPress={()=>onDecision('Approved','')}>Approve</Button>
    </View>
    <ReviewSheet description={context} visible={!!action} busy={busy} title={action==='Rejected'?'Reject request':'Send back for correction'} onClose={()=>guard(close)}>
      <Text style={{fontWeight:'600'}}>{action==='Rejected'?'Reason for rejection *':'What should the student correct? *'}</Text>
      <Input style={{padding:12,borderWidth:1,borderRadius:10,borderColor:colors.borderStrong,backgroundColor:colors.surface}} editable={!busy} maxLength={1000} multiline accessibilityLabel="Required note" placeholder="Explain your decision" value={note} onChangeText={setNote}/>
      {!!error&&<Text accessibilityRole="alert" style={{color:colors.danger}}>{error}</Text>}
      <Button variant={action==='Rejected'?'danger':'primary'} permissionScreen={permissionScreen} permissionAction={permissionAction} disabled={!note.trim()} loading={busy} onPress={async()=>{if(await onDecision(action,note.trim()))close();}}>{action==='Rejected'?'Confirm rejection':'Send back for correction'}</Button>
    </ReviewSheet>
  </>;
}
