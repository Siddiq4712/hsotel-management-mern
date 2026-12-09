import { withScreenPermission } from '../../auth/PermissionContext';
import ApplicationDetails from '../../components/student/ApplicationDetails';
import { Text } from "../../components/common/ReferenceDesign";
import React, { useCallback, useRef, useState } from 'react';
import { View, FlatList, ScrollView, Modal, ActivityIndicator, StyleSheet } from 'react-native';
import { AppAlert } from '../../utils/appAlert';
import { useFocusEffect } from '@react-navigation/native';
import { Picker } from '../../components/common/Picker';
import Screen from '../../components/common/Screen';
import Header from '../../components/common/Header';
import Button from '../../components/common/Button';
import Input from '../../components/common/Input';
import RequestDetails, { personName, displayDate } from '../../components/common/RequestDetails';
import WardenRequestCard from '../../components/warden/WardenRequestCard';
import { SearchField } from '../../components/warden/WardenUI';
import { outpassAPI } from '../../api/api';
import colors from '../../theme/colors';

const pendingPreApprovals = pass => (pass?.ApprovalSteps || [])
  .filter(s => ['parent', 'tutor'].includes(s.stage) && s.status === 'pending')
  .map(s => s.stage);

const awaitingConsent = pass => {
  if (pendingPreApprovals(pass).length > 0) return true;
  if (pass?.ApprovalSteps?.length) return false;
  return Boolean(pass.Hostel?.parent_approval_required && pass.ParentDecision?.decision !== 'approved');
};
const canClearLateReturn = pass => pass.status === 'late_return' && !pass.late_return_cleared_at;
const decisionTitles = { approve: 'Approve gate pass', reject: 'Reject gate pass', clear: 'Clear late return' };

function GatePassRequestsScreen({ requestId } = {}) {
  const detailView = requestId != null;
  const RequestCard = detailView ? RequestDetails : WardenRequestCard;
  const [rows, setRows] = useState([]);
  const [status, setStatus] = useState(detailView ? 'all' : 'pending');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [decision, setDecision] = useState(null);
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const request = useRef(0);
  const load = useCallback(async () => {
    const serial = ++request.current;
    setLoading(true);
    try {
      const response = await outpassAPI.getWardenOutpasses({ status });
      if (serial === request.current) setRows(response.data.data || []);
    } catch (error) { if (serial === request.current) AppAlert.alert('Cannot load gate passes', error.message); }
    finally { if (serial === request.current) setLoading(false); }
  }, [status]);
  useFocusEffect(useCallback(() => { load(); return () => { request.current++; }; }, [load]));
  const choose = (row, action) => { setDecision({ row, action }); setRemarks(''); };
  const decide = async () => {
    if (!decision || busy.current) return;
    if (decision.action === 'clear' && remarks.trim().length < 5) {
      return AppAlert.alert('Reason required', 'Enter a clearance reason of at least 5 characters.');
    }
    busy.current = true; setSaving(true);
    try {
      if (decision.action === 'approve') await outpassAPI.approveOutpass(decision.row.id, remarks);
      else if (decision.action === 'reject') await outpassAPI.rejectOutpass(decision.row.id, remarks);
      else await outpassAPI.clearLateReturn(decision.row.id, remarks.trim());
      setDecision(null);
      AppAlert.alert('Gate pass updated', decision.action === 'approve' ? 'Approved. The student can now show the QR pass to security.'
        : decision.action === 'reject' ? 'Request rejected.' : 'Late return cleared.');
      await load();
    } catch (error) { AppAlert.alert('Cannot update gate pass', error.message); }
    finally { busy.current = false; setSaving(false); }
  };
  const clearanceAction = pass => <View>
    {pass.late_return_cleared_at && <Text style={styles.help}>Late return cleared on {displayDate(pass.late_return_cleared_at, true)}</Text>}
    {canClearLateReturn(pass) && <Button permissionAction="approve" disabled={saving} onPress={() => choose(pass, 'clear')}>Clear late return</Button>}
  </View>;
  const query = search.trim().toLowerCase();
  const filtered = rows.filter(row => detailView ? String(row.id) === String(requestId) : `${row.Student?.userName || ''} ${row.Student?.roll_number || ''} ${row.destination || ''}`.toLowerCase().includes(query));
  return <Screen><Header />
    <FlatList style={{ flex: 1 }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"
      refreshing={loading} onRefresh={load} data={filtered} keyExtractor={row => String(row.id)}
      ListHeaderComponent={!detailView && <View style={styles.filters}>
        <Text style={styles.help}>Security records exit and return after warden approval.</Text>
        <SearchField accessibilityLabel="Search gate passes" placeholder="Search gate passes" value={search} onChangeText={setSearch} />
        <Picker accessibilityLabel="Gate pass status" selectedValue={status} onValueChange={setStatus}>
          {['pending', 'all', 'approved', 'rejected', 'outside', 'completed', 'late_return', 'cancelled', 'expired'].map(value => <Picker.Item key={value} value={value} label={value.replace(/_/g, ' ').replace(/^./, first => first.toUpperCase())} />)}
        </Picker>
        <Button variant="ghost" disabled={loading} onPress={load}>Refresh</Button>
      </View>}
      ListEmptyComponent={loading ? <ActivityIndicator color={colors.primary}/> : <Text style={styles.help}>{detailView ? 'This gate pass is unavailable.' : 'No matching gate pass requests.'}</Text>}
      renderItem={({ item }) => detailView ? <ApplicationDetails kind="gatepass" row={item}>
        {item.status === 'late_return' && clearanceAction(item)}
        {item.status === 'pending' && <View style={styles.buttons}>
          <Button permissionAction="approve" disabled={saving || awaitingConsent(item)} onPress={() => choose(item, 'approve')} style={{ flex: 1 }}>Approve</Button>
          <Button permissionAction="approve" variant="danger" disabled={saving} onPress={() => choose(item, 'reject')} style={{ flex: 1 }}>Reject</Button>
        </View>}
      </ApplicationDetails> : <RequestCard detailLayout={detailView} kind="Gate pass" title={item.purpose || 'Gate pass request'} reference={item.id} status={item.status}
        submittedBy={personName(item.Student, item.student_id)} studentMeta={item.Student?.roll_number}
        reviewedBy={personName(item.Approver, item.approved_by)} reviewLabel={item.status === 'rejected' ? 'Rejected by' : 'Approved by'}
        submittedAt={item.createdAt} reviewedAt={item.approved_date} fromDate={item.from_date} toDate={item.to_date} includeTime
        reason={item.purpose} fields={[
          { label: 'Destination', value: item.destination, full: true },
          { label: 'Remarks', value: item.remarks, full: true },
          ...(item.status === 'pending' && awaitingConsent(item) ? [{ label: 'Awaiting approval', value: (pendingPreApprovals(item).join(' & ') || 'parent') }] : []),
          ...(item.exit_time ? [{ label: 'Actual exit', value: displayDate(item.exit_time, true) }] : []),
          ...(item.return_time ? [{ label: 'Actual return', value: displayDate(item.return_time, true) }] : []),
        ]}>
        {item.status === 'late_return' && clearanceAction(item)}
        {item.status === 'pending' && <View style={styles.buttons}>
          <Button permissionAction="approve" disabled={saving || awaitingConsent(item)} onPress={() => choose(item, 'approve')} style={{ flex: 1 }}>Approve</Button>
          <Button permissionAction="approve" variant="danger" disabled={saving} onPress={() => choose(item, 'reject')} style={{ flex: 1 }}>Reject</Button>
        </View>}
      </RequestCard>}
    />
    <Modal visible={Boolean(decision)} transparent animationType="fade" onRequestClose={() => !saving && setDecision(null)}>
      <View style={styles.overlay}><View style={styles.dialog}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.filters}>
        <Text style={styles.title}>{decisionTitles[decision?.action]}</Text>
        <Text style={styles.help}>{decision?.row.Student?.userName} · #{decision?.row.id}</Text>
        <Text style={styles.help}>Purpose of visit · {decision?.row.purpose?.trim() || 'Not recorded'}</Text>
        <Input accessibilityLabel={decision?.action === 'clear' ? 'Clearance reason' : 'Gate pass decision remarks'}
          placeholder={decision?.action === 'clear' ? 'Clearance reason (required)' : 'Remarks (optional)'} multiline
          maxLength={decision?.action === 'clear' ? 1000 : undefined} value={remarks} onChangeText={setRemarks}
          style={{ minHeight: 100, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 12, paddingHorizontal: 14, backgroundColor: colors.card }} />
        <Button permissionAction="approve" variant={decision?.action === 'reject' ? 'danger' : 'primary'} loading={saving}
          disabled={decision?.action === 'clear' && remarks.trim().length < 5} onPress={decide}>Confirm</Button>
        <Button variant="ghost" disabled={saving} onPress={() => setDecision(null)}>Cancel</Button>
      </ScrollView></View></View>
    </Modal>
  </Screen>;
}
const styles = StyleSheet.create({
  content: { padding: 16, paddingBottom: 32 }, filters: { gap: 12, paddingBottom: 16 },
  title: { fontSize: 24, color: colors.primaryDark, fontWeight: '700' },
  help: { fontSize: 14, lineHeight: 21, color: colors.mutedText },
  picker: { backgroundColor: colors.card, borderRadius: 12, borderColor: colors.borderStrong, borderWidth: 1 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  overlay: { flex: 1, backgroundColor: colors.withOpacity(colors.text, 0.5), justifyContent: 'center', padding: 16 },
  dialog: { padding: 20, borderRadius: 20, backgroundColor: colors.card, maxHeight: '85%' },
});

export default withScreenPermission(GatePassRequestsScreen, 'outpass-approvals');
