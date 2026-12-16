import { withScreenPermission } from '../../auth/PermissionContext';
import { Segments, Text } from '../../components/common/ReferenceDesign';
import moment from 'moment';
import { Picker } from '../../components/common/Picker';
import Input from '../../components/common/Input';
import Button from '../../components/common/Button';
import ReviewSheet from '../../components/common/ReviewSheet';
import React, { useState, useEffect } from 'react';
import { View } from 'react-native';
import { Plus } from 'lucide-react-native';
import { AppAlert, showNotice } from '../../utils/appAlert';
import { wardenAPI } from '../../api/api';
import useUnsavedChangesGuard from '../../hooks/useUnsavedChangesGuard';
import WardenPage, { DateField, Field, ListState, RecordRow, fieldStyle } from '../../components/warden/WardenPage';
import colors from '../../theme/colors';

const blank = { student_id: '', reason: '', start_date: moment().format('YYYY-MM-DD'), end_date: '', remarks: '' };
const isActive = item => item.status === 'active' && (!item.end_date || moment(item.end_date).isSameOrAfter(moment(), 'day'));
const period = item => `${moment(item.start_date).format('D MMM YYYY')} – ${item.end_date ? moment(item.end_date).format('D MMM YYYY') : 'until lifted'}`;

const SuspensionManagementScreen = () => {
  const [suspensions, setSuspensions] = useState([]);
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('active');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(blank);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const set = key => value => setForm(current => ({ ...current, [key]: value }));
  const close = () => { setOpen(false); setForm(blank); setTouched(false); };
  const guard = useUnsavedChangesGuard(open && !saving && JSON.stringify(form) !== JSON.stringify(blank), close);

  const fetchData = async () => {
    setError('');
    try {
      const [suspRes, studentsRes] = await Promise.all([wardenAPI.getSuspensions(), wardenAPI.getStudents()]);
      setSuspensions(suspRes.data.data || []);
      setStudents((studentsRes.data.data || []).slice().sort((a, b) => String(a.userName).localeCompare(String(b.userName))));
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load suspensions.');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { fetchData(); }, []);

  const errors = {
    student_id: !form.student_id && 'Choose a student.',
    reason: !form.reason.trim() && 'Enter the reason.',
    start_date: !form.start_date && 'Choose a start date.',
    end_date: form.end_date && moment(form.end_date).isBefore(form.start_date, 'day') && 'The end date must be on or after the start date.',
  };
  const valid = !Object.values(errors).some(Boolean);
  const student = students.find(s => String(s.id) === String(form.student_id));

  const save = async () => {
    setSaving(true);
    try {
      await wardenAPI.createSuspension({ ...form, end_date: form.end_date || null });
      showNotice('Suspension recorded', student?.userName || '');
      close();
      fetchData();
    } catch (err) {
      AppAlert.alert('Could not record the suspension', err.response?.data?.message || err.message);
    } finally {
      setSaving(false);
    }
  };
  const confirm = () => {
    setTouched(true);
    if (!valid) return;
    AppAlert.alert('Suspend this student?', `${student?.userName}: ${period(form)}.`, [
      { text: 'Cancel', style: 'cancel' }, { text: 'Suspend', style: 'destructive', onPress: save },
    ]);
  };

  const active = suspensions.filter(isActive);
  const rows = filter === 'active' ? active : suspensions;
  return <WardenPage title="Suspensions" refreshing={false} onRefresh={fetchData}
    action={<Button variant="ghost" permissionAction="create" accessibilityLabel="Record a suspension" onPress={() => setOpen(true)}><Plus size={22} color={colors.primary} /></Button>}>
    <Segments items={[['active', `Active · ${active.length}`], ['all', 'All']]} value={filter} onChange={setFilter} />
    <ListState loading={loading} error={error} onRetry={fetchData} empty={!rows.length}
      emptyTitle={filter === 'active' ? 'No active suspensions' : 'No suspensions recorded'}
      emptyAction={<Button variant="secondary" permissionAction="create" onPress={() => setOpen(true)}>Record a suspension</Button>}>
      {rows.map(item => <RecordRow key={item.id} name={item.Student?.userName} meta={period(item)}
        status={isActive(item) ? 'Active' : item.status === 'active' ? 'Ended' : item.status} statusDomain="suspension">
        {!!item.reason && <Text style={{ color: colors.text, fontSize: 14 }}>{item.reason}</Text>}
        {!!item.remarks && <Text style={{ color: colors.mutedText, fontSize: 13 }}>{item.remarks}</Text>}
      </RecordRow>)}
    </ListState>

    <ReviewSheet visible={open} busy={saving} title="Record a suspension" onClose={() => guard(close)}>
      <Field label="Student" error={touched && errors.student_id}>
        <Picker accessibilityLabel="Student" selectedValue={form.student_id} onValueChange={set('student_id')}>
          <Picker.Item label="Choose a student" value="" />
          {students.map(s => <Picker.Item key={s.id} label={`${s.userName}${s.roll_number ? ' · ' + s.roll_number : ''}`} value={s.id} />)}
        </Picker>
      </Field>
      <Field label="Reason" error={touched && errors.reason}>
        <Input style={fieldStyle} value={form.reason} onChangeText={set('reason')} maxLength={255} accessibilityLabel="Reason" />
      </Field>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}><Field label="Starts" error={touched && errors.start_date}>
          <DateField value={form.start_date} onChange={set('start_date')} accessibilityLabel="Start date" />
        </Field></View>
        <View style={{ flex: 1 }}><Field label="Ends" required={false} hint="Leave empty until lifted" error={touched && errors.end_date}>
          <DateField value={form.end_date} onChange={set('end_date')} placeholder="Not set" minimumDate={form.start_date ? moment(form.start_date).toDate() : undefined} accessibilityLabel="End date" />
        </Field></View>
      </View>
      <Field label="Remarks" required={false}>
        <Input style={[fieldStyle, { paddingTop: 12 }]} multiline value={form.remarks} onChangeText={set('remarks')} maxLength={1000} accessibilityLabel="Remarks" />
      </Field>
      <Button variant="danger" permissionAction="create" loading={saving} onPress={confirm}>Record suspension</Button>
    </ReviewSheet>
  </WardenPage>;
};

export default withScreenPermission(SuspensionManagementScreen, 'suspensions');
