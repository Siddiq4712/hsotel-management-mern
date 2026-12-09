import { withScreenPermission } from '../../auth/PermissionContext';
import { useParentStudent } from '../../hooks/useParentStudent';
import Screen from '../../components/common/Screen';
import Button from '../../components/common/Button';
import ReferenceHeader from '../../components/common/ReferenceHeader';
import { SectionTitle, Text, ui } from '../../components/common/ReferenceDesign';
import { AttendanceBreakdown } from '../../components/common/DashboardSummary';
import Card from '../../components/common/Card';
import HighlightCard, { highlightStyles } from '../../components/common/HighlightCard';
import colors from '../../theme/colors';
import React, { useState, useCallback, useMemo, useRef } from 'react';
import { View, ScrollView, RefreshControl, ActivityIndicator, StyleSheet } from 'react-native';
import { AppAlert } from '../../utils/appAlert';
import useAfterPaintFocusEffect from '../../hooks/useAfterPaintFocusEffect';
import { clearDashboardCache, parentAPI, getDashboardResource } from '../../api/api';
import { useAuth } from '../../hooks/useAuth';
import { Picker } from '../../components/common/Picker';
import ParentDailyAttendance from './ParentDailyAttendance';
import ParentRequestCard, { needsParentConsent, parentRequestFields } from './ParentRequestCard';
import ParentRequestHistory from './ParentRequestHistory';
import { Bell, LogOut, CalendarCheck, IndianRupee, FileText } from 'lucide-react-native';
import moment from 'moment';

const ParentDashboardScreen = ({ route }) => {
  const section = route?.params?.section || 'overview';
  const selection = useParentStudent();
  const { logout } = useAuth();
  const dashboardRequest = useRef(0);
  const notificationSource = useRef(null);
  const [students, setStudents] = useState([]);
  const [studentsStatus, setStudentsStatus] = useState('loading');
  const { selectedStudentId, setSelectedStudentId } = selection;
  const [dashboardData, setDashboardData] = useState(null);
  const [failedStudentId, setFailedStudentId] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [alertsStatus, setAlertsStatus] = useState('loading');
  const [consentSaving, setConsentSaving] = useState(null);
  const [requestRevision, setRequestRevision] = useState(0);

  const fetchStudents = useCallback(async (force = false) => {
    try {
      const res = await getDashboardResource('/parent/students', {}, { force });
      const list = res.data.data || [];
      setStudents(list);
      setSelectedStudentId(current => list.some(student => String(student.userId) === String(current)) ? current : (list[0]?.userId ?? null));
      setStudentsStatus('ready');
    } catch (err) {
      console.error(err);
      setStudentsStatus('error');
    }
  }, [setSelectedStudentId]);

  const fetchDashboard = useCallback(async (force = false) => {
    if (section === 'requests') return;
    if (!selectedStudentId) {
      setDashboardData(null);
      return;
    }
    const request = ++dashboardRequest.current;
    setFailedStudentId(null);
    try {
      const params = section === 'alerts' ? {} : { includeAttendanceDays: '1' };
      const res = await getDashboardResource(`/parent/dashboard/${selectedStudentId}`, params, { force });
      if (request === dashboardRequest.current) {
        setDashboardData(res.data.data);
        if (!res.data.data?.student) setFailedStudentId(selectedStudentId);
      }
    } catch (err) {
      console.error(err);
      if (request === dashboardRequest.current) setFailedStudentId(selectedStudentId);
    }
  }, [section, selectedStudentId]);

  const fetchNotifications = useCallback(async (force = false) => {
    try {
      const res = await getDashboardResource('/parent/notifications', {}, { force });
      if (notificationSource.current !== res.data.data) {
        notificationSource.current = res.data.data;
        setNotifications((res.data.data || []).slice(0, 5));
      }
      setAlertsStatus('ready');
    } catch (err) {
      console.error(err);
      setAlertsStatus('error');
    }
  }, []);

  const refresh = async () => {
    setRefreshing(true);
    try {
      if (section === 'requests') setRequestRevision(value => value + 1);
      await Promise.all([fetchStudents(true), fetchDashboard(true), fetchNotifications(true)]);
    } finally {
      setRefreshing(false);
    }
  };

  useAfterPaintFocusEffect(
    useCallback(() => {
      fetchStudents();
      fetchNotifications();
    }, [fetchStudents, fetchNotifications])
  );

  useAfterPaintFocusEffect(useCallback(() => {
    fetchDashboard();
    return () => { dashboardRequest.current += 1; };
  }, [fetchDashboard]));

  const handleMarkRead = async (id) => {
    try {
      await parentAPI.markNotificationRead(id);
      setNotifications(prev => prev.map(n => n.id === id ? { ...n, status: 'read' } : n));
    } catch (err) {
      console.error(err);
    }
  };

  const confirmConsent = (kind, item, decision) => {
    const agreeing = decision === 'approved';
    const summary = parentRequestFields(kind, item).map(([label, value]) => `${label}: ${value}`).join('\n');
    AppAlert.alert(agreeing ? 'Give consent' : 'Decline request', summary, [
      { text: 'Cancel', style: 'cancel' },
      { text: agreeing ? 'Give consent' : 'Decline', onPress: async () => {
        setConsentSaving(`${kind}-${item.id}`);
        try {
          if (kind === 'outpass') await parentAPI.decideOutpass(item.id, decision);
          else if (kind === 'leave') await parentAPI.decideLeave(item.id, decision);
          else await parentAPI.decideReduction(item.id, decision);
          clearDashboardCache();
          if (section === 'requests') setRequestRevision(value => value + 1);
          else await fetchDashboard(true);
        } catch (error) {
          AppAlert.alert('Decision failed', error.message || 'Could not save your decision.');
        } finally {
          setConsentSaving(null);
        }
      } },
    ]);
  };

  const renderConsentActions = (kind, item) => (
    <View style={styles.consentActions}>
      <Button permissionAction="edit" variant="secondary" style={styles.consentBtn} disabled={consentSaving !== null}
        onPress={() => confirmConsent(kind, item, 'declined')}>
        <Text style={styles.declineLabel}>Decline</Text>
      </Button>
      <Button permissionAction="edit" style={styles.consentBtn} loading={consentSaving === `${kind}-${item.id}`} disabled={consentSaving !== null}
        onPress={() => confirmConsent(kind, item, 'approved')}>Give consent</Button>
    </View>
  );

  const hasCurrentStudent = dashboardData && String(dashboardData.student?.userId) === String(selectedStudentId);
  const consentItems = hasCurrentStudent ? [
    ['outpass', dashboardData.outpasses],
    ['leave', dashboardData.leaves],
    ['reduction', dashboardData.dayReductions],
  ].flatMap(([kind, records]) => (records || []).filter(item => needsParentConsent(kind, item)).map(item => ({ kind, item }))) : [];
  const outstandingDues = useMemo(() => dashboardData ? (
    dashboardData.fees.filter(f => f.status !== 'paid').reduce((sum, f) => sum + parseFloat(f.amount), 0) +
    dashboardData.messBills.filter(b => b.status !== 'paid').reduce((sum, b) => sum + parseFloat(b.total_amount), 0)
  ).toFixed(0) : '0', [dashboardData]);
  const attendance = hasCurrentStudent ? dashboardData.attendanceSummary : null;
  const attendancePercent = attendance?.total ? Math.round(attendance.present / attendance.total * 100) : null;
  const unreadCount = notifications.filter(item => item.status === 'unread').length;

  const activePass = hasCurrentStudent ? (dashboardData.outpasses || []).find(pass =>
    pass.status === 'outside' || (pass.status === 'late_return' && pass.exit_time && !pass.return_time)) : null;
  const studentName = hasCurrentStudent ? dashboardData.student?.userName : students.find(student => String(student.userId) === String(selectedStudentId))?.userName;
  const initials = (studentName || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase();

  return <Screen>
    <ReferenceHeader title={{ attendance: 'Student attendance', alerts: 'Alerts & notices', requests: 'Student requests' }[section] || 'Parent portal'} actions={<Button variant="ghost" onPress={logout} accessibilityLabel="Log out"><LogOut size={20} color={colors.mutedText} /></Button>} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[ui.content, styles.content]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.primary} colors={[colors.primary]} />}>
      {studentName && <HighlightCard style={styles.identity}>
        <View style={styles.identityRow}>
          {!!initials && <View style={styles.avatar}><Text style={styles.initials}>{initials}</Text></View>}
          <View style={styles.identityDetails}>
            <Text accessibilityRole="header" style={styles.studentName}>{studentName}</Text>
            {hasCurrentStudent && <Text style={highlightStyles.detail}>{[dashboardData.student?.roll_number, dashboardData.student?.Hostel?.name, dashboardData.room?.room_number && 'Room ' + dashboardData.room.room_number].filter(Boolean).join(' · ')}</Text>}
          </View>
        </View>
        {hasCurrentStudent && section !== 'alerts' && !activePass &&
          <Text style={highlightStyles.detail}>No active outpass</Text>}
      </HighlightCard>}
      {students.length > 1 && <View style={styles.studentPicker}>
        <Text style={styles.pickerLabel}>Switch student</Text>
        <Picker accessibilityLabel="Choose linked student" selectedValue={selectedStudentId} onValueChange={setSelectedStudentId}>
          {students.map(student => <Picker.Item key={student.userId} label={student.userName + ' · ' + (student.roll_number || 'No roll number')} value={student.userId} />)}
        </Picker>
      </View>}
      {section !== 'alerts' && activePass && <ParentRequestCard kind="outpass" item={activePass} title="Active outpass" />}
      {section === 'requests' && selectedStudentId && <ParentRequestHistory
        key={selectedStudentId} studentId={selectedStudentId} revision={requestRevision} renderActions={renderConsentActions} />}
      {section === 'overview' && consentItems.length > 0 && <>
        <SectionTitle title={`Waiting for your consent (${consentItems.length})`} />
        {consentItems.map(({ kind, item }) =>
          <ParentRequestCard key={`${kind}-${item.id}`} kind={kind} item={item}>
            {renderConsentActions(kind, item)}
          </ParentRequestCard>)}
      </>}
      {section !== 'alerts' && hasCurrentStudent && <>
        <Card style={styles.summary}>
          <View style={styles.summaryHeading}>
            <View style={styles.alertIcon}><CalendarCheck size={20} color={colors.primary} /></View>
            <View style={styles.identityDetails}>
              <Text accessibilityRole="header" style={ui.sectionTitle}>Attendance</Text>
              <Text style={ui.small}>{attendance?.total ? `${attendance.total} recorded days` : 'No attendance recorded yet.'}</Text>
            </View>
          </View>
          {attendancePercent !== null && <>
            <View style={styles.inline}>
              <Text style={styles.summaryValue}>{attendancePercent}%</Text>
              <Text style={ui.description}>present</Text>
            </View>
            <View style={styles.attendanceTrack}>
              <View style={[styles.attendanceFill, { width: `${attendancePercent}%` }]} />
            </View>
            <AttendanceBreakdown records={{ P: attendance.present, A: attendance.absent, OD: attendance.od }} />
          </>}
        </Card>
        {section === 'attendance' && <ParentDailyAttendance key={selectedStudentId}
          records={dashboardData.attendanceDays} today={dashboardData.attendanceToday} />}
        {section === 'overview' && <Card style={styles.summary}>
          <View style={styles.summaryHeading}>
            <View style={styles.alertIcon}><IndianRupee size={20} color={colors.primary} /></View>
            <View style={styles.identityDetails}>
              <Text accessibilityRole="header" style={ui.sectionTitle}>Outstanding dues</Text>
              <Text style={ui.small}>Hostel fees and mess bills</Text>
            </View>
            <Text style={[styles.summaryValue, Number(outstandingDues) > 0 && styles.amountDue]}>₹{outstandingDues}</Text>
          </View>
        </Card>}
      </>}
      {section === 'alerts' && <><SectionTitle title={unreadCount ? `Alerts · ${unreadCount} unread` : 'Alerts'} action="Refresh" onPress={() => fetchNotifications(true)} />
      {alertsStatus === 'loading' && <ActivityIndicator accessibilityLabel="Loading alerts" color={colors.primary} />}
      {alertsStatus === 'error' && <Card style={styles.empty}><Text style={ui.description}>Unable to refresh alerts.</Text></Card>}
      {notifications.map(item => <Card key={item.id} style={[styles.alert, item.status === 'unread' && styles.unread]}>
        <View style={styles.alertHeading}>
          <View style={styles.alertIcon}><Bell size={19} color={colors.primary} /></View>
          <View style={{ flex: 1, gap: 5 }}>
            <Text style={styles.cardTitle}>{item.title}</Text>
            <Text style={ui.small}>{moment(item.createdAt).format('DD MMM YYYY, h:mm A')}</Text>
          </View>
          {item.status === 'unread' && <Text style={styles.unreadLabel}>Unread</Text>}
        </View>
        <Text style={ui.description}>{item.message}</Text>
        {item.status === 'unread' && <Button variant="secondary" onPress={() => handleMarkRead(item.id)}>Acknowledge</Button>}
      </Card>)}
      {alertsStatus === 'ready' && notifications.length === 0 &&
        <Card style={styles.empty}><Bell size={22} color={colors.mutedText} /><Text style={ui.description}>No alerts yet.</Text></Card>}
      </>}
      {!hasCurrentStudent && (section !== 'requests' || !selectedStudentId) && (studentsStatus === 'loading' || (selectedStudentId && failedStudentId !== selectedStudentId) ?
        <View style={styles.loading}><ActivityIndicator accessibilityLabel="Loading student details" color={colors.primary} /></View> :
        <Card style={styles.empty}>
          <Text style={ui.description}>{studentsStatus === 'error' ? 'Unable to load linked students.' : selectedStudentId ? 'Unable to load student details.' : 'No students are linked to this account.'}</Text>
          {(selectedStudentId || studentsStatus === 'error') &&
            <Button variant="secondary" onPress={() => studentsStatus === 'error' ? fetchStudents(true) : fetchDashboard(true)}>Retry</Button>}
        </Card>)}
      {section !== 'attendance' && hasCurrentStudent && <>
        <SectionTitle title="Hostel notices" />
        {dashboardData.notices?.length ? dashboardData.notices.slice(0, 3).map(item => <Card key={item.id} style={styles.notice}>
          <View style={styles.noticeDate}>
            <Text style={styles.noticeDay}>{moment(item.createdAt).format('DD')}</Text>
            <Text style={styles.noticeMonth}>{moment(item.createdAt).format('MMM').toUpperCase()}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 7 }}><Text style={styles.cardTitle}>{item.title}</Text><Text style={ui.description}>{item.content}</Text><Text style={ui.small}>Posted {moment(item.createdAt).format('DD MMM YYYY')}</Text></View>
        </Card>) : <Card style={styles.empty}><FileText size={22} color={colors.mutedText} /><Text style={ui.description}>No hostel notices.</Text></Card>}
      </>}
    </ScrollView>
  </Screen>;
};
const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 680, alignSelf: 'center' },
  identity: { padding: 18, gap: 14 },
  identityRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  identityDetails: { flex: 1, minWidth: 0, gap: 5 },
  studentName: { fontSize: 24, lineHeight: 30, fontWeight: '800', color: colors.highlightText },
  avatar: { width: 50, height: 50, borderRadius: 14, backgroundColor: colors.highlightBadge, alignItems: 'center', justifyContent: 'center' },
  initials: { fontSize: 19, fontWeight: '700', color: colors.highlightText },
  studentPicker: { gap: 6 },
  pickerLabel: { fontSize: 12, fontWeight: '600', color: colors.mutedText },
  summary: { padding: 16, gap: 12 },
  summaryHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  summaryValue: { fontSize: 26, fontWeight: '800', fontVariant: ['tabular-nums'], color: colors.text },
  amountDue: { color: colors.warning },
  attendanceTrack: { height: 8, borderRadius: 4, backgroundColor: colors.primarySoft, overflow: 'hidden' },
  attendanceFill: { height: '100%', borderRadius: 4, backgroundColor: colors.primary },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  loading: { minHeight: 100, alignItems: 'center', justifyContent: 'center' },
  alert: { padding: 16, gap: 14 },
  unread: { borderLeftWidth: 3, borderLeftColor: colors.primary },
  alertHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  alertIcon: { width: 38, height: 38, borderRadius: 11, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  cardTitle: { fontSize: 15, lineHeight: 22, fontWeight: '700', color: colors.text },
  unreadLabel: { fontSize: 12, fontWeight: '600', color: colors.primary, backgroundColor: colors.primarySoft, paddingHorizontal: 9, paddingVertical: 5, borderRadius: 8 },
  empty: { padding: 24, alignItems: 'center', gap: 10 },
  notice: { padding: 16, flexDirection: 'row', alignItems: 'flex-start', gap: 14 },
  noticeDate: { width: 50, paddingVertical: 10, borderRadius: 12, backgroundColor: colors.primarySoft, alignItems: 'center', gap: 2 },
  noticeDay: { fontSize: 22, fontWeight: '800', color: colors.primary },
  noticeMonth: { fontSize: 12, fontWeight: '600', color: colors.primary },
  consentActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 6 },
  consentBtn: { flexGrow: 1, minHeight: 46 },
  declineLabel: { fontSize: 14, fontWeight: '600', color: colors.danger },
});
export default withScreenPermission(ParentDashboardScreen, props => props.route?.params?.section === 'alerts' ? 'notifications' : 'parent-portal');
