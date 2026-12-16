import { usePermissions } from '../auth/PermissionContext';
import { ExitMovementScreen } from '../screens/exit/ExitStaff';
import React, { useEffect } from 'react';
import { View } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Home, CheckSquare, FileText, MoreHorizontal, ScanLine } from 'lucide-react-native';
import MobileTabBar from '../components/common/MobileTabBar';
import colors from '../theme/colors';
import WardenDashboardScreen from '../screens/warden/WardenDashboardScreen';
import AttendanceManagementScreen from '../screens/warden/AttendanceManagementScreen';
import GPSAttendanceScreen from '../screens/warden/GPSAttendanceScreen';
import MoreScreen from '../screens/warden/MoreScreen';
import WardenRequestDetailsScreen from '../screens/warden/WardenRequestDetailsScreen';
import RequestsScreen, { requestAliases } from '../screens/warden/RequestsScreen';
import Screen from '../components/common/Screen';
import Header from '../components/common/Header';
import { PageIntro, Segments, EmbeddedHeader } from '../components/common/ReferenceDesign';

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();
function AttendanceFrame(props) {
  const {can} = usePermissions();
  const guardRef = React.useRef(null);
  const [selected, setSelected] = React.useState(props.route.name === 'GPSAttendance' ? 'gps' : 'manual');
  const items = [['manual','Manual','attendance'],['gps','GPS','gps-attendance']]
    .filter(([, ,permission])=>can(permission)).map(([key,title])=>[key,title]);
  const mode = items.some(([key])=>key===selected) ? selected : items[0]?.[0];
  return <Screen><Header /><View style={{padding:16,gap:10}}>
    <PageIntro title="Attendance" />
    {items.length > 1 && <Segments scrollable items={items} value={mode} onChange={value => {
      if (value === mode) return;
      if (guardRef.current) guardRef.current(() => setSelected(value));
      else setSelected(value);
    }}/>}
  </View><EmbeddedHeader value={true}>
    {mode==='manual'&&<AttendanceManagementScreen {...props} guardRef={guardRef} />}
    {mode==='gps'&&<GPSAttendanceScreen {...props} />}
  </EmbeddedHeader></Screen>;
}
// Exit verification gets its own tab: wardens scan checkouts and check-ins many times a day.
function ExitTab() {
  return <Screen><Header /><View style={{paddingHorizontal:16,paddingTop:16}}>
    <PageIntro title="Exit verification" />
  </View><EmbeddedHeader value={true}><ExitMovementScreen /></EmbeddedHeader></Screen>;
}
function AttendanceNavigator() {
  return <Stack.Navigator initialRouteName="AttendanceRecords" screenOptions={{ headerShown: false }}>
    <Stack.Screen name="AttendanceRecords" component={AttendanceFrame} />
    <Stack.Screen name="GPSAttendance" component={AttendanceFrame} />
  </Stack.Navigator>;
}
const tabs = [
  ['Dashboard', 'Overview', WardenDashboardScreen, Home],
  ['Attendance', 'Attendance', AttendanceNavigator, CheckSquare],
  ['Exit', 'Exit', ExitTab, ScanLine, 'outpass-approvals'],
  ['Requests', 'Requests', RequestsScreen, FileText],
  ['More', 'More', MoreScreen, MoreHorizontal],
];
function WardenTabs() {
  const {can} = usePermissions();
  return <Tab.Navigator initialRouteName="Dashboard" tabBar={props => <MobileTabBar {...props} />}
    screenOptions={{ headerShown: false, freezeOnBlur: true, tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.mutedText }}>
    {tabs.filter(([, , , , permission]) => !permission || can(permission)).map(([name, label, component, Icon]) => <Tab.Screen key={name} name={name} component={component}
      options={{ tabBarLabel: label, tabBarIcon: ({ color, size }) => <Icon color={color} size={size} /> }} />)}
  </Tab.Navigator>;
}

function LegacyRequest({ navigation, route }) {
  useEffect(() => { navigation.replace('WardenWorkspace', { screen: 'Requests', params: { kind: requestAliases[route.name], request: Date.now() } }); }, [navigation, route.name]);
  return <View style={{ flex: 1, backgroundColor: colors.background }} />;
}
export default function WardenTabNavigator() {
  return <Stack.Navigator screenOptions={{ headerShown: false }}>
    <Stack.Screen name="WardenWorkspace" component={WardenTabs} />
    <Stack.Screen name="WardenRequestDetails" component={WardenRequestDetailsScreen} />
    {Object.keys(requestAliases).map(name => <Stack.Screen key={name} name={name} component={LegacyRequest} />)}
  </Stack.Navigator>;
}
