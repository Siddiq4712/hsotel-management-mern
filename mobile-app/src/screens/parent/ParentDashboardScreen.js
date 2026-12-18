import NotificationBell from '../../components/common/NotificationBell';
import { HostelInformationLinks } from '../HostelInformationScreen';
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
import useAfterPaintFocusEffect from '../../hooks/useAfterPaintFocusEffect';
import { parentAPI, getDashboardResource } from '../../api/api';
import { useAuth } from '../../hooks/useAuth';
import { Picker } from '../../components/common/Picker';
import { ExitApprovalsList } from '../exit/ExitStaff';
import ParentDailyAttendance from './ParentDailyAttendance';
import { Bell, CalendarCheck, IndianRupee, FileText } from 'lucide-react-native';
import moment from 'moment';

const ParentDashboardScreen = ({ route,navigation }) => {
  const section = route?.params?.section || 'overview';
  const selection = useParentStudent();
  const dashboardRequest = useRef(0);
  const [students, setStudents] = useState([]);
  const [studentsStatus, setStudentsStatus] = useState('loading');
  const { selectedStudentId, setSelectedStudentId } = selection;
  const [dashboardData, setDashboardData] = useState(null);
  const [failedStudentId, setFailedStudentId] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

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

  const refresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([fetchStudents(true), fetchDashboard(true)]);
    } finally {
      setRefreshing(false);
    }
  };

  useAfterPaintFocusEffect(
    useCallback(() => {
      fetchStudents();

    }, [section, fetchStudents])
  );

  useAfterPaintFocusEffect(useCallback(() => {
    if(section==='requests')return;
    fetchDashboard();
    return () => { dashboardRequest.current += 1; };
  }, [section, fetchDashboard]));

  const hasCurrentStudent = dashboardData && String(dashboardData.student?.userId) === String(selectedStudentId);
  const outstandingDues = useMemo(() => dashboardData ? (
    dashboardData.fees.filter(f => f.status !== 'paid').reduce((sum, f) => sum + parseFloat(f.amount), 0) +
    dashboardData.messBills.filter(b => b.status !== 'paid').reduce((sum, b) => sum + parseFloat(b.total_amount), 0)
  ).toFixed(0) : '0', [dashboardData]);
  const attendance = hasCurrentStudent ? dashboardData.attendanceSummary : null;
  const attendancePercent = attendance?.total ? Math.round(attendance.present / attendance.total * 100) : null;

  const studentName = hasCurrentStudent ? dashboardData.student?.userName : students.find(student => String(student.userId) === String(selectedStudentId))?.userName;
  const initials = (studentName || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase();

  const switcher=<View style={{paddingHorizontal:16,paddingVertical:8}}>
    {students.length>1?<Picker accessibilityLabel="Choose linked student" selectedValue={selectedStudentId} onValueChange={setSelectedStudentId}>
      {students.map(s=><Picker.Item key={s.userId} label={[s.userName,s.roll_number].filter(Boolean).join(' · ')} value={s.userId}/>)}
    </Picker>:<Text style={ui.sectionTitle}>{studentName}</Text>}
    {studentsStatus==='error'&&<Button onPress={()=>fetchStudents(true)}>Retry linked students</Button>}
  </View>;
  if(section==='alerts')return <Screen>
    <ReferenceHeader notifications={false} title="Alerts"/>
    {switcher}
    <NotificationBell inline/>
  </Screen>;
  if(section==='requests')return <Screen>
    <ReferenceHeader notifications={false} title="Student requests"/>
    {switcher}
    {selectedStudentId?<ExitApprovalsList key={selectedStudentId} navigation={navigation} initialStudentId={selectedStudentId}/>:<Text>{studentsStatus==='loading'?'Loading…':'No linked student'}</Text>}
  </Screen>;
  return <Screen>
    <ReferenceHeader notifications={false} title={{ attendance: 'Student attendance', alerts: 'Alerts & notices', requests: 'Student requests' }[section] || 'Parent portal'} />
    {switcher}
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[ui.content, styles.content]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.primary} colors={[colors.primary]} />}>
      {section === 'overview' && <HostelInformationLinks />}
      {section==="overview" && studentName && <HighlightCard style={styles.identity}>
        <View style={styles.identityRow}>
          {!!initials && <View style={styles.avatar}><Text style={styles.initials}>{initials}</Text></View>}
          <View style={styles.identityDetails}>
            <Text accessibilityRole="header" style={styles.studentName}>{studentName}</Text>
            {hasCurrentStudent && <Text style={highlightStyles.detail}>{[dashboardData.student?.roll_number, dashboardData.student?.Hostel?.name, dashboardData.room?.room_number && 'Room ' + dashboardData.room.room_number].filter(Boolean).join(' · ')}</Text>}
          </View>
        </View>
      </HighlightCard>}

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
              <Text style={ui.small}>Fees ₹{dashboardData.fees.filter(f=>f.status!=='paid').reduce((n,f)=>n+Number(f.amount),0).toFixed(2)}</Text>
              <Text style={ui.small}>Mess ₹{dashboardData.messBills.filter(f=>f.status!=='paid').reduce((n,f)=>n+Number(f.total_amount),0).toFixed(2)}</Text>
            </View>
            <Text style={[styles.summaryValue, Number(outstandingDues) > 0 && styles.amountDue]}>₹{outstandingDues}</Text>
          </View>
        </Card>}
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
