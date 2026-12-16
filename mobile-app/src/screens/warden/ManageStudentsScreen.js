import { withScreenPermission } from '../../auth/PermissionContext';
import { Segments, Text } from '../../components/common/ReferenceDesign';
import Button from '../../components/common/Button';
import Touchable from '../../components/common/Touchable';
import colors from '../../theme/colors';
import React, { useState, useEffect, useMemo } from 'react';
import { AppAlert } from '../../utils/appAlert';
import { View, FlatList, Modal, ScrollView, StyleSheet, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { X, UserPlus } from 'lucide-react-native';
import { wardenAPI } from '../../api/api';
import ImsProfileDetails from '../../components/common/ImsProfileDetails';
import WardenPage, { ListState, RecordRow, StatTiles } from '../../components/warden/WardenPage';
import { SearchField, StudentIdentity } from '../../components/warden/WardenUI';

const roomOf = student => {
  const allotment = student.tbl_RoomAllotments?.[0];
  return allotment ? { number: allotment.HostelRoom?.room_number, type: allotment.HostelRoom?.RoomType?.name } : null;
};

const ManageStudentsScreen = ({ navigation }) => {
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [year, setYear] = useState('all');
  const [room, setRoom] = useState('all');
  const [selected, setSelected] = useState(null);
  const [ims, setIms] = useState(null);
  const [savingGuardian, setSavingGuardian] = useState(null);

  const fetchStudents = async () => {
    setError('');
    try {
      const response = await wardenAPI.getStudents();
      setStudents(response.data.data || []);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load students.');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { fetchStudents(); }, []);

  const selectedId = selected?.userId ?? selected?.id;
  useEffect(() => {
    if (selectedId == null) return;
    const request = new AbortController();
    wardenAPI.getStudentProfileRecords(selectedId, request.signal)
      .then(({ data }) => { if (!request.signal.aborted) setIms(data.data?.ims ?? null); })
      .catch(() => { if (!request.signal.aborted) setIms(null); });
    return () => request.abort();
  }, [selectedId]);

  const updateGuardian = async relative => {
    setSavingGuardian(relative.id);
    try {
      const { data } = await wardenAPI.setGuardianLoginOverride(selectedId, relative.id, {
        enabled: !relative.loginOverride, phone: relative.phone,
      });
      setIms(profile => ({ ...profile, relatives: profile.relatives.map(contact => contact.id === relative.id
        ? { ...contact, loginOverride: data.data.loginOverride, canOverrideLogin: !contact.approved || data.data.loginOverride }
        : contact
      ) }));
    } catch (err) {
      AppAlert.alert('Could not update parent sign-in', err.response?.data?.message || 'Please try again.');
    } finally {
      setSavingGuardian(null);
    }
  };
  const confirmGuardianUpdate = relative => AppAlert.alert(
    relative.loginOverride ? 'Remove the parent sign-in override?' : 'Allow parent sign-in for this mobile number?',
    relative.phone,
    [{ text: 'Cancel', style: 'cancel' }, {
      text: relative.loginOverride ? 'Remove override' : 'Allow sign-in',
      onPress: () => updateGuardian(relative),
    }]
  );
  const closeProfile = () => { if (savingGuardian === null) { setSelected(null); setIms(null); } };

  const years = useMemo(() => [...new Set(students.map(s => s.enrollment_year).filter(Boolean))].sort((a, b) => String(b).localeCompare(String(a))).slice(0, 3), [students]);
  const unassigned = students.filter(s => !roomOf(s)).length;
  const query = search.trim().toLowerCase();
  const rows = students.filter(s => (year === 'all' || String(s.enrollment_year) === year)
    && (room === 'all' || (room === 'none' ? !roomOf(s) : !!roomOf(s)))
    && (!query || [s.userName, s.roll_number, s.department, roomOf(s)?.number].join(' ').toLowerCase().includes(query)));

  const header = <View style={{ gap: 12, paddingBottom: 4 }}>
    <StatTiles items={[['Students', loading ? '—' : students.length], ['In a room', loading ? '—' : students.length - unassigned, 'success'], ['Waiting for a room', loading ? '—' : unassigned, unassigned ? 'warning' : 'text']]} />
    <SearchField accessibilityLabel="Search students" placeholder="Name, roll number, department or room" value={search} onChangeText={setSearch} />
    {years.length > 1 && <Segments scrollable items={[['all', 'All batches'], ...years.map(y => [String(y), String(y)])]} value={year} onChange={setYear} />}
    <Segments items={[['all', 'Everyone'], ['room', 'In a room'], ['none', 'Waiting']]} value={room} onChange={setRoom} />
    {!loading && !error && <Text style={styles.count}>{rows.length} of {students.length} students</Text>}
  </View>;

  return <WardenPage title="Students" scroll={false}
    action={<Button variant="ghost" accessibilityLabel="Enrol a student" onPress={() => navigation.navigate('EnrollStudent')}><UserPlus size={21} color={colors.primary} /></Button>}>
    <FlatList data={loading || error ? [] : rows} keyExtractor={item => String(item.id)} keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ gap: 10, paddingBottom: 24 }} ListHeaderComponent={header}
      refreshControl={<RefreshControl refreshing={false} onRefresh={fetchStudents} tintColor={colors.primary} />}
      ListEmptyComponent={<ListState loading={loading} error={error} onRetry={fetchStudents} empty
        emptyTitle={students.length ? 'No students match these filters' : 'No students enrolled yet'}
        emptyAction={students.length ? <Button variant="secondary" onPress={() => { setSearch(''); setYear('all'); setRoom('all'); }}>Clear filters</Button> : null} />}
      renderItem={({ item }) => {
        const info = roomOf(item);
        return <RecordRow name={item.userName} onPress={() => setSelected(item)}
          accessibilityLabel={`${item.userName}, ${info ? 'room ' + info.number : 'no room'}`}
          meta={[item.roll_number, item.department, item.enrollment_year].filter(Boolean).join(' · ') || 'No roll number'}
          trailing={<Text style={[styles.room, !info && { color: colors.warning }]}>{info ? `Room ${info.number}` : 'No room'}</Text>} />;
      }} />

    <Modal visible={!!selected} animationType="slide" onRequestClose={closeProfile}>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
        <View style={styles.sheetHead}>
          <Text accessibilityRole="header" style={styles.sheetTitle}>Student profile</Text>
          <Touchable accessibilityRole="button" accessibilityLabel="Close profile" onPress={closeProfile} disabled={savingGuardian !== null} style={styles.close}>
            <X size={22} color={colors.mutedText} />
          </Touchable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
          {selected && <>
            <View style={styles.card}>
              <StudentIdentity name={selected.userName} meta={selected.roll_number || 'No roll number'} />
              <View style={styles.facts}>
                {[['Department', selected.department], ['Batch', selected.enrollment_year],
                  ['Room', roomOf(selected) ? `${roomOf(selected).number}${roomOf(selected).type ? ' · ' + roomOf(selected).type : ''}` : 'Not assigned']]
                  .map(([label, value]) => <View key={label} style={styles.fact}>
                    <Text style={styles.factLabel}>{label}</Text>
                    <Text style={[styles.factValue, label === 'Room' && !roomOf(selected) && { color: colors.warning }]}>{value || '—'}</Text>
                  </View>)}
              </View>
            </View>
            <ImsProfileDetails ims={ims} renderGuardianAction={relative => (
              <Button variant="secondary" permissionAction="edit" disabled={savingGuardian !== null}
                loading={savingGuardian === relative.id} onPress={() => confirmGuardianUpdate(relative)}>
                {relative.loginOverride ? 'Remove sign-in override' : 'Allow parent sign-in'}
              </Button>
            )} />
          </>}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  </WardenPage>;
};

const styles = StyleSheet.create({
  count: { fontSize: 12, color: colors.mutedText },
  room: { fontSize: 13, fontWeight: '700', color: colors.text },
  sheetHead: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 6, minHeight: 60, backgroundColor: colors.card, borderBottomWidth: 1, borderBottomColor: colors.border },
  sheetTitle: { flex: 1, fontSize: 18, fontWeight: '700', color: colors.text },
  close: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  card: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 16, padding: 16, gap: 14 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  fact: { flexBasis: '45%', flexGrow: 1, gap: 2 },
  factLabel: { fontSize: 12, color: colors.mutedText },
  factValue: { fontSize: 14, fontWeight: '600', color: colors.text },
});

export default withScreenPermission(ManageStudentsScreen, 'students');
