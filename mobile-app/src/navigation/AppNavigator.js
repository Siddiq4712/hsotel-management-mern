import { GuestNavigator, StaffNavigator } from './MobileResidentNavigator';
import { DeviceEventEmitter } from 'react-native';
import { useNavigationContainerRef } from '@react-navigation/native';
import { FCM_NOTIFICATION_EVENT } from '../services/fcm';
import { notificationTarget } from '../utils/notificationLinks';
import { notificationAPI } from '../api/api';
import LinkedRecord from '../screens/student/LinkedRecord';
import AppHeader from '../components/common/AppHeader';
import { PermissionProvider, ScreenPermission } from '../auth/PermissionContext';
import { Text } from "../components/common/ReferenceDesign";
import colors from '../theme/colors';
import React from 'react';
import { DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import ExitServices, { exitScreenPermissions } from '../screens/exit/ExitServices';
import { StudentExitList, StudentExitApply, StudentExitDetail } from '../screens/exit/StudentExit';
import { ExitApprovalsList, ExitApprovalDetail, ExitMovementScreen, ExitStrengthScreen } from '../screens/exit/ExitStaff';
import { ExitNoticeInbox, ExitNoticeDetail, ExitPreferences } from '../screens/exit/ExitNotices';
import SettingsScreen from '../screens/SettingsScreen';
import HostelInformationScreen from '../screens/HostelInformationScreen';
import { HOSTEL_INFORMATION, screenForView } from '../../../shared/permissions.js';
import AuthNavigator from '../auth/AuthNavigator';
import StudentTabNavigator from './StudentTabNavigator';
import WardenTabNavigator from './WardenTabNavigator';
import SecurityNavigator from './SecurityNavigator';
import ParentNavigator from './ParentNavigator';
import TutorNavigator from './TutorNavigator';
import ManagementReportsScreen from '../screens/ManagementReportsScreen';
import ManagementRoomOccupancyScreen from '../screens/ManagementRoomOccupancyScreen';
import { managementReportRoles } from '../../../shared/managementReports.js';
import WebAccountScreen from '../screens/WebAccountScreen';
import { useAuth } from '../hooks/useAuth';
import { View, ActivityIndicator } from 'react-native';
import { normalizeRole } from '../utils/role';
import { ReferenceProvider, OriginalDesign } from '../components/common/ReferenceDesign';
import { useTextSize } from '../theme/TextSizeContext';

const navigationTheme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    primary: colors.primary,
    background: colors.background,
    card: colors.card,
    text: colors.text,
    border: colors.border,
    notification: colors.danger,
  },
};
const Stack = createNativeStackNavigator();
const linking={
  prefixes:['hostelapp://'],
  config:{initialRouteName:'AppWorkspace',screens:{
    ExitStudentDetail:'exit/requests/:id',
    ExitApprovalDetail:'exit/approvals/:id',
    ExitNoticeDetail:'exit/notices/:id',
  }},
};
function MovementQueue(){return <ExitMovementScreen queueOnly/>;}
const exitScreens=[
  ['BillDetail','Mess bill','bill',LinkedRecord],
  ['OrderDetail','Food order','food',LinkedRecord],
  ['ExitStudentList','Hostel exit requests','student',StudentExitList],
  ['ExitApply','New exit request','student',StudentExitApply],
  ['ExitStudentDetail','Request details','student',StudentExitDetail],
  ['ExitApprovalsList','Exit approvals','approval',ExitApprovalsList],
  ['ExitApprovalDetail','Review request','approval',ExitApprovalDetail],
  ['ExitMovement','Exit verification','movement',ExitMovementScreen],
  ['MovementQueue','Movement queue','movement',MovementQueue],
  ['ExitStrength','Verified mess strength','strength',ExitStrengthScreen],
  ['ExitNoticeInbox','Notifications','notices',ExitNoticeInbox],
  ['ExitNoticeDetail','Notice','notices',ExitNoticeDetail],
  ['ExitPreferences','Notification preferences','notices',ExitPreferences],
];

const AppNavigator = () => {
  const { user, loading } = useAuth();
  const { ready: textSizeReady } = useTextSize();

  const resolvedRole = normalizeRole(
    user?.role ??
      user?.roleName ??
      user?.role?.roleName ??
      null
  );

  const navigation=useNavigationContainerRef();
  React.useEffect(()=>{
    if(!user)return;
    const sub=DeviceEventEmitter.addListener(FCM_NOTIFICATION_EVENT,event=>{
      if(event.action!=='opened'||!navigation.isReady())return;
      const target=notificationTarget(resolvedRole,event.data);
      if(target) {
        navigation.navigate(target.screen,target.params);
        if(event.data.notificationId)notificationAPI.markRead(event.data.notificationId).catch(()=>{});
      } else if(resolvedRole==='parent')navigation.navigate('AppWorkspace',{screen:'ParentAlerts'});
      else navigation.navigate('ExitNoticeInbox');
    });
    return ()=>sub.remove();
  },[user,navigation,resolvedRole]);
  if (loading || !textSizeReady) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.background, padding: 24 }}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={{ marginTop: 16, fontSize: 18, color: colors.text, textAlign: 'center' }}>Loading app...</Text>
      </View>
    );
  }

  return (
    <NavigationContainer ref={navigation} theme={navigationTheme} linking={user?linking:undefined}>
      <Stack.Navigator key={user ? 'signed-in' : 'signed-out'} screenOptions={{ headerShown: false }}>
        <Stack.Screen name="AppWorkspace">{() => (
          user ? <PermissionProvider><ReferenceProvider>{(
            resolvedRole === 'guest' ? <GuestNavigator/> :
            resolvedRole === 'staff' ? <StaffNavigator/> :
            resolvedRole === 'student' ? (
              <StudentTabNavigator />
            ) : resolvedRole === 'warden' ? (
              <WardenTabNavigator />
            ) : resolvedRole === 'security' ? (
              <SecurityNavigator />
            ) : resolvedRole === 'parent' ? (
              <ParentNavigator />
            ) : resolvedRole === 'tutor' ? (
              <TutorNavigator />
            ) : (
              <OriginalDesign><WebAccountScreen /></OriginalDesign>
            )
          )}</ReferenceProvider></PermissionProvider> : <AuthNavigator />
        )}</Stack.Screen>
        {user&&<Stack.Screen name="ExitServices" options={{headerShown:true,title:'Exit services'}}>
          {props=><PermissionProvider><ReferenceProvider><ExitServices {...props}/></ReferenceProvider></PermissionProvider>}
        </Stack.Screen>}
        {user&&exitScreens.filter(([, ,scope])=>exitScreenPermissions(resolvedRole)[scope])
          .map(([name,title,scope,Component])=><Stack.Screen key={name} name={name} options={{headerShown:true,title,header:()=> <AppHeader title={title} back notifications={false} settings={false}/>}}>
            {props=><PermissionProvider><ReferenceProvider>
              <ScreenPermission screen={exitScreenPermissions(resolvedRole)[scope]}><Component {...props}/></ScreenPermission>
            </ReferenceProvider></PermissionProvider>}
          </Stack.Screen>)}
        {user && Object.keys(HOSTEL_INFORMATION).filter(screen => screenForView(screen, resolvedRole) === screen)
          .map(screen => <Stack.Screen key={screen} name={screen}>
            {() => <PermissionProvider><ReferenceProvider>
              <ScreenPermission screen={screen}><HostelInformationScreen screen={screen} /></ScreenPermission>
            </ReferenceProvider></PermissionProvider>}
          </Stack.Screen>)}
        {user && managementReportRoles.includes(resolvedRole) && [
          ['ManagementReports', 'Reports', 'management-reports', ManagementReportsScreen],
          ['ManagementRoomOccupancy', 'Room Occupancy Overview', 'room-occupancy', ManagementRoomOccupancyScreen],
        ].map(([name, title, screen, Component]) => <Stack.Screen key={name} name={name}
          options={{ headerShown: true, title, header: () => <AppHeader title={title} back notifications={false} settings={false} /> }}>
          {props => <PermissionProvider><ReferenceProvider>
            <ScreenPermission screen={screen}><Component {...props} role={resolvedRole} /></ScreenPermission>
          </ReferenceProvider></PermissionProvider>}
        </Stack.Screen>)}
        <Stack.Screen name="Settings">{() => <PermissionProvider><ReferenceProvider><SettingsScreen /></ReferenceProvider></PermissionProvider>}</Stack.Screen>
      </Stack.Navigator>
    </NavigationContainer>
  );
};

export default AppNavigator;
