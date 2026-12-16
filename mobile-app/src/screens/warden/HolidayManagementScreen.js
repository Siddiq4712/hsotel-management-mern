import { withScreenPermission } from '../../auth/PermissionContext';
import { Segments, Text } from '../../components/common/ReferenceDesign';
import Input from '../../components/common/Input';
import Button from '../../components/common/Button';
import ReviewSheet from '../../components/common/ReviewSheet';
import colors from '../../theme/colors';
import React, { useState, useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import { Plus } from 'lucide-react-native';
import moment from 'moment';
import { AppAlert, showNotice } from '../../utils/appAlert';
import { wardenAPI } from '../../api/api';
import useUnsavedChangesGuard from '../../hooks/useUnsavedChangesGuard';
import WardenPage, { DateField, Field, ListState, fieldStyle } from '../../components/warden/WardenPage';
import Touchable from '../../components/common/Touchable';

const blank = { name: '', date: '', type: 'institutional', description: '' };
const types = [['institutional', 'Institutional'], ['national', 'National'], ['religious', 'Religious']];

const HolidayManagementScreen = () => {
  const [holidays, setHolidays] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('upcoming');
  const [editing, setEditing] = useState(null); // null = closed, 'new' or a holiday
  const [form, setForm] = useState(blank);
  const [initial, setInitial] = useState(blank);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const set = key => value => setForm(current => ({ ...current, [key]: value }));
  const close = () => { setEditing(null); setTouched(false); };
  const guard = useUnsavedChangesGuard(!!editing && !saving && JSON.stringify(form) !== JSON.stringify(initial), close);

  const fetchHolidays = async () => {
    setError('');
    try {
      const res = await wardenAPI.getHolidays();
      setHolidays(res.data.data || []);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load holidays.');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { fetchHolidays(); }, []);

  const openForm = holiday => {
    const values = holiday ? { name: holiday.name || '', date: moment(holiday.date).format('YYYY-MM-DD'), type: holiday.type || 'institutional', description: holiday.description || '' } : blank;
    setForm(values); setInitial(values); setTouched(false); setEditing(holiday || 'new');
  };
  const errors = { name: !form.name.trim() && 'Enter a name.', date: !form.date && 'Choose a date.' };
  const save = async () => {
    setTouched(true);
    if (errors.name || errors.date) return;
    setSaving(true);
    try {
      if (editing !== 'new') await wardenAPI.updateHoliday(editing.id, form);
      else await wardenAPI.createHoliday(form);
      showNotice(editing === 'new' ? 'Holiday added' : 'Holiday updated', form.name);
      close();
      fetchHolidays();
    } catch (err) {
      AppAlert.alert('Could not save the holiday', err.response?.data?.message || err.message);
    } finally {
      setSaving(false);
    }
  };
  const remove = holiday => AppAlert.alert('Delete this holiday?', `${holiday.name} on ${moment(holiday.date).format('D MMM YYYY')} will be removed from the calendar.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => {
      try {
        await wardenAPI.deleteHoliday(holiday.id);
        showNotice('Holiday deleted', holiday.name);
        close();
        fetchHolidays();
      } catch (err) {
        AppAlert.alert('Could not delete the holiday', err.response?.data?.message || err.message);
      }
    } },
  ]);

  const today = moment().startOf('day');
  const upcoming = holidays.filter(h => !moment(h.date).isBefore(today));
  const rows = (filter === 'upcoming' ? upcoming : holidays.filter(h => moment(h.date).isBefore(today)).reverse());
  return <WardenPage title="Holidays" refreshing={false} onRefresh={fetchHolidays}
    action={<Button variant="ghost" permissionAction="create" accessibilityLabel="Add a holiday" onPress={() => openForm(null)}><Plus size={22} color={colors.primary} /></Button>}>
    <Segments items={[['upcoming', `Upcoming · ${upcoming.length}`], ['past', 'Past']]} value={filter} onChange={setFilter} />
    <ListState loading={loading} error={error} onRetry={fetchHolidays} empty={!rows.length}
      emptyTitle={filter === 'upcoming' ? 'No upcoming holidays' : 'No past holidays'}
      emptyAction={filter === 'upcoming' ? <Button variant="secondary" permissionAction="create" onPress={() => openForm(null)}>Add a holiday</Button> : null}>
      {rows.map(item => {
        const date = moment(item.date);
        return <Touchable key={item.id} accessibilityRole="button" accessibilityLabel={`${item.name}, ${date.format('dddd D MMMM YYYY')}. Edit`}
          onPress={() => openForm(item)} style={styles.row}>
          <View style={styles.dateBox}>
            <Text style={styles.month}>{date.format('MMM').toUpperCase()}</Text>
            <Text style={styles.day}>{date.format('D')}</Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.name}>{item.name}</Text>
            <Text style={styles.meta}>{date.format('dddd')} · {types.find(([key]) => key === item.type)?.[1] || item.type}</Text>
            {!!item.description && <Text numberOfLines={2} style={styles.meta}>{item.description}</Text>}
          </View>
        </Touchable>;
      })}
    </ListState>

    <ReviewSheet visible={!!editing} busy={saving} title={editing === 'new' ? 'Add a holiday' : 'Edit holiday'} onClose={() => guard(close)}>
      <Field label="Name" error={touched && errors.name}>
        <Input style={fieldStyle} value={form.name} onChangeText={set('name')} maxLength={255} accessibilityLabel="Holiday name" />
      </Field>
      <Field label="Date" error={touched && errors.date}>
        <DateField value={form.date} onChange={set('date')} accessibilityLabel="Holiday date" />
      </Field>
      <Field label="Type"><Segments items={types} value={form.type} onChange={set('type')} /></Field>
      <Field label="Notes" required={false}>
        <Input style={[fieldStyle, { paddingTop: 12 }]} multiline value={form.description} onChangeText={set('description')} accessibilityLabel="Notes" />
      </Field>
      <Button permissionAction={editing === 'new' ? 'create' : 'edit'} loading={saving} onPress={save}>{editing === 'new' ? 'Add holiday' : 'Save changes'}</Button>
      {editing && editing !== 'new' && <Button variant="ghost" permissionAction="delete" disabled={saving} onPress={() => remove(editing)}>
        <Text style={{ color: colors.danger, fontWeight: '600' }}>Delete holiday</Text>
      </Button>}
    </ReviewSheet>
  </WardenPage>;
};

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: 12 },
  dateBox: { width: 52, height: 56, borderRadius: 12, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  month: { fontSize: 11, fontWeight: '700', color: colors.primary },
  day: { fontSize: 20, fontWeight: '800', color: colors.primaryDark },
  name: { fontSize: 15, fontWeight: '700', color: colors.text },
  meta: { fontSize: 12, color: colors.mutedText },
});

export default withScreenPermission(HolidayManagementScreen, 'holidays');
