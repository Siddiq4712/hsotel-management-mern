import { withScreenPermission } from '../../auth/PermissionContext';
import Screen from '../../components/common/Screen';
import ReferenceHeader from '../../components/common/ReferenceHeader';
import { SectionTitle, Text, ui } from '../../components/common/ReferenceDesign';
import Button from '../../components/common/Button';
import Card from '../../components/common/Card';
import Touchable from '../../components/common/Touchable';
import colors from '../../theme/colors';
import React, { useState, useCallback, useRef } from 'react';
import { View, ScrollView, ActivityIndicator, StyleSheet } from 'react-native';
import useAfterPaintFocusEffect from '../../hooks/useAfterPaintFocusEffect';
import { getDashboardResource } from '../../api/api';
import { ScanLine, LogOut, KeyRound, Users, ClockAlert, ArrowUpRight, ArrowDownLeft, ClipboardList, ChevronDown, ChevronUp } from 'lucide-react-native';
import { useAuth } from '../../hooks/useAuth';
import moment from 'moment';

// Plain-language labels for outpass states shown in the scan log.
const SCAN_STATUS = {
  outside: { label: 'Exited', color: colors.warning, bg: colors.warningSoft },
  completed: { label: 'Returned', color: colors.success, bg: colors.successSoft },
  late_return: { label: 'Late return', color: colors.danger, bg: colors.dangerSoft },
};
const scanStatus = status => SCAN_STATUS[status]
  || { label: String(status || 'Unknown').replaceAll('_', ' '), color: colors.mutedText, bg: colors.surface };

const VIEWS = [
  { key: 'outside', icon: Users, label: 'Students outside', title: 'Students outside', empty: 'No students are outside right now.' },
  { key: 'overdue', icon: ClockAlert, label: 'Time expired', title: 'Return time expired', empty: 'Nobody is past their return time.' },
  { key: 'exits', icon: ArrowUpRight, label: 'Exits today', title: 'Exits today', empty: 'No exits recorded today.' },
  { key: 'returns', icon: ArrowDownLeft, label: 'Returns today', title: 'Returns today', empty: 'No returns recorded today.' },
];

const fmtTime = value => {
  if (!value) return '—';
  const m = moment(value);
  if (!m.isValid()) return '—';
  return m.format(m.isSame(moment(), 'year') ? 'D MMM, h:mm A' : 'D MMM YYYY, h:mm A');
};
const fmtSpan = (from, to = moment()) => {
  const mins = Math.max(0, moment(to).diff(moment(from), 'minutes'));
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const minutes = mins % 60;
  return [days && `${days}d`, hours && `${hours}h`, minutes && `${minutes}m`].filter(Boolean).join(' ') || '< 1m';
};

function ExpandableRecord({ item, status, expanded, overdue, scan, onPress }) {
  const student = item.Student;
  const Chevron = expanded ? ChevronUp : ChevronDown;
  const returned = Boolean(item.return_time);
  const showDueDate = returned && Boolean(item.to_date);
  return <View style={styles.record}>
    <Touchable accessibilityRole="button" accessibilityState={{ expanded }} onPress={onPress} style={styles.recordButton}>
      <View style={styles.recordHeading}>
        <View style={styles.recordSummary}>
          <View style={styles.who}>
            <Text style={styles.name}>{student?.userName || 'Unknown student'}</Text>
            <Text style={ui.small}>{student?.roll_number || 'No roll number'}</Text>
          </View>
          <View style={[styles.pill, { backgroundColor: status.bg }]}>
            <Text style={[styles.pillText, { color: status.color }]}>{status.label}</Text>
          </View>
        </View>
        <Chevron size={18} color={colors.mutedText} />
      </View>
      <View style={[styles.timeGrid, overdue && styles.overdueTimes]}>
        <RecordTime label="Exited at" value={item.exit_time} />
        <RecordTime label={returned ? 'Returned at' : 'Return due'} value={returned ? item.return_time : item.to_date} overdue={overdue} />
      </View>
    </Touchable>
    {expanded && <View style={styles.recordDetails}>
      <View style={styles.studentDetails}>
        <View style={styles.studentDetail}>
          <Text style={ui.small}>Admission year</Text>
          <Text style={styles.detailValue}>{student?.admission_year ?? '—'}</Text>
        </View>
        <View style={[styles.studentDetail, styles.departmentDetail]}>
          <Text style={ui.small}>Department</Text>
          <Text style={styles.detailValue}>{student?.department_name || '—'}</Text>
        </View>
        <View style={styles.hostelDetail}>
          <Text style={ui.small}>Hostel</Text>
          <Text style={styles.detailValue}>{item.Hostel?.name || '—'}</Text>
        </View>
      </View>
      <VisitDetails destination={item.destination} purpose={item.purpose} />
      {(scan || showDueDate) && <View style={styles.timeGrid}>
        {showDueDate && <RecordTime label="Return due" value={item.to_date} />}
        {scan && <RecordTime label="Scanned at" value={item.updatedAt} />}
      </View>}
    </View>}
  </View>;
}

function RecordTime({ label, value, overdue = false }) {
  return <View style={styles.timeCell}>
    <Text style={ui.small}>{label}</Text>
    <Text style={[styles.detailValue, overdue && styles.dangerText]}>{fmtTime(value)}</Text>
  </View>;
}

function VisitDetails({ destination, purpose }) {
  return <View style={styles.visitDetails}>
    <View style={styles.visitField}>
      <Text style={ui.small}>Destination</Text>
      <Text style={styles.visitValue}>{destination?.trim() || 'Not recorded'}</Text>
    </View>
    <View style={styles.visitField}>
      <Text style={ui.small}>Purpose of visit</Text>
      <Text style={styles.visitValue}>{purpose?.trim() || 'Not recorded'}</Text>
    </View>
  </View>;
}

const ActivityRow = React.memo(function ActivityRow({ item, view, recordKey, expanded, onToggle }) {
  const scan = view === 'scans';
  const overdue = item.status === 'outside' && item.to_date && moment(item.to_date).isBefore(moment());
  const late = item.status === 'late_return' || (item.return_time && item.to_date && moment(item.return_time).isAfter(item.to_date));
  const returning = view === 'returns';
  let status = scanStatus(item.status);
  if (!scan && overdue) status = { ...SCAN_STATUS.late_return, label: `${fmtSpan(item.to_date)} overdue` };
  else if (returning && late) status = SCAN_STATUS.late_return;
  else if (!scan && item.status === 'outside') status = { ...SCAN_STATUS.outside, label: 'Outside' };

  return <ExpandableRecord item={item} status={status} expanded={expanded} overdue={overdue} scan={scan} onPress={() => onToggle(recordKey)} />;
});

function ListFeedback({ loading, error, empty }) {
  if (loading) return <ActivityIndicator accessibilityLabel="Loading gate activity" color={colors.primary} style={styles.feedback} />;
  return <View style={styles.feedback}>
    {error ? <ClockAlert size={22} color={colors.danger} /> : <ClipboardList size={22} color={colors.mutedText} />}
    <Text accessibilityRole={error ? 'alert' : undefined} style={[ui.description, styles.feedbackText]}>
      {error ? 'Gate activity could not be loaded. Tap Refresh to try again.' : empty}
    </Text>
  </View>;
}

const SecurityDashboardScreen = ({ navigation, route }) => {
  const activity = route?.params?.section === 'activity';
  const { logout } = useAuth();
  const loadingRef = useRef(false);
  const loaded = useRef(false);
  const scanSource = useRef(null);
  const [lists, setLists] = useState({ outside: [], overdue: [], exits: [], returns: [] });
  const [view, setView] = useState('outside');
  const [expandedRecord, setExpandedRecord] = useState(null);
  const [recentScans, setRecentScans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const fetchData = useCallback(async (force = false) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    if (!loaded.current || force === true) setLoading(true);
    try {
      const [activityRes, outsideRes, scansRes] = await Promise.all([
        getDashboardResource('/outpass/today-activity', {}, { force }),
        getDashboardResource('/outpass/outside', {}, { force }),
        getDashboardResource('/outpass/recent-scans', {}, { force })
      ]);

      const activities = activityRes.data.data || [];
      const outsideList = outsideRes.data.data || [];

      const todayStart = moment().startOf('day');
      const now = moment();
      setLists({
        outside: outsideList,
        // "Time expired": still outside after their return-by time, longest overdue first.
        overdue: outsideList.filter(o => o.to_date && moment(o.to_date).isBefore(now))
          .sort((a, b) => moment(a.to_date) - moment(b.to_date)),
        exits: activities.filter(a => a.exit_time && moment(a.exit_time).isSameOrAfter(todayStart))
          .sort((a, b) => moment(b.exit_time) - moment(a.exit_time)),
        returns: activities.filter(a => a.return_time && moment(a.return_time).isSameOrAfter(todayStart))
          .sort((a, b) => moment(b.return_time) - moment(a.return_time)),
      });

      if (scanSource.current !== scansRes.data.data) {
        scanSource.current = scansRes.data.data;
        setRecentScans((scansRes.data.data || []).slice(0, 10));
      }
      loaded.current = true;
      setLoadError(false);
    } catch (error) {
      setLoadError(true);
      console.error('Error fetching security dashboard data:', error);
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, []);

  useAfterPaintFocusEffect(
    useCallback(() => {
      fetchData();
    }, [fetchData])
  );

  const openScanner = manual => navigation.navigate('Scan', { screen: 'QRScanner', params: { manual }, pop: true });
  const selectedView = VIEWS.find(option => option.key === view);
  const selectedList = lists[view];
  const showRecords = !loading && !loadError;
  const toggleRecord = useCallback(recordKey => {
    setExpandedRecord(current => current === recordKey ? null : recordKey);
  }, []);

  const renderRecord = (item, recordView) => {
    const recordKey = `${recordView}:${item.id}`;
    return <ActivityRow key={recordKey} item={item} view={recordView} recordKey={recordKey}
      expanded={expandedRecord === recordKey} onToggle={toggleRecord} />;
  };

  return <Screen>
    <ReferenceHeader title={activity ? 'Gate activity' : 'Security console'} notifications={false} actions={<Button variant="ghost" onPress={logout} accessibilityLabel="Log out"><LogOut size={20} color={colors.mutedText} /></Button>} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={ui.content}>
      {/* Each count is a tab: tap it to list the students behind the number. */}
      <View style={styles.stats} accessibilityRole="tablist">
        {VIEWS.map(({ key, label, icon: Icon }) => {
          const count = lists[key].length;
          const active = view === key;
          const alert = showRecords && key === 'overdue' && count > 0;
          const accent = alert ? colors.danger : active ? colors.primary : colors.mutedText;
          return <Touchable key={key} onPress={() => {
            if (key === view) return;
            setView(key);
            setExpandedRecord(null);
          }}
            accessibilityRole="tab" accessibilityState={{ selected: active }} accessibilityLabel={showRecords ? `${label}, ${count}` : label}
            style={[styles.stat, active && styles.statActive, alert && active && styles.statAlertActive]}>
            <View style={styles.statTop}>
              <View style={[styles.statIcon, { backgroundColor: alert ? colors.dangerSoft : active ? colors.card : colors.surface }]}>
                <Icon size={18} color={accent} />
              </View>
              <Text style={[styles.statValue, alert && styles.dangerText]}>{showRecords ? count : '—'}</Text>
            </View>
            <Text style={[styles.statLabel, { color: accent }]}>{label}</Text>
          </Touchable>;
        })}
      </View>

      {!activity && <View style={styles.actions}>
        <Button onPress={() => openScanner(false)} style={styles.scanButton} accessibilityLabel="Scan gate pass QR">
          <ScanLine size={22} color={colors.buttonText} />
          <Text style={styles.scanLabel}>Scan gate pass</Text>
        </Button>
        <Button variant="secondary" onPress={() => openScanner(true)} style={styles.tokenButton}>
          <KeyRound size={18} color={colors.primary} />
          <Text style={styles.tokenLabel}>Enter token manually</Text>
        </Button>
      </View>}

      <Card style={styles.log}>
        <View style={styles.logHeader}>
          <SectionTitle title={selectedView.title} action="Refresh" onPress={() => fetchData(true)} />
        </View>
        <View style={styles.records}>
          {showRecords && selectedList.length > 0
            ? selectedList.map(item => renderRecord(item, view))
            : <ListFeedback loading={loading} error={loadError} empty={selectedView.empty} />}
        </View>
      </Card>

      {activity && <Card style={styles.log}>
        <View style={styles.logHeader}>
          <SectionTitle title="Recent scans" action="Refresh" onPress={() => fetchData(true)} />
        </View>
        <View style={styles.records}>
          {showRecords && recentScans.length > 0
            ? recentScans.map(item => renderRecord(item, 'scans'))
            : <ListFeedback loading={loading} error={loadError} empty="No recent scans recorded." />}
        </View>
      </Card>}
    </ScrollView>
  </Screen>;
};

const styles = StyleSheet.create({
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  stat: { flexBasis: '47%', flexGrow: 1, minWidth: 0, padding: 12, gap: 8, borderRadius: 14, borderWidth: 1.5, borderColor: colors.border, backgroundColor: colors.card, overflow: 'hidden' },
  statActive: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  statAlertActive: { borderColor: colors.danger, backgroundColor: colors.dangerSoft },
  statTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  statIcon: { width: 32, height: 32, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  statValue: { fontSize: 26, fontWeight: '800', color: colors.text, fontVariant: ['tabular-nums'] },
  statLabel: { fontSize: 13, fontWeight: '700' },
  actions: { gap: 10 },
  scanButton: { minHeight: 60, borderRadius: 14, gap: 10 },
  scanLabel: { color: colors.buttonText, fontSize: 16, fontWeight: '700' },
  tokenButton: { minHeight: 50, borderRadius: 14, gap: 8 },
  tokenLabel: { color: colors.primary, fontSize: 14, fontWeight: '600' },
  log: { padding: 0 },
  logHeader: { paddingHorizontal: 14, paddingBottom: 4 },
  records: { borderTopWidth: 1, borderColor: colors.border, borderBottomLeftRadius: 16, borderBottomRightRadius: 16, overflow: 'hidden', backgroundColor: colors.surface, gap: 1 },
  record: { backgroundColor: colors.card },
  recordButton: { minHeight: 48, padding: 14, gap: 8 },
  recordHeading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  recordSummary: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  recordDetails: { paddingHorizontal: 14, paddingBottom: 14, gap: 8 },
  who: { flexGrow: 1, flexBasis: '52%', gap: 2 },
  name: { fontSize: 15, fontWeight: '700', color: colors.text },
  pill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, maxWidth: '100%' },
  pillText: { fontSize: 12, fontWeight: '700' },
  studentDetails: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderColor: colors.border },
  studentDetail: { flexBasis: '33%', minWidth: 90, gap: 2 },
  departmentDetail: { flexGrow: 1, flexBasis: '58%', minWidth: 120 },
  hostelDetail: { flexBasis: '100%', gap: 2 },
  visitDetails: { gap: 8, paddingVertical: 8, borderTopWidth: 1, borderColor: colors.border },
  visitField: { gap: 2 },
  visitValue: { fontSize: 14, fontWeight: '600', color: colors.text },
  timeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, padding: 10, borderRadius: 10, backgroundColor: colors.surface },
  overdueTimes: { backgroundColor: colors.dangerSoft },
  timeCell: { flexGrow: 1, flexBasis: '46%', minWidth: 90, gap: 2 },
  detailValue: { fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  dangerText: { color: colors.danger },
  feedback: { padding: 20, alignItems: 'center', gap: 8, backgroundColor: colors.card },
  feedbackText: { textAlign: 'center' },
});

export default withScreenPermission(SecurityDashboardScreen, 'gate-activity');
