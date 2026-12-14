import React, { useCallback, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import api, { gpsAttendanceAPI } from '../../api/api';
import { usePermissions } from '../../auth/PermissionContext';
import Card from '../common/Card';
import Button from '../common/Button';
import { Text } from '../common/ReferenceDesign';
import { SkeletonRows, ErrorState } from '../common/States';
import { heading, tripTime } from '../../screens/exit/ExitUI';

export default function TodayCard({navigation,refreshing}) {
  const {can}=usePermissions();
  const attendance=can('gps-attendance'), exits=can('my-exit-requests');
  const [state,setState]=useState(null);
  const [retry,reload]=useState(0);
  useFocusEffect(useCallback(()=>{
    let active=true;
    if(refreshing)return;
    Promise.allSettled([
      attendance?gpsAttendanceAPI.getActiveSession({session:'EVENING'}):null,
      exits?api.get('/student/exit-requests'):null
    ]).then(([gps,requests])=>{
      if(!active)return;
      const data=gps.value?.data;
      setState({open:data?.active&&!data.session?.check_in_status,rows:requests.value?.data.data.requests||[],
        failed:gps.status==='rejected'||requests.status==='rejected'});
    });
    return ()=>{active=false;};
  },[attendance,exits,refreshing,retry]));
  if(!attendance&&!exits)return null;
  if(!state)return <SkeletonRows count={1}/>;
  const pass=state.rows.find(r=>['Ready for checkout','Currently outside','Overdue'].includes(r.status)
    && (r.tripCode||r.gatePassCode));
  const fix=state.rows.find(r=>r.status==='Correction required');
  const row=pass||fix;
  return <Card style={{gap:10}}>
    <Text style={heading}>Today</Text>
    {state.open?<Button onPress={()=>navigation.navigate('Attendance',{workflow:'attendance',request:Date.now()})}>Mark attendance</Button>:
      row?<><Text>{pass?'Return by '+tripTime(pass.trip.returnAt):'A request needs correction'}</Text>
        <Button onPress={()=>navigation.navigate('ExitStudentDetail',{id:row.id})}>{pass?'Show pass':'Fix request'}</Button></>:
      !state.failed&&<Text>You’re all set today.</Text>}
    {state.failed&&<ErrorState message="Some updates are unavailable." onRetry={()=>reload(x=>x+1)}/>}
  </Card>;
}
