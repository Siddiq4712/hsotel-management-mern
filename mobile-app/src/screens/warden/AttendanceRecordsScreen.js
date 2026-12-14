import TouchableOpacity from '../../components/common/Touchable';
import useUnsavedChangesGuard from '../../hooks/useUnsavedChangesGuard';
import { markRemaining, roomSections } from '../../utils/roster';
import { withScreenPermission, PermissionTouchable } from '../../auth/PermissionContext';
import { useEmbeddedHeader } from '../../components/common/ReferenceDesign';
import colors from '../../theme/colors';
import { Text } from "../../components/common/ReferenceDesign";
import Screen from '../../components/common/Screen';
import Button from '../../components/common/Button';
import { SearchField, AttendanceSort } from '../../components/warden/WardenUI';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, SectionList, FlatList, ActivityIndicator, StyleSheet } from 'react-native';
import { AppAlert } from '../../utils/appAlert';
import DateTimePicker from '@react-native-community/datetimepicker';
import moment from 'moment';
import { CalendarDays, Check, LockKeyhole, Save, X } from 'lucide-react-native';
import { wardenAPI } from '../../api/api';
import Header from '../../components/common/Header';
import { sortAttendanceStudents } from '../../utils/attendanceSort';

const attendanceOptions = [['P', 'Present'], ['A', 'Absent'], ['OD', 'On duty']];
const emptyRoster = [];
const studentKey = student => String(student.userId ?? student.id);

function AttendanceRecordsScreen({ attendanceAPI = wardenAPI, fixedDate, guardRef }) {
  const [date,setDate]=useState(new Date()),[picker,setPicker]=useState(false),[students,setStudents]=useState([]),[records,setRecords]=useState([]);
  const [search,setSearch]=useState(''),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false);
  const [loadError,setLoadError]=useState(false);
  const [changes,setChanges]=useState({});
  const embedded = useEmbeddedHeader();
  const [initialMarks,setInitialMarks]=useState([]);
  const [attendanceFilter,setAttendanceFilter]=useState('all');
  const [sortBy,setSortBy]=useState('name');
  const attendanceDate = fixedDate || moment(date).format('YYYY-MM-DD');
  const displayDate = moment(attendanceDate, 'YYYY-MM-DD');

  const recordMap = useMemo(() => {
    const map = {};
    for (const row of records) map[Number(row.student_id)] = row;
    return map;
  }, [records]);

  const progress = useMemo(() => {
    let present = 0;
    let absent = 0;
    let onDuty = 0;
    for (const student of students) {
      const id = Number(student.userId ?? student.id);
      const status = changes[id] ?? recordMap[id]?.status;
      if (status === 'P') present += 1;
      else if (status === 'A') absent += 1;
      else if (status === 'OD') onDuty += 1;
    }
    const total = students.length;
    const marked = present + absent + onDuty;
    const left = Math.max(0, total - marked);
    const pct = total > 0 ? Math.min(100, Math.round((marked / total) * 100)) : 0;
    return { total, marked, present, absent, onDuty, left, pct };
  }, [students, changes, recordMap]);

  const unsavedCount = Object.keys(changes).length;
  const changeCountLabel = `${unsavedCount} ${unsavedCount === 1 ? 'change' : 'changes'}`;
  const guard = useUnsavedChangesGuard(unsavedCount > 0, () => setChanges({}), 'Discard ' + changeCountLabel + '?');
  useEffect(() => {
    if (guardRef) guardRef.current = guard;
    return () => { if (guardRef) guardRef.current = null; };
  }, [guardRef, guard]);
  const saveLabel = saving ? 'Saving…' : unsavedCount ? `Save ${changeCountLabel}` : 'All changes saved ✓';

  const sortedStudents = useMemo(() => sortAttendanceStudents(students, sortBy), [students, sortBy]);
  const searchTextByStudent = useMemo(() => new Map(students.map(student => [
    student,
    `${student.userName || student.username || ''} ${student.roll_number || ''} ${student.room_number ?? ''}`.toLowerCase(),
  ])), [students]);
  const searchedStudents = useMemo(() => {
    const query = search.toLowerCase();
    return query ? sortedStudents.filter(student => searchTextByStudent.get(student).includes(query)) : sortedStudents;
  }, [sortedStudents, searchTextByStudent, search]);
  const visibleStudents = useMemo(() => {
    if (loading || loadError) return emptyRoster;
    if (attendanceFilter === 'all') return searchedStudents;
    return searchedStudents.filter(student => {
      const id = student.userId ?? student.id;
      return !initialMarks.includes(String(id)) && !recordMap[Number(id)]?.status;
    });
  }, [loading, loadError, attendanceFilter, searchedStudents, initialMarks, recordMap]);
  const savingRef=useRef(false);
  const load = useCallback(async (discardDraft = false) => {
    setLoading(true);
    setLoadError(false);
    try {
      const [people, attendance] = await Promise.all([
        attendanceAPI.getAttendanceRoster(),
        attendanceAPI.getAttendance({ date: attendanceDate }),
      ]);
      setStudents(people.data.data || []);
      setRecords(attendance.data.data || []);
      setInitialMarks([]);
      if (discardDraft) setChanges({});
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [attendanceAPI, attendanceDate]);
  useEffect(()=>{load();},[load]);

  const refresh = () => {
    if (savingRef.current || loading) return;
    if (!unsavedCount) {
      load();
      return;
    }
    AppAlert.alert('Refresh attendance?', `Refreshing will discard ${changeCountLabel} after the roster loads.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Discard and refresh', style: 'destructive', onPress: () => load(true) },
    ]);
  };

  const chooseDate = (event, value) => {
    setPicker(false);
    if (!value || event.type === 'dismissed' || moment(value).isSame(date, 'day')) return;
    if (savingRef.current || moment(value).isAfter(moment(), 'day')) return;
    guard(() => { setLoading(true); setLoadError(false); setDate(value); });
  };

  const mark=useCallback((student_id,status)=>{
    if(savingRef.current||loading||loadError)return;
    setChanges(current => current[student_id] === status ? current : { ...current, [student_id]: status });
  }, [loading, loadError]);
  const editable = useMemo(() => students.filter(student =>
    !recordMap[Number(student.userId ?? student.id)]?.reduction_request_id
  ), [students, recordMap]);
  const markAll=(status)=>{
    if(savingRef.current||loading||loadError||!editable.length)return;
    setChanges(current => markRemaining(editable, recordMap, current, status));
  };
  const save=async()=>{
    if(savingRef.current||loading||loadError||!unsavedCount)return;
    savingRef.current=true;setSaving(true);
    try{
      const attendanceData=Object.entries(changes).map(([student_id,status])=>({student_id:Number(student_id),status}));
      for(let offset=0;offset<attendanceData.length;offset+=1000){
        await attendanceAPI.bulkMarkAttendance({date:attendanceDate,attendanceData:attendanceData.slice(offset,offset+1000)});
      }
      setChanges({});
      AppAlert.alert('Attendance saved','Your attendance selections have been saved. Approved reductions are unchanged.');
      await load();
    }catch(error){AppAlert.alert('Cannot save attendance',error.message);}
    finally{savingRef.current=false;setSaving(false);}
  };

  const renderStudent = useCallback(({ item, index }) => {
    const id = item.userId ?? item.id;
    const record = recordMap[Number(id)];
    return <View style={{opacity:attendanceFilter === "unmarked" && changes[id] ? 0.7 : 1}}><AttendanceRow
      student={item}
      record={record}
      selectedStatus={changes[id] ?? record?.status}
      isFirst={index === 0}
      isLast={index === visibleStudents.length - 1}
      disabled={saving || loading || loadError}
      onMark={mark}
    /></View>;
  }, [attendanceFilter, recordMap, changes, visibleStudents.length, saving, loading, loadError, mark]);

  const List = sortBy === 'name' ? FlatList : SectionList;
  const sections = useMemo(() => roomSections(visibleStudents), [visibleStudents]);
  return <Screen className="flex-1 bg-background"><Header/>
    <List
      style={{flex:1}}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.listContent}
      ListHeaderComponent={<View style={styles.headerBlock}>
        <View style={styles.topBar}>
          {!embedded ? (
            <View style={styles.standaloneHeading}>
              <Text style={styles.title}>Attendance</Text>
            </View>
          ) : (
            <Button variant="ghost" onPress={refresh} disabled={saving || loading} style={styles.refreshChip}>
              <Text style={styles.refreshText}>{loading ? 'Syncing…' : 'Refresh'}</Text>
            </Button>
          )}
          <TouchableOpacity
            activeOpacity={0.75}
            disabled={Boolean(fixedDate) || saving || loading}
            accessibilityRole={fixedDate ? undefined : 'button'}
            accessibilityLabel={fixedDate ? displayDate.format('dddd, DD MMM YYYY') : 'Choose attendance date'}
            onPress={() => setPicker(true)}
            style={styles.datePill}
          >
            <CalendarDays size={16} color={colors.primary} />
            <View>
              <Text style={styles.dateDay}>{displayDate.format('dddd')}</Text>
              <Text style={styles.dateValue}>{displayDate.format('DD MMM YYYY')}</Text>
            </View>
          </TouchableOpacity>
        </View>

        {loadError && (
          <View style={styles.emptyCard}>
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.empty}>
              Could not load attendance for {displayDate.format('DD MMM YYYY')}. {embedded ? 'Tap Refresh to retry.' : ''}
            </Text>
            {!embedded && <Button variant="ghost" onPress={refresh} disabled={saving}>Refresh</Button>}
          </View>
        )}

        {!loading && !loadError && <View style={styles.progressCard}>
          <View style={styles.progressTopRow}>
            <Text style={styles.progressEyebrow}>SESSION PROGRESS</Text>
            {unsavedCount > 0 ? (
              <View style={styles.unsavedBadge}>
                <View style={styles.unsavedDot} />
                <Text style={styles.unsavedText}>{unsavedCount} unsaved</Text>
              </View>
            ) : (
              <View style={styles.syncedBadge}>
                <Text style={styles.syncedText}>All synced</Text>
              </View>
            )}
          </View>

          <View style={styles.progressCountRow}>
            <Text style={styles.progressBig}>{progress.marked}</Text>
            <Text style={styles.progressTotal}>of {progress.total} marked</Text>
          </View>

          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${progress.pct}%` }]} />
          </View>

          <View style={styles.statsGrid}>
            <View style={styles.statCell}>
              <Text style={[styles.statNumber, { color: colors.presentOnDark }]}>{progress.present}</Text>
              <Text style={styles.statLabel}>Present</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={[styles.statNumber, { color: colors.absentOnDark }]}>{progress.absent}</Text>
              <Text style={styles.statLabel}>Absent</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={[styles.statNumber, { color: colors.dutyOnDark }]}>{progress.onDuty}</Text>
              <Text style={styles.statLabel}>On duty</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={[styles.statNumber, { color: colors.highlightText }]}>{progress.left}</Text>
              <Text style={styles.statLabel}>Left</Text>
            </View>
          </View>
        </View>}

        <View style={{flexDirection:'row',alignItems:'center',gap:6}}>
          <View style={{flex:1}}>
            <SearchField accessibilityLabel="Search attendance" placeholder="Search" value={search} onChangeText={setSearch}/>
          </View>
          <Button variant={attendanceFilter==='unmarked'?'primary':'secondary'}
            accessibilityState={{selected:attendanceFilter==='unmarked'}}
            onPress={()=>{setInitialMarks(Object.keys(changes));setAttendanceFilter(attendanceFilter==='all'?'unmarked':'all');}}>Unmarked</Button>
          <Button variant="ghost" accessibilityLabel="Sort students" onPress={()=>AppAlert.alert('Sort roster','Choose order',[
            {text:'Name',onPress:()=>setSortBy('name')},
            {text:'Room ↑',onPress:()=>setSortBy('room_asc')},
            {text:'Room ↓',onPress:()=>setSortBy('room_desc')},
          ])}>Sort</Button>
        </View>

        <View style={styles.studentsHeader}>
          <Text style={styles.studentsHeading}>Students</Text>
          <Button permissionAction="edit" variant="secondary" disabled={saving || loading || loadError || !editable.length}
            onPress={() => AppAlert.alert('Mark remaining students', 'Saved and pending marks will stay unchanged.', [
              {text:'Present', onPress:()=>markAll('P')}, {text:'Absent', onPress:()=>markAll('A')}, {text:'Cancel',style:'cancel'}
            ])}>Mark remaining</Button>
        </View>

        {loading && <ActivityIndicator color={colors.primary} style={{ marginTop: 4 }} />}
      </View>}
      {...(sortBy === 'name' ? {data:visibleStudents} : {sections, renderSectionHeader: ({section}) =>
        <Text style={{padding:12,backgroundColor:colors.surface,fontWeight:'700'}}>Room {section.key} · {section.data.filter(s => changes[studentKey(s)] || recordMap[studentKey(s)]?.status).length}/{section.data.length} marked</Text>})}
      keyExtractor={studentKey}
      renderItem={renderStudent}
      ListEmptyComponent={!loading && !loadError && (
        <View style={styles.emptyCard}>
          <Text style={styles.empty}>No matching students.</Text>
        </View>
      )}
    />

    <View style={styles.stickyFooter}>
      <Button
        permissionAction="edit"
        accessibilityLabel={saving ? 'Saving attendance' : unsavedCount ? `Save attendance, ${changeCountLabel}` : saveLabel}
        loading={saving}
        disabled={loading || loadError || !unsavedCount}
        onPress={save}
        style={styles.saveBarBtn}
      >
        <View style={styles.saveBarInner}>
          {!saving && <Save size={18} color={colors.buttonText} />}
          <Text style={styles.saveBarText}>{saveLabel}</Text>
        </View>
      </Button>
    </View>

    {picker && <DateTimePicker maximumDate={new Date()} value={date} mode="date" onChange={chooseDate} />}
  </Screen>;
}

const AttendanceRow = React.memo(function AttendanceRow({ student, record, selectedStatus, isFirst, isLast, disabled, onMark }) {
  const id = student.userId ?? student.id;
  const name = student.userName || student.username || 'Student';
  const initials = String(name).trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase() || '?';
  const roomLabel = String(student.room_number ?? '').trim() ? `Room ${student.room_number}` : 'No room';

  return (
    <View style={[
      styles.studentRowCard,
      isFirst && styles.studentRowFirst,
      isLast && styles.studentRowLast,
      !isLast && styles.studentRowDivider,
      record?.reduction_request_id && styles.locked,
    ]}>
      <View style={styles.studentTopRow}>
        <View style={[styles.avatar, selectedStatus === 'P' ? styles.avatarPresent
          : selectedStatus === 'A' ? styles.avatarAbsent : null]}>
          <Text style={[styles.initials, selectedStatus === 'P' ? { color: colors.success }
            : selectedStatus === 'A' ? { color: colors.danger } : null]}>{initials}</Text>
        </View>
        <View style={styles.studentInfo}>
          <Text style={styles.studentName} numberOfLines={1}>{name}</Text>
          {!!student.roll_number && <Text style={styles.studentRoll}>{student.roll_number}</Text>}
        </View>
        <View style={styles.roomBadge}>
          <Text style={styles.roomBadgeText}>{roomLabel}</Text>
        </View>
      </View>

      {record?.reduction_request_id ? (
        <View style={styles.lockedRow}>
          <View style={styles.lockedBadge}>
            <LockKeyhole size={13} color={colors.primary} />
            <Text style={styles.lockedText}>{selectedStatus || '—'} · Locked</Text>
          </View>
          <Text style={styles.lockedDetail}>
            Reduction #{record.reduction_request_id}{record.ReductionRequest?.category ? ' · ' + record.ReductionRequest.category : ''}
          </Text>
        </View>
      ) : (
        <View style={styles.choiceRow}>
          {attendanceOptions.map(([key, label]) => {
            const active = selectedStatus === key;
            const activeStyle = key === 'P'
              ? styles.choicePresentActive
              : key === 'A'
                ? styles.choiceAbsentActive
                : styles.choiceOdActive;
            const activeTextColor = colors.card;

            return (
              <PermissionTouchable
                key={key}
                permissionAction="edit"
                accessibilityRole="radio"
                accessibilityLabel={`${label} for ${name}`}
                accessibilityState={{ checked: active }}
                disabled={disabled}
                onPress={() => onMark(id, key)}
                style={[styles.choiceBtn, active && activeStyle]}
              >
                {active && key === 'P' && <Check size={15} color={colors.card} strokeWidth={3} />}
                {active && key === 'A' && <X size={15} color={colors.card} strokeWidth={3} />}
                <Text style={[styles.choiceBtnText, active && { color: activeTextColor, fontWeight: '700' }]}>
                  {label}
                </Text>
              </PermissionTouchable>
            );
          })}
        </View>
      )}
    </View>
  );
});

const styles=StyleSheet.create({
  listContent: { padding: 16, paddingBottom: 100 },
  headerBlock: { gap: 12, paddingBottom: 12 },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  standaloneHeading: { flex: 1 },
  title: { fontSize: 24, fontWeight: '800', color: colors.primaryDark, letterSpacing: -0.4 },
  refreshChip: { minHeight: 44, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  refreshText: { fontSize: 12, fontWeight: '700', color: colors.primary },
  datePill: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border,
    borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8,
  },
  dateDay: { fontSize: 10, fontWeight: '600', color: colors.mutedText, lineHeight: 13 },
  dateValue: { fontSize: 12, fontWeight: '700', color: colors.primaryDark, lineHeight: 16 },

  progressCard: { boxShadow: '0px 8px 20px rgba(23, 43, 77, 0.18)',
    backgroundColor: colors.primaryDark,
    borderRadius: 18,
    padding: 16,
    gap: 10,
  },
  progressTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  progressEyebrow: { fontSize: 11, fontWeight: '700', letterSpacing: 1, color: colors.withOpacity(colors.card, 0.65) },
  unsavedBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: colors.warningSoft, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4,
  },
  unsavedDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.warning },
  unsavedText: { fontSize: 11, fontWeight: '700', color: colors.warning },
  syncedBadge: {
    backgroundColor: colors.withOpacity(colors.card, 0.12),
    borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4,
  },
  syncedText: { fontSize: 11, fontWeight: '600', color: colors.highlightDescription },
  progressCountRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  progressBig: { fontSize: 28, fontWeight: '800', color: colors.highlightText, lineHeight: 32 },
  progressTotal: { fontSize: 14, fontWeight: '600', color: colors.withOpacity(colors.card, 0.72) },
  progressTrack: { height: 8, borderRadius: 999, backgroundColor: colors.withOpacity(colors.card, 0.16), overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 999, backgroundColor: colors.presentOnDark },
  statsGrid: { flexDirection: 'row', gap: 8, paddingTop: 4 },
  statCell: { flex: 1, gap: 2, paddingVertical: 10, paddingHorizontal: 10, borderRadius: 12, backgroundColor: colors.withOpacity(colors.card, 0.08) },
  statNumber: { fontSize: 20, fontWeight: '800', lineHeight: 22 },
  statLabel: { fontSize: 11, fontWeight: '600', color: colors.withOpacity(colors.card, 0.65) },

  filterPillsRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  filterPill: {
    minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999,
    backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border,
  },
  filterPillActive: {
    backgroundColor: colors.primary, borderColor: colors.primary,
  },
  filterPillText: { fontSize: 12, fontWeight: '700', color: colors.mutedText },
  filterPillTextActive: { color: colors.card },

  studentsHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 4 },
  studentsHeading: { fontSize: 18, fontWeight: '800', color: colors.primaryDark },
  bulkButtons: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  bulkPill: { minHeight: 44, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  bulkPillText: { fontSize: 12, fontWeight: '700' },

  studentRowCard: {
    backgroundColor: colors.card,
    borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.border,
    paddingHorizontal: 14, paddingVertical: 14, gap: 12,
  },
  studentRowFirst: { borderTopWidth: 1, borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  studentRowLast: { borderBottomWidth: 1, borderBottomLeftRadius: 16, borderBottomRightRadius: 16 },
  studentRowDivider: { borderBottomWidth: 1, borderBottomColor: colors.border },
  studentTopRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center',
  },
  avatarPresent: { backgroundColor: colors.successSoft },
  avatarAbsent: { backgroundColor: colors.dangerSoft },
  initials: { fontSize: 13, fontWeight: '800', color: colors.primary },
  studentInfo: { flex: 1, minWidth: 0, gap: 2 },
  studentName: { fontSize: 15, fontWeight: '700', color: colors.primaryDark },
  studentRoll: { fontSize: 12, fontWeight: '500', color: colors.mutedText },
  roomBadge: {
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
    borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4,
  },
  roomBadgeText: { fontSize: 11, fontWeight: '700', color: colors.mutedText },

  choiceRow: { flexDirection: 'row', gap: 8 },
  choiceBtn: {
    flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5,
    borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
    paddingHorizontal: 6,
  },
  choiceBtnText: { fontSize: 13, fontWeight: '600', color: colors.text },
  choicePresentActive: { backgroundColor: colors.success, borderColor: colors.success },
  choiceAbsentActive: { backgroundColor: colors.danger, borderColor: colors.danger },
  choiceOdActive: { backgroundColor: colors.primary, borderColor: colors.primary },

  locked: { backgroundColor: colors.background },
  lockedRow: { gap: 4 },
  lockedBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', borderRadius: 9, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: colors.primarySoft },
  lockedText: { fontSize: 12, fontWeight: '700', color: colors.primary },
  lockedDetail: { fontSize: 12, lineHeight: 18, color: colors.mutedText },
  emptyCard: { backgroundColor: colors.card, borderRadius: 16, borderStyle: 'dashed', borderWidth: 1, borderColor: colors.border, padding: 24 },
  empty: { color: colors.mutedText, textAlign: 'center' },

  stickyFooter: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    paddingHorizontal: 16, paddingVertical: 12,
    backgroundColor: colors.card,
    boxShadow: '0px -4px 16px rgba(23, 43, 77, 0.08)',
  },
  saveBarBtn: { minHeight: 50, borderRadius: 14 },
  saveBarInner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  saveBarText: { fontSize: 15, fontWeight: '700', color: colors.buttonText },
});

export default withScreenPermission(AttendanceRecordsScreen, 'attendance');
export const StaffAttendanceRecords = withScreenPermission(AttendanceRecordsScreen, 'take-attendance');
