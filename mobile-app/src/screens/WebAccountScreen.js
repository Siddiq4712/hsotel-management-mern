import TouchableOpacity from '../components/common/Touchable';
import useConfirmSignOut from '../hooks/useConfirmSignOut';
import QuickActionsRow from '../components/common/QuickActionsRow';
import { Monitor, LogOut, Settings } from 'lucide-react-native';
import { useNavigation } from '@react-navigation/native';
import colors from '../theme/colors';
import React from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { AppAlert } from '../utils/appAlert';
import { Text } from '../components/common/ReferenceDesign';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../hooks/useAuth';
import { API_BASE_URL } from '../api/api';
import { usePermissions } from '../auth/PermissionContext';
import { managementReportRoles } from '../../../shared/managementReports.js';
import { normalizeRole } from '../utils/role';
import { HostelInformationLinks } from './HostelInformationScreen';

export default function WebAccountScreen() {
  const confirmSignOut = useConfirmSignOut();
  const { user } = useAuth();
  const navigation = useNavigation();
  const { can, ready } = usePermissions();
  const role = normalizeRole(user?.role) || 'unassigned';
  const webUrl = process.env.EXPO_PUBLIC_WEB_URL ||
    API_BASE_URL.replace(/:\d+\/api\/?$/, ':3000');

  const openDashboard = async () => {
    try {
      await Linking.openURL(webUrl);
    } catch {
      AppAlert.alert('Could not open dashboard', `Open ${webUrl} in your browser. Make sure the web app is running.`);
    }
  };

  const actions = [
    ...(managementReportRoles.includes(role) && ready ? [
      ...(can('management-reports') ? [{ label: 'Reports', icon: Monitor, onPress: () => navigation.navigate('ManagementReports') }] : []),
      ...(can('room-occupancy') ? [{ label: 'Room occupancy', icon: Monitor, onPress: () => navigation.navigate('ManagementRoomOccupancy') }] : []),
    ] : []),
    ...(['associate_warden','principal','admin','mess'].includes(role)?
      [{ label:'Exit services',icon:Monitor,onPress:()=>navigation.navigate('ExitServices') }]:[]),
    { label: 'Settings', icon: Settings, onPress: () => navigation.navigate('Settings') },
    { label: 'Open web dashboard', icon: Monitor, onPress: openDashboard },
    { label: 'Switch account', icon: LogOut, onPress: confirmSignOut },
  ];

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.card}>
        <Text style={styles.title}>You are signed in</Text>
        <Text style={styles.account}>{user?.username || 'Your account'} · {role}</Text>
        <Text style={styles.description}>
          Use the account actions to open your available tools.
        </Text>
        <QuickActionsRow title="Account actions" actions={actions} style={{ marginVertical: 12 }} />
        <HostelInformationLinks />
        <Text style={styles.hint}>The web app must be running. Sign in again in the browser.</Text>

      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: colors.background },
  card: { padding: 24, borderRadius: 16, backgroundColor: colors.card },
  title: { fontSize: 24, fontWeight: '700', color: colors.text },
  account: { fontSize: 16, color: colors.mutedText, marginTop: 12 },
  description: { fontSize: 16, lineHeight: 24, color: colors.text, marginVertical: 20 },
  primary: { backgroundColor: colors.buttonBackground, borderRadius: 12, padding: 14, alignItems: 'center' },
  primaryText: { color: colors.card, fontWeight: '600', fontSize: 16 },
  hint: { fontSize: 13, lineHeight: 20, color: colors.mutedText, marginTop: 12 },
  secondary: { padding: 14, alignItems: 'center', marginTop: 12 },
  secondaryText: { color: colors.primary, fontWeight: '600', fontSize: 16 },
});
