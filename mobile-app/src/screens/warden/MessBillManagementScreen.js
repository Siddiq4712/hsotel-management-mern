import { withScreenPermission } from '../../auth/PermissionContext';
import { Segments, Text } from '../../components/common/ReferenceDesign';
import Button from '../../components/common/Button';
import ReviewSheet from '../../components/common/ReviewSheet';
import Touchable from '../../components/common/Touchable';
import React, { useState, useEffect, useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import { ChevronLeft, ChevronRight, ReceiptText } from 'lucide-react-native';
import moment from 'moment';
import { AppAlert, showNotice } from '../../utils/appAlert';
import { wardenAPI } from '../../api/api';
import { nextCalendarMonth } from '../../utils/calendarMonth';
import WardenPage, { ListState, RecordRow, StatTiles } from '../../components/warden/WardenPage';
import { InfoNote, SearchField } from '../../components/warden/WardenUI';
import colors from '../../theme/colors';

const rupees = value => '₹' + Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

const MessBillManagementScreen = () => {
  const [month, setMonth] = useState(moment().startOf('month'));
  const [bills, setBills] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('pending');
  const [search, setSearch] = useState('');
  const [generateOpen, setGenerateOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const fetchBills = useCallback(async () => {
    setError('');
    setLoading(true);
    try {
      const res = await wardenAPI.getMessBills({ month: month.month() + 1, year: month.year() });
      setBills(res.data.data.bills || []);
      setSummary(res.data.data);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load bills.');
    } finally {
      setLoading(false);
    }
  }, [month]);
  useEffect(() => { fetchBills(); }, [fetchBills]);

  const label = month.format('MMMM YYYY');
  const generate = () => AppAlert.alert(`Generate bills for ${label}?`, 'Students without a bill this month get one, priced by the mess billing policy, and an email. Existing bills are kept.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Generate', onPress: async () => {
      setBusy(true);
      try {
        const res = await wardenAPI.generateMessBills({ month: month.month() + 1, year: month.year() });
        showNotice('Bills generated', res.data?.message || label);
        setGenerateOpen(false);
        fetchBills();
      } catch (err) {
        AppAlert.alert('Could not generate bills', err.response?.data?.message || err.message);
      } finally {
        setBusy(false);
      }
    } },
  ]);
  const markPaid = bill => AppAlert.alert('Record this payment?', `${bill.MessBillStudent?.userName}: ${rupees(bill.amount)} for ${label}.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Mark as paid', onPress: async () => {
      try {
        await wardenAPI.updateMessBillStatus(bill.id, { status: 'paid' });
        showNotice('Payment recorded', bill.MessBillStudent?.userName || '');
        fetchBills();
      } catch (err) {
        AppAlert.alert('Could not record the payment', err.response?.data?.message || err.message);
      }
    } },
  ]);

  const query = search.trim().toLowerCase();
  const rows = bills.filter(bill => (filter === 'all' || (filter === 'paid' ? bill.status === 'paid' : bill.status !== 'paid'))
    && (!query || [bill.MessBillStudent?.userName, bill.MessBillStudent?.roll_number].join(' ').toLowerCase().includes(query)));
  const unpaid = bills.filter(bill => bill.status !== 'paid').length;

  return <WardenPage title="Mess bills" refreshing={false} onRefresh={fetchBills}>
    <View style={styles.month}>
      <Touchable accessibilityRole="button" accessibilityLabel="Previous month" onPress={() => setMonth(m => nextCalendarMonth(m, -1, moment()))} style={styles.arrow}>
        <ChevronLeft size={22} color={colors.primary} />
      </Touchable>
      <Text accessibilityRole="header" style={styles.monthLabel}>{label}</Text>
      <Touchable accessibilityRole="button" accessibilityLabel="Next month" disabled={month.isSame(moment(), 'month')}
        onPress={() => setMonth(m => nextCalendarMonth(m, 1, moment()))} style={[styles.arrow, month.isSame(moment(), 'month') && { opacity: 0.35 }]}>
        <ChevronRight size={22} color={colors.primary} />
      </Touchable>
    </View>
    <StatTiles items={[
      ['Billed', summary ? rupees(summary.totalAmount) : '—'],
      ['Collected', summary ? rupees(summary.paidAmount) : '—', 'success'],
      ['Outstanding', summary ? rupees(summary.pendingAmount) : '—', summary?.pendingAmount ? 'warning' : 'text'],
    ]} />
    {!loading && !error && bills.length === 0
      ? <ListState empty emptyTitle={`No bills for ${label}`} emptyBody="Generate bills once mess attendance for the month is complete."
        emptyAction={<Button permissionAction="generate" onPress={() => setGenerateOpen(true)}>Generate bills</Button>} />
      : <>
        <Segments items={[['pending', `Unpaid · ${unpaid}`], ['paid', 'Paid'], ['all', 'All']]} value={filter} onChange={setFilter} />
        <SearchField accessibilityLabel="Search bills" placeholder="Search by student or roll number" value={search} onChangeText={setSearch} />
        <ListState loading={loading} error={error} onRetry={fetchBills} empty={!rows.length}
          emptyTitle={filter === 'pending' && !query ? 'Every bill is paid' : 'No bills match'}>
          {rows.map(bill => <RecordRow key={bill.id} name={bill.MessBillStudent?.userName} status={bill.status} statusDomain="bill"
            meta={`${rupees(bill.amount)} · due ${moment(bill.due_date).format('D MMM')}`}>
            {bill.status !== 'paid' && <Button variant="secondary" permissionAction="edit" onPress={() => markPaid(bill)}>Mark as paid</Button>}
          </RecordRow>)}
        </ListState>
        <Button variant="secondary" permissionAction="generate" onPress={() => setGenerateOpen(true)}>
          <ReceiptText size={18} color={colors.primary} /><Text style={{ color: colors.primary, fontWeight: '600' }}>Bill remaining students</Text>
        </Button>
      </>}

    <ReviewSheet visible={generateOpen} busy={busy} title={`Generate bills · ${label}`} onClose={() => setGenerateOpen(false)}>
      <InfoNote>Rates come from the mess billing policy and each student’s mess days. Students who already have a bill for {label} keep it unchanged.</InfoNote>
      <Button permissionAction="generate" loading={busy} onPress={generate}>Generate bills</Button>
    </ReviewSheet>
  </WardenPage>;
};

const styles = StyleSheet.create({
  month: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 14 },
  arrow: { width: 52, height: 52, alignItems: 'center', justifyContent: 'center' },
  monthLabel: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '700', color: colors.text },
});

export default withScreenPermission(MessBillManagementScreen, 'mess-fees');
