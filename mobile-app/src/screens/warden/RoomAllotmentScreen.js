import Touchable from '../../components/common/Touchable';
import { withScreenPermission } from '../../auth/PermissionContext';
import { SectionTitle, Text } from '../../components/common/ReferenceDesign';
import Button from '../../components/common/Button';
import ReviewSheet from '../../components/common/ReviewSheet';
import colors from '../../theme/colors';
import React, { useState, useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import { AppAlert, showNotice } from '../../utils/appAlert';
import { Picker } from '../../components/common/Picker';
import { STUDENT_ORDER_OPTIONS, DEPARTMENT_ORDER_OPTIONS } from '../../../../shared/roomAllocationRules.js';
import { wardenAPI } from '../../api/api';
import { CheckCircle, ChevronRight, Home, Sparkles } from 'lucide-react-native';
import WardenPage, { Field, ListState, StatTiles, Steps } from '../../components/warden/WardenPage';
import { SearchField, StudentIdentity } from '../../components/warden/WardenUI';

const RoomAllotmentScreen = () => {
  const [rooms, setRooms] = useState([]);
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  
  // Selection States
  const [selectedRoom, setSelectedRoom] = useState(null);
  const [selectedStudents, setSelectedStudents] = useState([]);
  const [step, setStep] = useState(1); // 1: Room Select, 2: Student Select, 3: Confirm
  const [autoModalVisible, setAutoModalVisible] = useState(false);
  const [autoDeptRule, setAutoDeptRule] = useState('any');
  const [studentOrder, setStudentOrder] = useState('default');
  const [departmentOrder, setDepartmentOrder] = useState('none');
  const [autoFillStrategy, setAutoFillStrategy] = useState('fill_first');
  const [autoRuleEnforcement, setAutoRuleEnforcement] = useState('prefer');
  const [autoPlan, setAutoPlan] = useState(null);
  const [autoBusy, setAutoBusy] = useState(false);

  useEffect(() => {
    loadInitialData();
  }, []);

  const loadInitialData = async () => {
    setLoading(true);
    try {
      const roomRes = await wardenAPI.getAvailableRooms();
      const studentRes = await wardenAPI.getStudents();
      
      const normalizedRooms = (roomRes.data.data || []).map(r => ({
        ...r,
        spacesLeft: r.spacesLeft ?? Math.max(0, (Number(r.RoomType?.capacity) || 0) - (Number(r.occupancy_count) || 0)),
      }));
      setRooms(normalizedRooms.filter(r => r.spacesLeft > 0));
      // Filter only unassigned students
      setStudents((studentRes.data.data || []).filter(s =>
        !s.tbl_RoomAllotments || s.tbl_RoomAllotments.length === 0
      ));
    } catch (e) {
      AppAlert.alert("Could not load rooms", "Pull down to try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleAllotment = async () => {
    setLoading(true);
    let done = 0;
    try {
      for (const studentId of selectedStudents) {
        await wardenAPI.allotRoom({ student_id: studentId, room_id: selectedRoom.id });
        done++;
      }
      showNotice('Rooms allotted', `${done} student${done === 1 ? '' : 's'} in room ${selectedRoom.room_number}`);
      resetFlow();
    } catch (e) {
      const reason = e.response?.data?.message || e.message || 'Please try again.';
      AppAlert.alert('Allotment stopped', done ? `${done} of ${selectedStudents.length} students were allotted before an error: ${reason}` : reason);
      if (done) resetFlow();
    } finally {
      setLoading(false);
      loadInitialData();
    }
  };

  const resetFlow = () => {
    setSelectedRoom(null);
    setSelectedStudents([]);
    setStep(1);
  };

  const changeAllocationOption = setter => value => {
    setter(value);
    setAutoPlan(null);
  };
  const autoAllocationOptions = {
    student_order: studentOrder,
    department_rule: autoDeptRule,
    fill_strategy: autoFillStrategy,
    rule_enforcement: autoRuleEnforcement,
    department_order: departmentOrder,
  };
  const departmentOrderSeed = autoPlan?.policy?.department_order_seed;

  const previewAutoAllot = async () => {
    setAutoBusy(true);
    try {
      const res = await wardenAPI.previewBulkAutoAllot(autoAllocationOptions);
      setAutoPlan(res.data?.data || null);
    } catch (e) {
      AppAlert.alert('Could not preview the plan', e.response?.data?.message || e.message);
    } finally {
      setAutoBusy(false);
    }
  };

  const confirmAutoAllot = async () => {
    setAutoBusy(true);
    try {
      const res = await wardenAPI.applyBulkAutoAllot({
        ...autoAllocationOptions,
        ...(departmentOrder === 'random' ? { department_order_seed: departmentOrderSeed } : {}),
      });
      showNotice('Rooms allotted', res.data?.message || '');
      setAutoModalVisible(false);
      setAutoPlan(null);
      loadInitialData();
    } catch (e) {
      AppAlert.alert('Could not allot rooms', e.response?.data?.message || e.message);
    } finally {
      setAutoBusy(false);
    }
  };

  const toggleStudent = (id) => {
    if (selectedStudents.includes(id)) {
      setSelectedStudents(selectedStudents.filter(sid => sid !== id));
    } else {
      if (selectedStudents.length >= selectedRoom.spacesLeft) {
        AppAlert.alert("Room is full", `Room ${selectedRoom.room_number} has ${selectedRoom.spacesLeft} free bed${selectedRoom.spacesLeft === 1 ? "" : "s"}.`);
        return;
      }
      setSelectedStudents([...selectedStudents, id]);
    }
  };

  const query = search.trim().toLowerCase();
  const waiting = students.filter(s => !query || [s.userName, s.roll_number, s.department].join(' ').toLowerCase().includes(query));
  const chosen = id => selectedStudents.includes(id);
  const footer = step === 1 ? null : <View style={styles.footerRow}>
    <Button variant="secondary" style={{ flex: 1 }} disabled={loading} onPress={() => step === 2 ? resetFlow() : setStep(2)}>{step === 2 ? 'Change room' : 'Back'}</Button>
    {step === 2
      ? <Button style={{ flex: 2 }} disabled={!selectedStudents.length} onPress={() => setStep(3)}>{selectedStudents.length ? `Review ${selectedStudents.length} student${selectedStudents.length === 1 ? '' : 's'}` : 'Choose students'}</Button>
      : <Button style={{ flex: 2 }} permissionAction="create" loading={loading} onPress={handleAllotment}>Confirm allotment</Button>}
  </View>;

  return <WardenPage title="Room allotment" footer={footer} refreshing={false} onRefresh={step === 1 ? loadInitialData : undefined}>
    <Steps steps={['Room', 'Students', 'Confirm']} current={step} />
    {step === 1 && <>
      <StatTiles items={[['Rooms with space', loading ? '—' : rooms.length, 'success'], ['Waiting students', loading ? '—' : students.length, students.length ? 'warning' : 'text']]} />
      {students.length > 0 && <Button variant="secondary" permissionAction="create" onPress={() => { setAutoPlan(null); setAutoModalVisible(true); }}>
        <Sparkles size={18} color={colors.primary} /><Text style={styles.secondaryText}>Allot all {students.length} automatically</Text>
      </Button>}
      <SectionTitle title="Or choose a room" />
      <ListState loading={loading} empty={!rooms.length} emptyTitle="No rooms have free beds" emptyBody="Add rooms or free up beds before allotting.">
        {rooms.map(room => <Touchable key={room.id} accessibilityRole="button" accessibilityLabel={`Room ${room.room_number}, ${room.spacesLeft} free`}
          onPress={() => { setSelectedRoom(room); setSelectedStudents([]); setSearch(''); setStep(2); }} style={styles.room}>
          <View style={styles.roomIcon}><Home size={20} color={colors.success} /></View>
          <View style={{ flex: 1 }}>
            <Text style={styles.roomTitle}>Room {room.room_number}</Text>
            <Text style={styles.meta}>{[room.RoomType?.name, room.floor != null && `Floor ${room.floor}`].filter(Boolean).join(' · ')}</Text>
          </View>
          <Text style={styles.free}>{room.spacesLeft} free</Text>
          <ChevronRight size={18} color={colors.mutedText} />
        </Touchable>)}
      </ListState>
    </>}
    {step === 2 && selectedRoom && <>
      <View style={styles.banner}>
        <View style={{ flex: 1 }}><Text style={styles.roomTitle}>Room {selectedRoom.room_number}</Text><Text style={styles.meta}>{selectedRoom.RoomType?.name}</Text></View>
        <Text accessibilityLiveRegion="polite" style={styles.counter}>{selectedStudents.length}/{selectedRoom.spacesLeft} beds</Text>
      </View>
      <SearchField accessibilityLabel="Search waiting students" placeholder="Search waiting students" value={search} onChangeText={setSearch} />
      <ListState empty={!waiting.length} emptyTitle={students.length ? 'No students match' : 'No students are waiting for a room'}>
        {waiting.map(student => <Touchable key={student.id} accessibilityRole="checkbox" accessibilityState={{ checked: chosen(student.id) }}
          onPress={() => toggleStudent(student.id)} style={[styles.pick, chosen(student.id) && styles.picked]}>
          <StudentIdentity name={student.userName} meta={[student.roll_number, student.department].filter(Boolean).join(' · ')} style={{ flex: 1 }} />
          {chosen(student.id) ? <CheckCircle size={22} color={colors.primary} /> : <View style={styles.box} />}
        </Touchable>)}
      </ListState>
    </>}
    {step === 3 && selectedRoom && <View style={styles.summary}>
      <Text style={styles.meta}>Allot to</Text>
      <Text style={styles.summaryTitle}>Room {selectedRoom.room_number}</Text>
      <Text style={styles.meta}>{[selectedRoom.RoomType?.name, selectedRoom.floor != null && `Floor ${selectedRoom.floor}`].filter(Boolean).join(' · ')}</Text>
      <View style={{ gap: 8, marginTop: 8 }}>
        {selectedStudents.map(id => {
          const student = students.find(s => s.id === id);
          return <StudentIdentity key={id} name={student?.userName} meta={student?.roll_number} />;
        })}
      </View>
    </View>}

    <ReviewSheet visible={autoModalVisible} busy={autoBusy} title="Automatic allotment" onClose={() => setAutoModalVisible(false)}
      description={`Plan rooms for ${students.length} waiting student${students.length === 1 ? '' : 's'}. Nothing changes until you confirm.`}>
      {[['Student order', studentOrder, setStudentOrder, STUDENT_ORDER_OPTIONS],
        ['Department order', departmentOrder, setDepartmentOrder, DEPARTMENT_ORDER_OPTIONS],
        ['Room-sharing rule', autoDeptRule, setAutoDeptRule, [{ label: 'Any department', value: 'any' }, { label: 'Different departments per room', value: 'different_departments' }, { label: 'Same department per room', value: 'same_department' }]],
        ['Fill strategy', autoFillStrategy, setAutoFillStrategy, [{ label: 'Fill partly filled rooms first', value: 'fill_first' }, { label: 'Spread evenly', value: 'spread_even' }, { label: 'In room order', value: 'sequential' }]],
        ['If the rule cannot be met', autoRuleEnforcement, setAutoRuleEnforcement, [{ label: 'Prefer the rule, fall back when full', value: 'prefer' }, { label: 'Strict: leave the student waiting', value: 'strict' }]],
      ].map(([label, value, setter, options]) => <Field key={label} label={label} required={false}>
        <Picker accessibilityLabel={label} selectedValue={value} enabled={!autoBusy} onValueChange={changeAllocationOption(setter)}>
          {options.map(option => <Picker.Item key={option.value} label={option.label} value={option.value} />)}
        </Picker>
      </Field>)}
      <Button variant="secondary" loading={autoBusy && !autoPlan} disabled={autoBusy} onPress={previewAutoAllot}>Preview plan</Button>
      {autoPlan && <View style={{ gap: 8 }}>
        <Text style={styles.roomTitle}>{autoPlan.summary?.assignedCount || 0} of {autoPlan.summary?.totalStudents || 0} students placed</Text>
        {(autoPlan.assignments || []).map(a => <View key={a.student_id} style={styles.planRow}>
          <StudentIdentity name={a.userName} meta={a.department || 'No department'} style={{ flex: 1 }} />
          <Text style={styles.free}>Room {a.room_number}</Text>
        </View>)}
        {(autoPlan.unassigned || []).map(u => <View key={u.student_id} style={[styles.planRow, { backgroundColor: colors.warningSoft }]}>
          <StudentIdentity name={u.userName} meta={u.reason} style={{ flex: 1 }} />
        </View>)}
        {(autoPlan.assignments?.length || 0) > 0 && <Button permissionAction="create" loading={autoBusy} disabled={autoBusy || (departmentOrder === 'random' && !departmentOrderSeed)} onPress={confirmAutoAllot}>
          {`Allot ${autoPlan.assignments.length} student${autoPlan.assignments.length === 1 ? '' : 's'}`}
        </Button>}
      </View>}
    </ReviewSheet>
  </WardenPage>;
};

const styles = StyleSheet.create({
  footerRow: { flexDirection: 'row', gap: 10 },
  secondaryText: { color: colors.primary, fontWeight: '600' },
  room: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: 14 },
  roomIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.successSoft, alignItems: 'center', justifyContent: 'center' },
  roomTitle: { fontSize: 15, fontWeight: '700', color: colors.text },
  meta: { fontSize: 12, color: colors.mutedText },
  free: { fontSize: 13, fontWeight: '700', color: colors.success },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.primarySoft, borderRadius: 14, padding: 14 },
  counter: { fontSize: 16, fontWeight: '800', color: colors.primary },
  pick: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 14, paddingHorizontal: 14 },
  picked: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: colors.borderStrong },
  summary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 16, padding: 18, gap: 2 },
  summaryTitle: { fontSize: 24, fontWeight: '800', color: colors.text },
  planRow: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.surface, borderRadius: 12, padding: 10 },
});

export default withScreenPermission(RoomAllotmentScreen, 'room-allotment');
