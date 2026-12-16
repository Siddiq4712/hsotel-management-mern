import useConfirmSignOut from '../../hooks/useConfirmSignOut';
import { usePermissions, mobileRouteScreens } from '../../auth/PermissionContext';
import { PageIntro, ServiceLink } from '../../components/common/ReferenceDesign';
import { UserPlus, LayoutGrid, Wallet, Users, CalendarDays, DoorOpen, AlertTriangle, Settings, LogOut, KeyRound } from 'lucide-react-native';
import { Text } from "../../components/common/ReferenceDesign";
import React from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import Header from '../../components/common/Header';
import Screen from '../../components/common/Screen';
import Button from '../../components/common/Button';
import { useAuth } from '../../hooks/useAuth';
import { StudentIdentity } from '../../components/warden/WardenUI';
import colors from '../../theme/colors';
import HolidayManagementScreen from './HolidayManagementScreen';
import SuspensionManagementScreen from './SuspensionManagementScreen';
import CreateRoomScreen from './CreateRoomScreen';
import EnrollStudentScreen from './EnrollStudentScreen';
import RoomRequestsScreen from './RoomRequestsScreen';
import ViewLayoutScreen from './ViewLayoutScreen';
import ManageStudentsScreen from './ManageStudentsScreen';
import RoomAllotmentScreen from './RoomAllotmentScreen';
import MessBillManagementScreen from './MessBillManagementScreen';
import ComplaintManagementScreen from './ComplaintManagementScreen';
import MobileAccessScreen from './MobileAccessScreen';

const Stack = createNativeStackNavigator();
const groups = [
  ['People', [
    ['Students', 'Students', 'Search students, rooms and parent contacts', Users],
    ['EnrollStudent', 'Enrol a student', 'Create a hostel account', UserPlus],
    ['Suspensions', 'Suspensions', 'Record and review suspensions', AlertTriangle],
  ]],
  ['Rooms', [
    ['Rooms', 'Room allotment', 'Assign waiting students to rooms', DoorOpen],
    ['ViewLayout', 'Hostel layout', 'Floors and room plan', LayoutGrid],
  ]],
  ['Finance and calendar', [
    ['Bills', 'Mess bills', 'Generate bills and record payments', Wallet],
    ['Holidays', 'Holidays', 'Hostel holiday calendar', CalendarDays],
  ]],
];

function MoreHome({ navigation }) {
  const confirmSignOut = useConfirmSignOut();
  const { can } = usePermissions();
  const { user } = useAuth();
  const allowed = name => (mobileRouteScreens('warden', name) || []).some(id => can(id));
  const mobileAccess = Platform.OS !== 'web' && (can('attendance', 'edit') || can('complaint-management', 'edit'));
  return <Screen><Header /><ScrollView contentContainerStyle={styles.content}>
    <PageIntro title="More" />
    <View style={styles.profile}>
      <StudentIdentity name={user?.userName || user?.name || 'Warden'} meta={user?.hostel?.name || 'Hostel workspace'} />
    </View>
    {groups.map(([title, rows]) => {
      const visible = rows.filter(([name]) => allowed(name));
      return visible.length ? <View key={title} style={styles.group}>
        <Text accessibilityRole="header" style={styles.groupTitle}>{title}</Text>
        {visible.map(([name, label, description, icon]) => <ServiceLink key={name} icon={icon}
          title={label} description={description} onPress={() => navigation.navigate(name)} />)}
      </View> : null;
    })}
    <View style={styles.group}>
      <Text accessibilityRole="header" style={styles.groupTitle}>App</Text>
      {mobileAccess && <ServiceLink icon={KeyRound} title="Mobile access" description="Staff attendance access and guest logins" onPress={() => navigation.navigate('MobileAccess')} />}
      <ServiceLink icon={Settings} title="Settings" description="Text size and app preferences" onPress={() => navigation.navigate('Settings')} />
    </View>
    <Button variant="ghost" onPress={confirmSignOut} style={styles.signOutButton}>
      <LogOut size={18} color={colors.danger} />
      <Text style={styles.signOutText}>Sign out</Text>
    </Button>
  </ScrollView></Screen>;
}
export default function MoreScreen() {
  return <Stack.Navigator initialRouteName="MoreHome" screenOptions={{ headerShown: false }}>
    <Stack.Screen name="MoreHome" component={MoreHome} />
    <Stack.Screen name="Students" component={ManageStudentsScreen} />
    <Stack.Screen name="Rooms" component={RoomAllotmentScreen} />
    <Stack.Screen name="Bills" component={MessBillManagementScreen} />
    <Stack.Screen name="Complaints" component={ComplaintManagementScreen} />
    <Stack.Screen name="Holidays" component={HolidayManagementScreen} />
    <Stack.Screen name="Suspensions" component={SuspensionManagementScreen} />
    <Stack.Screen name="CreateRoom" component={CreateRoomScreen} />
    <Stack.Screen name="EnrollStudent" component={EnrollStudentScreen} />
    <Stack.Screen name="RoomRequests" component={RoomRequestsScreen} />
    <Stack.Screen name="ViewLayout" component={ViewLayoutScreen} />
    {Platform.OS !== 'web' && <Stack.Screen name="MobileAccess" component={MobileAccessScreen} />}
  </Stack.Navigator>;
}
const styles = StyleSheet.create({
  content: { padding: 16, paddingBottom: 32, gap: 16 },
  profile: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 16, padding: 14 },
  group: { gap: 8 },
  groupTitle: { fontSize: 13, fontWeight: '700', color: colors.mutedText, marginLeft: 4 },
  signOutButton: { borderWidth: 1, borderColor: colors.dangerTint, backgroundColor: colors.card, padding: 14 },
  signOutText: { color: colors.danger, fontWeight: '600', marginLeft: 8 },
});
