import { usePermissions, withScreenPermission } from '../../auth/PermissionContext';
import { SectionTitle, ui } from '../../components/common/ReferenceDesign';
import { AttendanceBreakdown, RoomOccupancyBreakdown } from '../../components/common/DashboardSummary';
import { Text } from "../../components/common/ReferenceDesign";
import QuickActionsRow from '../../components/common/QuickActionsRow';
import Screen from '../../components/common/Screen';
import Button from '../../components/common/Button';
import Card from '../../components/common/Card';
import colors from '../../theme/colors';
import { typography } from '../../theme/typography';
import React, { useState, useCallback, useMemo } from 'react';
import useAfterPaintFocusEffect from '../../hooks/useAfterPaintFocusEffect';
import { ActivityIndicator, View, ScrollView, RefreshControl, StyleSheet } from 'react-native';
import { AppAlert } from '../../utils/appAlert';
import * as Location from 'expo-location';
import { getDashboardResource } from '../../api/api';
import Header from '../../components/common/Header';
import WardenHomeDetails from '../../components/warden/WardenHomeDetails';
import RoomOccupancyDetailsModal from '../../components/warden/RoomOccupancyDetailsModal';
import {
  Users,
  Bed,
  Clock,
  MapPin,
  CheckCircle2,
  DoorOpen, TriangleAlert,
  CalendarCheck, FileText, DollarSign, MessageSquare, QrCode, ChevronRight,
} from 'lucide-react-native';
import moment from 'moment';


// STATIC HOSTEL COORDS (Change these to your hostel's actual location)
const HOSTEL_LAT = 9.1474619;
const HOSTEL_LON = 77.8276993;
const ALLOWED_RADIUS = 50; // meters

const WardenDashboardScreen = ({ navigation }) => {
  const { can } = usePermissions();
  const [stats, setStats] = useState(null);
  const [statsLoadError, setStatsLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [detailRefresh, setDetailRefresh] = useState(0);
  const [isVerifying, setIsVerifying] = useState(false); // GPS Loading state
  const [isVerified, setIsVerified] = useState(false);   // GPS Success state
  const [roomDetailsOpen, setRoomDetailsOpen] = useState(false);

  // --- GPS LOGIC ---
  const calculateDistance = (lat1, lon1, lat2, lon2) => {
    const R = 6371e3; 
    const p1 = (lat1 * Math.PI) / 180;
    const p2 = (lat2 * Math.PI) / 180;
    const dp = ((lat2 - lat1) * Math.PI) / 180;
    const dl = ((lon2 - lon1) * Math.PI) / 180;
    const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
  };

  const handleGPSVerify = async () => {
    setIsVerifying(true);
    try {
      let { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        AppAlert.alert('Permission Denied', 'Please enable location to verify presence.');
        return;
      }

      let location = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });

      const distance = calculateDistance(
        location.coords.latitude,
        location.coords.longitude,
        HOSTEL_LAT,
        HOSTEL_LON
      );

      if (distance <= ALLOWED_RADIUS) {
        setIsVerified(true);
        AppAlert.alert('Success', 'Location verified! You are in the hostel.');
        // Optional: Call API to log warden's daily check-in
      } else {
        setIsVerified(false);
        AppAlert.alert('Out of Range', `You are ${Math.round(distance)}m away from the hostel.`);
      }
    } catch (error) {
      AppAlert.alert('Error', 'Could not fetch location.');
    } finally {
      setIsVerifying(false);
    }
  };

  // --- API LOGIC ---
  const fetchStats = useCallback(async (force = false) => {
    setStatsLoadError(false);
    try {
      const response = await getDashboardResource('/warden/dashboard-stats', {}, { force });
      setStats(response.data.data);
    } catch (error) {
      setStatsLoadError(true);
      console.error('Dashboard fetch error:', error);
    }
  }, []);

  useAfterPaintFocusEffect(useCallback(() => {
    fetchStats();
  }, [fetchStats]));

  const onRefresh = () => {
    setDetailRefresh(value => value + 1);
    setRefreshing(true);
    fetchStats(true).finally(() => setRefreshing(false));
  };

  const actions = useMemo(() => [
    { label: 'Attendance', icon: CalendarCheck, onPress: () => navigation.navigate('Attendance') },
    { label: 'Bills', icon: DollarSign, onPress: () => navigation.navigate('More', { screen: 'Bills', initial: false }) },
    { label: 'Complaints', icon: MessageSquare, color: colors.warning, backgroundColor: colors.warningSoft, onPress: () => navigation.navigate('More', { screen: 'Complaints', initial: false }) },
    { label: 'Gate passes', icon: QrCode, onPress: () => navigation.navigate('Requests', { kind: 'passes', request: Date.now() }) },
    { label: 'GPS Attendance', icon: MapPin, color: colors.accent, backgroundColor: colors.accentSoft, onPress: () => navigation.navigate('Attendance', { screen: 'GPSAttendance', initial: false }) },
    { label: 'Leaves', icon: Clock, onPress: () => navigation.navigate('Requests', { kind: 'leave', request: Date.now() }) },
    { label: 'Reductions', icon: FileText, onPress: () => navigation.navigate('Requests', { kind: 'reductions', request: Date.now() }) },
    { label: 'Rooms', icon: Bed, onPress: () => navigation.navigate('More', { screen: 'Rooms', initial: false }) },
    { label: 'Students', icon: Users, onPress: () => navigation.navigate('More', { screen: 'Students', initial: false }) },
  ], [navigation]);

  const queues = [
    { kind: 'leave', screen: 'leave-approvals', label: 'Leave requests', count: Number(stats?.pendingLeaves || 0) },
    { kind: 'passes', screen: 'outpass-approvals', label: 'Gate passes', count: Number(stats?.outpasses?.pending || 0) },
    { kind: 'complaints', screen: 'complaint-management', label: 'Complaints', count: Number(stats?.pendingComplaints || 0) },
  ];
  const pendingTotal = queues.reduce((total, queue) => total + queue.count, 0);
  const nextQueue = queues.find(queue => queue.count > 0 && can(queue.screen));
  const allClear = Boolean(stats) && pendingTotal === 0;
  const PriorityIcon = allClear ? CheckCircle2 : FileText;
  const priorityTitle = !stats
    ? statsLoadError ? 'Could not load requests' : 'Loading requests…'
    : allClear ? 'No requests need review' : pendingTotal === 1 ? '1 request needs review' : `${pendingTotal} requests need review`;

  return <Screen className="flex-1 bg-background">
    <Header />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[ui.content, styles.content]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} colors={[colors.primary]} />}>
      <View style={styles.intro}>
        <Text accessibilityRole="header" style={styles.title}>Hostel overview</Text>
        <Text style={styles.date}>{moment().format('dddd, D MMMM')}</Text>
      </View>
      <Card style={styles.priority}>
        <View style={styles.priorityHeading}>
          <View style={[styles.priorityIcon, allClear && styles.priorityIconClear]}>
            {!stats && !statsLoadError
              ? <ActivityIndicator size="small" color={colors.primary} />
              : <PriorityIcon size={22} color={allClear ? colors.success : colors.primary} />}
          </View>
          <View style={styles.priorityHeadingText}>
            <Text accessibilityRole="header" style={styles.priorityLabel}>Next priority</Text>
            <Text accessibilityLiveRegion="polite" style={styles.priorityTitle}>{priorityTitle}</Text>
          </View>
        </View>
        {pendingTotal > 0 && (
          <View style={styles.priorityQueues}>
            {queues.map(queue => (
              <View key={queue.kind} style={styles.priorityQueue}>
                <Text style={styles.priorityCount}>{queue.count}</Text>
                <Text style={styles.priorityQueueLabel}>{queue.label}</Text>
              </View>
            ))}
          </View>
        )}
        {nextQueue && (
          <Button style={styles.reviewButton} onPress={() => navigation.navigate('Requests', { kind: nextQueue.kind, request: Date.now() })}>
            <Text style={styles.reviewText}>Review {nextQueue.label.toLowerCase()}</Text>
            <ChevronRight size={18} color={colors.buttonText} />
          </Button>
        )}
        {!stats && statsLoadError && <Button variant="secondary" onPress={() => fetchStats(true)}>Retry</Button>}
      </Card>
      <View style={styles.metrics}>
        {[
          ['Students', stats?.totalStudents, Users],
          ['Free rooms', stats?.availableRooms, DoorOpen],
          ['Pending', stats ? pendingTotal : null, TriangleAlert],
        ].map(([label, value, Icon]) => <Card key={label} style={styles.metric}>
          <Icon size={23} color={colors.highlightStart} />
          <Text adjustsFontSizeToFit minimumFontScale={0.7} numberOfLines={1} style={styles.metricValue}>{value ?? '—'}</Text>
          <Text style={styles.metricLabel}>{label}</Text>
        </Card>)}
      </View>
      <QuickActionsRow actions={actions} />
      <WardenHomeDetails navigation={navigation} refreshToken={detailRefresh} />
      <SectionTitle title="Room occupancy analysis" />
      <Card style={{ gap: 12 }}>
        <RoomOccupancyBreakdown stats={stats} />
        <View style={styles.occupancyTrack}>
          {(stats?.totalRooms ?? 0) > 0 && (
            <>
              <View style={[styles.occupancySegment, { flex: stats?.fullRooms || 0, backgroundColor: colors.primary }]} />
              <View style={[styles.occupancySegment, { flex: stats?.partiallyOccupiedRooms || 0, backgroundColor: colors.warning }]} />
              <View style={[styles.occupancySegment, { flex: stats?.emptyRooms ?? stats?.availableRooms ?? 0, backgroundColor: colors.success }]} />
            </>
          )}
        </View>
        <Text style={ui.small}>
          {stats
            ? `${stats.occupiedRooms ?? 0} of ${stats.totalRooms ?? 0} rooms occupied (${stats.roomOccupancyRate ?? 0}%)${
                stats.roomAnalysis?.summary?.unallottedStudents != null
                  ? ` • ${stats.roomAnalysis.summary.unallottedStudents} unallotted student(s)`
                  : ''
              }`
            : 'Loading room occupancy…'}
        </Text>
        {(stats?.roomAnalysis?.byRoomType || []).slice(0, 3).map((roomType) => (
          <View key={`${roomType.hostelId}-${roomType.roomTypeId}`} style={styles.floorRow}>
            <Text style={styles.floorLabel}>{roomType.roomTypeName} ({roomType.capacity}-bed)</Text>
            <Text style={styles.floorMeta}>
              {roomType.occupiedRooms}/{roomType.totalRooms} occupied ({roomType.emptyRooms} empty)
            </Text>
          </View>
        ))}
        {Boolean(stats) && (
          <Button variant="secondary" onPress={() => setRoomDetailsOpen(true)}>
            <Text style={{ color: colors.primary, fontWeight: '700' }}>View detailed analysis</Text>
            <ChevronRight size={17} color={colors.primary} />
          </Button>
        )}
      </Card>
      <RoomOccupancyDetailsModal
        visible={roomDetailsOpen}
        onClose={() => setRoomDetailsOpen(false)}
        stats={stats}
        navigation={navigation}
      />
      <SectionTitle title="Today's attendance" />
      <Card style={{ gap: 14 }}>
        <AttendanceBreakdown records={stats?.attendanceStatus} />
        <Text style={ui.small}>{stats ? (stats.totalTodayAttendance ?? 0) + ' recorded entries' : 'Loading attendance summary…'}</Text>
      </Card>
      <Card style={{ gap: 14 }}>
        <View style={styles.locationHeading}>
          <View style={styles.locationIcon}><MapPin size={21} color={colors.accent} /></View>
          <View style={{ flex: 1, gap: 4 }}><Text style={ui.sectionTitle}>Your location</Text><Text style={ui.small}>Local check only; does not mark attendance.</Text></View>
        </View>
        <Button onPress={handleGPSVerify} disabled={isVerifying} loading={isVerifying}
          style={isVerified ? { backgroundColor: colors.success } : undefined}>
          {isVerified && <CheckCircle2 size={19} color={colors.card} />}
          <Text style={{ color: colors.card, fontWeight: '700' }}>{isVerified ? 'Location verified' : 'Verify my location'}</Text>
        </Button>
      </Card>
    </ScrollView>
  </Screen>;
};

const styles = StyleSheet.create({
  content: { padding: 20, gap: 12 },
  intro: { gap: 5, marginBottom: 6 },
  title: { color: colors.text, fontSize: typography.pageTitle, lineHeight: 36, fontWeight: '800', letterSpacing: -0.7 },
  date: { color: colors.mutedText, fontSize: 14, lineHeight: 21 },
  metrics: { flexDirection: 'row', gap: 10 },
  metric: { flex: 1, minWidth: 0, padding: 14, gap: 7, borderRadius: 16 },
  metricValue: { color: colors.text, fontSize: 24, lineHeight: 32, fontWeight: '800' },
  metricLabel: { color: colors.mutedText, fontSize: 11 },
  priority: { padding: 16, gap: 14, borderRadius: 18 },
  priorityHeading: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  priorityIcon: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  priorityIconClear: { backgroundColor: colors.successSoft },
  priorityHeadingText: { flex: 1, minWidth: 0, gap: 2 },
  priorityLabel: { color: colors.mutedText, fontSize: 13, fontWeight: '600' },
  priorityTitle: { color: colors.text, fontSize: 19, lineHeight: 26, fontWeight: '800' },
  priorityQueues: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, padding: 6, backgroundColor: colors.surface, borderRadius: 12 },
  priorityQueue: { flexBasis: 80, flexGrow: 1, minWidth: 0, paddingHorizontal: 5, paddingVertical: 6, alignItems: 'center' },
  priorityCount: { color: colors.text, fontSize: 17, fontWeight: '800' },
  priorityQueueLabel: { color: colors.mutedText, fontSize: 12, textAlign: 'center' },
  reviewButton: { gap: 6 },
  reviewText: { color: colors.buttonText, fontSize: 14, fontWeight: '700', flexShrink: 1, textAlign: 'center' },
  locationHeading: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  occupancyTrack: { flexDirection: 'row', height: 8, borderRadius: 4, backgroundColor: colors.surface, overflow: 'hidden', gap: 2 },
  occupancySegment: { height: '100%' },
  floorRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4, borderTopWidth: 1, borderTopColor: colors.border },
  floorLabel: { fontSize: 13, fontWeight: '600', color: colors.text },
  floorMeta: { fontSize: 12, color: colors.mutedText },
  locationIcon: { width: 42, height: 42, borderRadius: 12, backgroundColor: colors.accentSoft, alignItems: 'center', justifyContent: 'center' },
});
export default withScreenPermission(WardenDashboardScreen, 'dashboard');
