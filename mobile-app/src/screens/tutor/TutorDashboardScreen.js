import { withScreenPermission } from '../../auth/PermissionContext';
import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { AppAlert } from '../../utils/appAlert';
import { useFocusEffect } from '@react-navigation/native';
import { LogOut, Users } from 'lucide-react-native';
import moment from 'moment';
import Screen from '../../components/common/Screen';
import ReferenceHeader from '../../components/common/ReferenceHeader';
import Card from '../../components/common/Card';
import Button from '../../components/common/Button';
import Input from '../../components/common/Input';
import { Text, ui } from '../../components/common/ReferenceDesign';
import { useAuth } from '../../hooks/useAuth';
import { tutorAPI } from '../../api/api';
import colors from '../../theme/colors';

function TutorDashboardScreen() {
  const { logout } = useAuth();
  const [data, setData] = useState({ students: [], outpasses: [], leaves: [], reductions: [] });
  const [loading, setLoading] = useState(true);
  const [decisionModal, setDecisionModal] = useState(null);
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await tutorAPI.getDashboard();
      setData(res.data?.data || { students: [], outpasses: [], leaves: [], reductions: [] });
    } catch (error) {
      AppAlert.alert('Unable to load', error.message || 'Could not load tutor approvals.');
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const items = useMemo(() => {
    const normalize = (entityType, row) => ({
      key: `${entityType}-${row.id}`,
      entityType,
      id: row.id,
      raw: row,
      awaitingTutor: (row.awaiting_stages || []).includes('tutor'),
      title: entityType === 'outpass'
        ? `Gate Pass · ${row.purpose}`
        : entityType === 'leave'
          ? `Leave (${row.leave_type}) · ${row.reason}`
          : `Reduction (${row.category}) · ${row.reason}`,
      period: entityType === 'outpass'
        ? `${moment(row.from_date).format('DD MMM, h:mm A')} → ${moment(row.to_date).format('DD MMM, h:mm A')}`
        : `${moment(row.from_date).format('DD MMM YYYY')} → ${moment(row.to_date).format('DD MMM YYYY')}`,
    });
    return [
      ...data.outpasses.map(r => normalize('outpass', r)),
      ...data.leaves.map(r => normalize('leave', r)),
      ...data.reductions.map(r => normalize('reduction', r)),
    ].sort((a, b) => new Date(b.raw.createdAt) - new Date(a.raw.createdAt));
  }, [data]);

  const pendingItems = useMemo(() => items.filter(i => i.awaitingTutor), [items]);

  const submitDecision = async () => {
    if (!decisionModal || saving) return;
    setSaving(true);
    try {
      await tutorAPI.decideRequest(decisionModal.item.entityType, decisionModal.item.id, {
        decision: decisionModal.decision,
        remarks: remarks.trim() || undefined,
      });
      setDecisionModal(null);
      setRemarks('');
      await load();
    } catch (error) {
      AppAlert.alert('Decision failed', error.message || 'Could not save decision.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen>
      <ReferenceHeader
        title="Tutor Approvals"
        actions={<Button variant="ghost" onPress={logout} accessibilityLabel="Log out"><LogOut size={20} color={colors.mutedText} /></Button>}
      />
      <ScrollView
        contentContainerStyle={ui.content}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={colors.primary} colors={[colors.primary]} />}
      >
        <Card style={styles.summary}>
          <View style={styles.summaryRow}>
            <Users size={20} color={colors.primary} />
            <Text style={styles.summaryText}>
              {data.students.length} assigned hostellers · {pendingItems.length} awaiting your approval
            </Text>
          </View>
        </Card>

        {loading && !items.length ? (
          <ActivityIndicator color={colors.primary} style={{ marginTop: 24 }} />
        ) : pendingItems.length === 0 ? (
          <Card><Text style={ui.description}>No requests currently awaiting your tutor approval.</Text></Card>
        ) : (
          pendingItems.map(item => (
            <Card key={item.key} style={styles.card}>
              <Text style={styles.studentName}>{item.raw.Student?.userName || 'Student'} · {item.raw.Student?.roll_number}</Text>
              <Text style={styles.title}>{item.title}</Text>
              <Text style={ui.small}>{item.period}</Text>
              <View style={styles.actions}>
                <Button permissionAction="approve" onPress={() => { setDecisionModal({ item, decision: 'approved' }); setRemarks(''); }} style={{ flex: 1 }}>
                  Approve
                </Button>
                <Button permissionAction="approve" variant="danger" onPress={() => { setDecisionModal({ item, decision: 'rejected' }); setRemarks(''); }} style={{ flex: 1 }}>
                  Reject
                </Button>
              </View>
            </Card>
          ))
        )}
      </ScrollView>

      <Modal visible={Boolean(decisionModal)} transparent animationType="fade" onRequestClose={() => !saving && setDecisionModal(null)}>
        <View style={styles.overlay}>
          <View style={styles.dialog}>
            <Text style={styles.modalTitle}>
              {decisionModal?.decision === 'approved' ? 'Approve' : 'Reject'} request #{decisionModal?.item.id}
            </Text>
            <Input
              placeholder="Optional remarks..."
              multiline
              value={remarks}
              onChangeText={setRemarks}
              style={{ minHeight: 90, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 12, paddingHorizontal: 12 }}
            />
            <Button
              permissionAction="approve"
              variant={decisionModal?.decision === 'rejected' ? 'danger' : 'primary'}
              loading={saving}
              onPress={submitDecision}
            >
              Confirm {decisionModal?.decision}
            </Button>
            <Button variant="ghost" disabled={saving} onPress={() => setDecisionModal(null)}>Cancel</Button>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  summary: { padding: 16 },
  summaryRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  summaryText: { fontSize: 14, fontWeight: '600', color: colors.text },
  card: { padding: 16, gap: 8 },
  studentName: { fontSize: 12, fontWeight: '700', color: colors.primary },
  title: { fontSize: 15, fontWeight: '700', color: colors.text },
  actions: { flexDirection: 'row', gap: 10, marginTop: 6 },
  overlay: { flex: 1, backgroundColor: colors.withOpacity(colors.text, 0.5), justifyContent: 'center', padding: 16 },
  dialog: { backgroundColor: colors.card, borderRadius: 18, padding: 20, gap: 12 },
  modalTitle: { fontSize: 18, fontWeight: '700', color: colors.text },
});

export default withScreenPermission(TutorDashboardScreen, 'tutor-portal');
