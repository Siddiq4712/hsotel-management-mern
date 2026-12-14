import useConfirmSignOut from '../../hooks/useConfirmSignOut';
import { usePermissions, mobileRouteScreens } from '../../auth/PermissionContext';
import { PageIntro, ServiceLink } from '../../components/common/ReferenceDesign';
import { UserPlus, ClipboardList, PlusSquare, LayoutGrid, Wallet, MessageSquare, Building2, Users, CalendarDays, DoorOpen, AlertTriangle, Settings, LogOut, KeyRound } from 'lucide-react-native';
import { Text } from "../../components/common/ReferenceDesign";
import React, { useState } from 'react';
import { Platform, ScrollView, StyleSheet } from 'react-native';
import { AppAlert } from '../../utils/appAlert';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import Header from '../../components/common/Header';
import Screen from '../../components/common/Screen';
import Input from '../../components/common/Input';
import Button from '../../components/common/Button';
import { useAuth } from '../../hooks/useAuth';
import { moreSections } from '../../components/common/MoreSectionNav';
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
const sectionIcons = { Bills: Wallet, Complaints: MessageSquare, Students: Users, EnrollStudent: UserPlus, Rooms: DoorOpen, RoomRequests: ClipboardList, Holidays: CalendarDays, Suspensions: AlertTriangle, CreateRoom: PlusSquare, ViewLayout: LayoutGrid };
function MoreHome({ navigation }) {
  const confirmSignOut = useConfirmSignOut();
  const { can } = usePermissions();

  const [search, setSearch] = useState('');
  const matching = moreSections.filter(([name]) => (mobileRouteScreens('warden', name) || []).some(id => can(id))).filter(([, label, description]) => `${label} ${description}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <Screen><Header /><ScrollView contentContainerStyle={styles.content}>
    <PageIntro title="All sections" />
    <Input accessibilityLabel="Search management sections" placeholder="Search sections" value={search} onChangeText={setSearch} style={styles.search} />
    {Object.entries({People:['Students','EnrollStudent','Suspensions'], Rooms:['Rooms','RoomRequests','CreateRoom','ViewLayout'], Finance:['Bills'], Calendar:['Holidays'], Requests:['Complaints']}).map(([title,names]) => {
      const rows = matching.filter(([name]) => names.includes(name));
      return rows.length ? <React.Fragment key={title}>
        <Text style={{fontWeight:'700',color:colors.primaryDark}}>{title}</Text>
        {rows.map(([name, label, description]) => <ServiceLink key={name} icon={sectionIcons[name] || Building2}
      title={label} description={description} onPress={() => navigation.navigate(name)} />)}
      </React.Fragment> : null;
    })}
    <Text style={{fontWeight:'700',color:colors.primaryDark}}>Settings</Text>
    <ServiceLink icon={Settings} title="Settings" description="Adjust the app's text size" onPress={() => navigation.navigate('Settings')} />
    {Platform.OS !== 'web' && (can('attendance', 'edit') || can('complaint-management', 'edit')) &&
      <ServiceLink icon={KeyRound} title="Mobile Access" description="Staff attendance and guest stays" onPress={() => navigation.navigate('MobileAccess')} />}

    {!matching.length && <Text style={styles.description}>No matching sections.</Text>}
    <Button
      variant="ghost"
      onPress={confirmSignOut}
      style={styles.signOutButton}
    >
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
  content: { padding: 16, paddingBottom: 32, gap: 12 },
  search: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 12, padding: 14, minHeight: 48 },
  description: { fontSize: 13, lineHeight: 19, color: colors.mutedText, marginTop: 4 },
  signOutButton: { borderWidth: 1, borderColor: colors.dangerTint, backgroundColor: colors.card, padding: 14, marginTop: 8 },
  signOutText: { color: colors.danger, fontWeight: '600', marginLeft: 8 },
});
