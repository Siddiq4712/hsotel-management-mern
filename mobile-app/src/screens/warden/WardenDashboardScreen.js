import { usePermissions, withScreenPermission } from '../../auth/PermissionContext';
import { SectionTitle, Text, ui } from '../../components/common/ReferenceDesign';
import { AttendanceBreakdown } from '../../components/common/DashboardSummary';
import Screen from '../../components/common/Screen';
import Button from '../../components/common/Button';
import Card from '../../components/common/Card';
import Touchable from '../../components/common/Touchable';
import colors from '../../theme/colors';
import { typography } from '../../theme/typography';
import React, { useState, useCallback } from 'react';
import useAfterPaintFocusEffect from '../../hooks/useAfterPaintFocusEffect';
import { ActivityIndicator, View, ScrollView, RefreshControl, StyleSheet } from 'react-native';
import { getDashboardResource, wardenAPI } from '../../api/api';
import Header from '../../components/common/Header';
import { loadApprovals, needsDecision } from '../exit/ExitStaff';
import { useExitData } from '../exit/ExitUI';
import WardenHomeDetails from '../../components/warden/WardenHomeDetails';
import RoomOccupancyDetailsModal from '../../components/warden/RoomOccupancyDetailsModal';
import { StatTiles } from '../../components/warden/WardenPage';
import { CheckCircle2, ChevronRight, FileText, MessageSquare, BedDouble, ScanLine } from 'lucide-react-native';
import moment from 'moment';

const greeting = () => { const hour = moment().hour(); return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'; };

const WardenDashboardScreen = ({ navigation }) => {
  const { can } = usePermissions();
  const showExits = can('exit-approvals');
  const showRoomRequests = can('room-requests');
  const approvals = useExitData(showExits ? loadApprovals : null);
  const pending = showExits ? (approvals.data?.data || []).filter(needsDecision) : [];
  const [stats, setStats] = useState(null);
  const [statsError, setStatsError] = useState(false);
  const [roomRequests, setRoomRequests] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [detailRefresh, setDetailRefresh] = useState(0);
  const [roomDetailsOpen, setRoomDetailsOpen] = useState(false);

  const fetchStats = useCallback(async (force = false) => {
    setStatsError(false);
    const requests = showRoomRequests
      ? wardenAPI.getRoomRequests({ status: 'pending' }).then(res => setRoomRequests((res.data.data || []).length)).catch(() => setRoomRequests(null))
      : null;
    try {
      const response = await getDashboardResource('/warden/dashboard-stats', {}, { force });
      setStats(response.data.data);
    } catch (error) {
      setStatsError(true);
    }
    await requests;
  }, [showRoomRequests]);

  useAfterPaintFocusEffect(useCallback(() => { fetchStats(); }, [fetchStats]));

  const onRefresh = () => {
    setDetailRefresh(value => value + 1);
    setRefreshing(true);
    Promise.all([fetchStats(true), approvals.refresh()]).finally(() => setRefreshing(false));
  };

  const queues = [
    { kind: 'exit', screen: 'exit-approvals', label: 'Exit requests', icon: FileText, count: approvals.loading ? null : pending.length },
    { kind: 'complaints', screen: 'complaint-management', label: 'Open complaints', icon: MessageSquare, count: stats ? Number(stats.pendingComplaints || 0) : null },
    { kind: 'rooms', screen: 'room-requests', label: 'Room requests', icon: BedDouble, count: roomRequests },
  ].filter(queue => can(queue.screen));
  const loaded = queues.every(queue => queue.count != null);
  const total = queues.reduce((sum, queue) => sum + (queue.count || 0), 0);
  const failed = statsError || (showExits && !!approvals.error);
  const occupancy = stats?.roomOccupancyRate ?? null;

  return <Screen>
    <Header />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} colors={[colors.primary]} />}>
      <View style={styles.intro}>
        <Text style={styles.date}>{moment().format('dddd, D MMMM')}</Text>
        <Text accessibilityRole="header" style={styles.title}>{greeting()}</Text>
      </View>

      <Card style={styles.attention}>
        <View style={styles.attentionHead}>
          <Text accessibilityRole="header" style={styles.attentionTitle}>Needs your attention</Text>
          {!loaded && !failed && <ActivityIndicator size="small" color={colors.primary} />}
        </View>
        {loaded && total === 0 && !failed ? <View style={styles.clear}>
          <CheckCircle2 size={20} color={colors.success} />
          <Text style={styles.clearText}>You’re all caught up. Nothing is waiting for review.</Text>
        </View> : queues.map(({ kind, label, icon: Icon, count }) => {
          const waiting = (count || 0) > 0;
          return <Touchable key={kind} accessibilityRole="button" accessibilityLabel={`${label}: ${count ?? 'loading'} waiting`}
            onPress={() => navigation.navigate('Requests', { kind, request: Date.now() })} style={styles.queue}>
            <View style={[styles.queueIcon, waiting && { backgroundColor: colors.warningSoft }]}><Icon size={18} color={waiting ? colors.warning : colors.mutedText} /></View>
            <Text style={styles.queueLabel}>{label}</Text>
            <Text style={[styles.queueCount, waiting && { color: colors.warning }]}>{count ?? '—'}</Text>
            <ChevronRight size={18} color={colors.mutedText} />
          </Touchable>;
        })}
        {failed && <Button variant="secondary" onPress={onRefresh}>Could not load everything. Retry</Button>}
      </Card>

      <WardenHomeDetails navigation={navigation} refreshToken={detailRefresh} approvals={showExits ? approvals : null} pending={pending}
        between={<>
          {can('outpass-approvals') && <Touchable accessibilityRole="button" accessibilityLabel="Open exit verification to scan checkout or check-in"
            onPress={() => navigation.navigate('Exit')}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 16, backgroundColor: colors.primary }}>
            <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: colors.withOpacity(colors.card, 0.2), alignItems: 'center', justifyContent: 'center' }}>
              <ScanLine size={22} color={colors.card} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ fontSize: 16, fontWeight: '700', color: colors.card }}>Scan checkout or check-in</Text>
              <Text style={{ fontSize: 13, color: colors.card }}>Verify students leaving or returning</Text>
            </View>
            <ChevronRight size={20} color={colors.card} />
          </Touchable>}
          <SectionTitle title="Hostel today" />
          <StatTiles items={[
            ['Students', stats?.totalStudents ?? '—'],
            ['Free rooms', stats?.availableRooms ?? '—', 'success'],
            ['Occupancy', occupancy == null ? '—' : occupancy + '%', 'primary'],
          ]} />
          <Card style={{ gap: 12 }}>
            <Text style={styles.cardTitle}>Today’s attendance</Text>
            <AttendanceBreakdown records={stats?.attendanceStatus} />
            <Text style={ui.small}>{stats ? (stats.totalTodayAttendance ?? 0) + ' entries recorded so far' : 'Loading…'}</Text>
            {can('attendance') && <Button variant="secondary" onPress={() => navigation.navigate('Attendance')}>Take attendance</Button>}
          </Card>
        </>} />

      <SectionTitle title="Rooms" action={stats ? 'Details' : undefined} onPress={() => setRoomDetailsOpen(true)} />
      <Card style={{ gap: 12 }}>
        <View style={styles.track} accessible accessibilityLabel={stats ? `${stats.fullRooms || 0} full, ${stats.partiallyOccupiedRooms || 0} partly filled, ${stats.emptyRooms ?? stats.availableRooms ?? 0} empty rooms` : 'Loading rooms'}>
          {(stats?.totalRooms ?? 0) > 0 && <>
            <View style={{ flex: stats.fullRooms || 0, backgroundColor: colors.primary }} />
            <View style={{ flex: stats.partiallyOccupiedRooms || 0, backgroundColor: colors.warning }} />
            <View style={{ flex: stats.emptyRooms ?? stats.availableRooms ?? 0, backgroundColor: colors.success }} />
          </>}
        </View>
        <View style={styles.legend}>
          {[['Full', stats?.fullRooms, colors.primary], ['Partly filled', stats?.partiallyOccupiedRooms, colors.warning], ['Empty', stats?.emptyRooms ?? stats?.availableRooms, colors.success]]
            .map(([label, value, color]) => <View key={label} style={styles.legendItem}>
              <View style={[styles.dot, { backgroundColor: color }]} /><Text style={ui.small}>{label} {value ?? '—'}</Text>
            </View>)}
        </View>
        {stats?.roomAnalysis?.summary?.unallottedStudents > 0 && can('room-allotment') &&
          <Button variant="secondary" onPress={() => navigation.navigate('More', { screen: 'Rooms', initial: false })}>
            {`Allot rooms to ${stats.roomAnalysis.summary.unallottedStudents} waiting student(s)`}
          </Button>}
      </Card>
      <RoomOccupancyDetailsModal visible={roomDetailsOpen} onClose={() => setRoomDetailsOpen(false)} stats={stats} navigation={navigation} />
    </ScrollView>
  </Screen>;
};

const styles = StyleSheet.create({
  content: { padding: 16, paddingBottom: 32, gap: 12 },
  intro: { gap: 2, marginBottom: 4 },
  title: { color: colors.text, fontSize: typography.pageTitle, lineHeight: 34, fontWeight: '800', letterSpacing: -0.5 },
  date: { color: colors.mutedText, fontSize: 13, fontWeight: '600' },
  attention: { padding: 6, gap: 2 },
  attentionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingTop: 10, paddingBottom: 4 },
  attentionTitle: { fontSize: 16, fontWeight: '800', color: colors.text },
  clear: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  clearText: { flex: 1, color: colors.text, fontSize: 14, lineHeight: 20 },
  queue: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, borderRadius: 12 },
  queueIcon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  queueLabel: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.text },
  queueCount: { fontSize: 17, fontWeight: '800', color: colors.mutedText, minWidth: 24, textAlign: 'right' },
  cardTitle: { fontSize: 14, fontWeight: '700', color: colors.text },
  track: { flexDirection: 'row', height: 10, borderRadius: 5, backgroundColor: colors.surface, overflow: 'hidden', gap: 2 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
export default withScreenPermission(WardenDashboardScreen, 'dashboard');
