import ExitQuickChange from './ExitQuickChange';
import React from 'react';
import { Page, heading } from './ExitUI';
import { Text } from '../../components/common/ReferenceDesign';
import Button from '../../components/common/Button';
import { usePermissions } from '../../auth/PermissionContext';
import { useAuth } from '../../hooks/useAuth';
import { normalizeRole } from '../../utils/role';

export function exitScreenPermissions(role){
  const approval=role==='parent'?'parent-portal':role==='tutor'?'tutor-portal':
    ['warden','associate_warden','admin','principal'].includes(role)?'exit-approvals':null;
  return {
    bill:role==='student'?'my-fees':null,
    food:role==='student'?'my-food':null,
    student:role==='student'?'my-exit-requests':null,
    approval,
    movement:role==='security'?'gate-scan':role==='warden'?'outpass-approvals':null,
    strength:role==='mess'?'dashboard':null,
    notices:['associate_warden','principal'].includes(role)?'oversight-hostel':'notifications',
  };
}
export default function ExitServices({navigation}){
  const {user}=useAuth();
  const {can,ready,error,refresh,tutorEmail}=usePermissions();
  const permissions=exitScreenPermissions(normalizeRole(user?.role));
  const routes=[
    ['student','ExitStudentList','Hostel exit requests'],
    ['approval','ExitApprovalsList','Exit approvals'],
    ['movement','ExitMovement','Exit verification'],
    ['strength','ExitStrength','Verified mess strength'],
    ['notices','ExitNoticeInbox','Notifications'],
    ['notices','ExitPreferences','Notification preferences'],
  ].filter(([key])=>permissions[key]&&can(permissions[key]));
  return <Page loading={!ready&&!error} error={error} refresh={refresh}>
    <Text style={heading}>Hostel exit services</Text>
    {tutorEmail&&user?.role==='tutor'&&<>
      <Text>Review checkout requests using the confirmation links in your college email.</Text>
      <Button variant="secondary" onPress={()=>navigation.navigate('Settings')}>Account settings</Button>
    </>}
    {ready&&can('workflow-settings','edit')&&<ExitQuickChange/>}
    {ready&&!routes.length&&<Text>No exit services are available for this account.</Text>}
    {routes.map(([,route,title])=><Button key={route} variant="secondary" onPress={()=>navigation.navigate(route)}>{title}</Button>)}
  </Page>;
}
