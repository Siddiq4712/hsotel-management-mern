import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, DeviceEventEmitter, ScrollView, StyleSheet, View } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { CalendarCheck, LogOut, MessageSquare } from 'lucide-react-native';
import moment from 'moment';
import { guestAPI, staffAttendanceAPI } from '../api/api';
import { ScreenPermission, usePermissions } from '../auth/PermissionContext';
import { useAuth } from '../hooks/useAuth';
import Button from '../components/common/Button';
import MobileTabBar from '../components/common/MobileTabBar';
import { EmbeddedHeader, PageIntro, Text } from '../components/common/ReferenceDesign';
import ReferenceHeader from '../components/common/ReferenceHeader';
import Screen from '../components/common/Screen';
import Touchable from '../components/common/Touchable';
import { GuestGPSAttendance } from '../screens/student/GPSAttendanceScreen';
import { GuestComplaints } from '../screens/student/MyComplaintsScreen';
import { StaffAttendanceRecords } from '../screens/warden/AttendanceRecordsScreen';
import colors from '../theme/colors';

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

function ResidentHeader({ title }) {
  const { user, logout } = useAuth();
  return <ReferenceHeader title={title} subtitle={user?.hostel?.name} notifications={false} settings={false} actions={
    <Touchable accessibilityRole="button" accessibilityLabel="Sign out" onPress={logout} style={styles.signOut}>
      <LogOut size={21} color={colors.primary} />
    </Touchable>
  } />;
}

export function StaffNavigator() {
  const { can, ready, error, refresh: refreshPermissions } = usePermissions();
  const canView = ready && can('take-attendance');
  const [assignment, setAssignment] = useState(null);
  const [failed, setFailed] = useState(false);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    if (!canView) return;
    const request = ++sequence.current;
    try {
      const { data } = await staffAttendanceAPI.getAccess();
      if (request !== sequence.current) return;
      setAssignment(data.data);
      setFailed(false);
    } catch {
      if (request !== sequence.current) return;
      setAssignment(null);
      setFailed(true);
    }
  }, [canView]);

  useEffect(() => {
    refresh();
    const appState = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    const changed = DeviceEventEmitter.addListener('attendance-assignment-ended', () => {
      setAssignment(null);
      refresh();
    });
    const timer = setInterval(() => { if (AppState.currentState === 'active') refresh(); }, 15000);
    return () => { sequence.current++; appState.remove(); changed.remove(); clearInterval(timer); };
  }, [refresh]);

  return <Screen><ResidentHeader title="Staff" />
    {canView && assignment?.active ? <>
      <View style={styles.section}><PageIntro title="Take Attendance" /></View>
      <EmbeddedHeader value={true}>
        <StaffAttendanceRecords key={assignment.date} attendanceAPI={staffAttendanceAPI} fixedDate={assignment.date} />
      </EmbeddedHeader>
    </> : <View style={styles.section}>
      <PageIntro title="Attendance access" />
      {!error && (!ready || (canView && !assignment && !failed)) && <ActivityIndicator color={colors.primary} />}
      {(error || failed) ? <Text>Unable to check your assignment. Try refreshing.</Text>
        : (ready && (!canView || assignment)) && <Text>You have no active attendance assignment.</Text>}
      <Button variant="secondary" onPress={canView ? refresh : refreshPermissions}>Refresh access</Button>
    </View>}
  </Screen>;
}

function GuestAttendance() {
  const [history, setHistory] = useState(null);
  const [failed, setFailed] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const { data } = await guestAPI.getAttendanceHistory();
      setHistory(data.data);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  return <Screen><ResidentHeader title="Attendance" />
    <ScrollView contentContainerStyle={styles.scroll}>
      <GuestGPSAttendance embedded guest onSessionRefresh={refresh} />
      <View style={styles.section}>
        <PageIntro title="Attendance history" />
        {failed ? <Button onPress={refresh} variant="secondary">Retry attendance history</Button> :
          history === null ? <ActivityIndicator color={colors.primary} /> :
            history.length === 0 ? <Text>No confirmed check-ins yet.</Text> : history.map(row =>
              <View key={row.id} style={styles.historyRow}>
                <Text>{moment(row.attendance_date, 'YYYY-MM-DD').format('DD MMM YYYY')}</Text>
                <Text style={styles.confirmed}>Confirmed</Text>
              </View>)}
      </View>
    </ScrollView>
  </Screen>;
}

function GuestAttendanceTab() {
  return <ScreenPermission screen="guest-attendance"><GuestAttendance /></ScreenPermission>;
}

function ComplaintList(props) {
  return <Screen><ResidentHeader title="Complaints" /><GuestComplaints {...props} guest /></Screen>;
}

function GuestComplaintStack() {
  return <Stack.Navigator screenOptions={{ headerShown: false }}>
    <Stack.Screen name="GuestComplaintList" component={ComplaintList} />
    <Stack.Screen name="ComplaintRequest" options={{ presentation: 'fullScreenModal' }}>
      {props => <GuestComplaints {...props} guest view="form" />}
    </Stack.Screen>
  </Stack.Navigator>;
}

export function GuestNavigator() {
  return <Tab.Navigator screenOptions={{ headerShown: false }} tabBar={props => <MobileTabBar {...props} />}>
    <Tab.Screen name="GuestAttendance" component={GuestAttendanceTab} options={{ title: 'Attendance',
      tabBarIcon: ({ color, size }) => <CalendarCheck color={color} size={size} /> }} />
    <Tab.Screen name="GuestComplaints" component={GuestComplaintStack} options={{ title: 'Complaints',
      tabBarIcon: ({ color, size }) => <MessageSquare color={color} size={size} /> }} />
  </Tab.Navigator>;
}

const styles = StyleSheet.create({
  section: { padding: 16, gap: 12 },
  scroll: { paddingBottom: 24 },
  signOut: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  historyRow: { backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1,
    borderRadius: 12, padding: 14, flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  confirmed: { color: colors.success, fontWeight: '600' },
});
