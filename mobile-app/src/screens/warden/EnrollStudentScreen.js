import { withScreenPermission } from '../../auth/PermissionContext';
import { Segments, Text } from '../../components/common/ReferenceDesign';
import Button from '../../components/common/Button';
import Input from '../../components/common/Input';
import Touchable from '../../components/common/Touchable';
import React, { useState, useEffect } from 'react';
import { View, Switch, StyleSheet } from 'react-native';
import { Eye, EyeOff, CheckCircle2, AlertTriangle } from 'lucide-react-native';
import { AppAlert, showNotice } from '../../utils/appAlert';
import { Picker } from '../../components/common/Picker';
import { wardenAPI } from '../../api/api';
import useUnsavedChangesGuard from '../../hooks/useUnsavedChangesGuard';
import WardenPage, { Field, Steps, fieldStyle } from '../../components/warden/WardenPage';
import { InfoNote } from '../../components/warden/WardenUI';
import colors from '../../theme/colors';

const blank = { userName: '', password: '', roll_number: '', email: '', session_id: '', erp_batch_year: '', gender: '', department: '',
  college: 'nec', requires_bed: false, auto_allocate_room: false, department_rule: 'any' };
const steps = ['Account', 'Hostel', 'Review'];
const ruleLabels = { any: 'Any department', different_departments: 'Different departments per room', same_department: 'Same department per room' };

const EnrollStudentScreen = ({ navigation }) => {
  const [form, setForm] = useState(blank);
  const [sessions, setSessions] = useState([]);
  const [sessionsError, setSessionsError] = useState('');
  const [step, setStep] = useState(1);
  const [showPassword, setShowPassword] = useState(false);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const set = key => value => setForm(current => ({ ...current, [key]: value }));
  const dirty = JSON.stringify(form) !== JSON.stringify(blank);
  useUnsavedChangesGuard(dirty && !saving, () => setForm(blank), 'The student has not been enrolled yet.');

  const loadSessions = async () => {
    setSessionsError('');
    try {
      const res = await wardenAPI.getSessions();
      setSessions(res.data.data || []);
    } catch {
      setSessionsError('Could not load hostel batches.');
    }
  };
  useEffect(() => { loadSessions(); }, []);

  const matching = sessions.filter(batch => batch.is_active && (batch.college ?? 'nec') === 'nec'
    && Number(batch.erp_batch_year) === Number(form.erp_batch_year) && batch.gender === form.gender);
  const batch = matching.length === 1 ? matching[0] : null;

  const errors = step === 1 ? {
    userName: !form.userName.trim() && 'Enter the student’s name.',
    roll_number: !form.roll_number.trim() && 'Enter the roll number.',
    email: !!form.email.trim() && !/^\S+@\S+\.\S+$/.test(form.email.trim()) && 'Enter a valid email address.',
    password: form.password.length < 6 && 'Use at least 6 characters.',
  } : step === 2 ? {
    erp_batch_year: !/^\d{4}$/.test(form.erp_batch_year) && 'Enter a four-digit year, for example 2025.',
    gender: !form.gender && 'Choose a gender.',
    batch: form.gender && /^\d{4}$/.test(form.erp_batch_year) && !batch && 'No active batch matches this year and gender.',
  } : {};
  const valid = !Object.values(errors).some(Boolean);
  const show = key => touched && errors[key];
  const next = () => { setTouched(true); if (valid) { setTouched(false); setStep(step + 1); } };

  const enroll = async () => {
    setSaving(true);
    try {
      const response = await wardenAPI.enrollStudent({ ...form, erp_batch_year: Number(form.erp_batch_year), session_id: batch.id });
      showNotice('Student enrolled', response?.data?.message || form.userName);
      setForm(blank);
      setStep(1);
      navigation.goBack();
    } catch (error) {
      AppAlert.alert('Could not enrol the student', error.response?.data?.message || error.message);
    } finally {
      setSaving(false);
    }
  };

  const footer = <View style={styles.footerRow}>
    {step > 1 && <Button variant="secondary" disabled={saving} style={{ flex: 1 }} onPress={() => { setTouched(false); setStep(step - 1); }}>Back</Button>}
    {step < 3
      ? <Button style={{ flex: 2 }} onPress={next}>Continue</Button>
      : <Button permissionAction="create" style={{ flex: 2 }} loading={saving} onPress={enroll}>Enrol student</Button>}
  </View>;

  return <WardenPage title="Enrol a student" footer={footer}>
    <Steps steps={steps} current={step} />
    {step === 1 && <>
      <Field label="Full name" error={show('userName')}>
        <Input style={fieldStyle} value={form.userName} onChangeText={set('userName')} autoCapitalize="words" accessibilityLabel="Full name" />
      </Field>
      <Field label="Roll number" error={show('roll_number')}>
        <Input style={fieldStyle} value={form.roll_number} onChangeText={set('roll_number')} autoCapitalize="characters" accessibilityLabel="Roll number" />
      </Field>
      <Field label="Email" required={false} error={show('email')}>
        <Input style={fieldStyle} value={form.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" accessibilityLabel="Email" />
      </Field>
      <Field label="Temporary password" hint="Share this with the student. They can change it after signing in." error={show('password')}>
        <View style={[fieldStyle, styles.password]}>
          <Input style={{ flex: 1 }} value={form.password} onChangeText={set('password')} secureTextEntry={!showPassword} autoCapitalize="none" accessibilityLabel="Temporary password" />
          <Touchable accessibilityRole="button" accessibilityLabel={showPassword ? 'Hide password' : 'Show password'} onPress={() => setShowPassword(v => !v)} style={styles.eye}>
            {showPassword ? <EyeOff size={20} color={colors.mutedText} /> : <Eye size={20} color={colors.mutedText} />}
          </Touchable>
        </View>
      </Field>
    </>}
    {step === 2 && <>
      <InfoNote>The mobile app enrols NEC students. Import LAPC students through Excel in the web app.</InfoNote>
      {!!sessionsError && <View style={{ gap: 8 }}><Text style={{ color: colors.danger }}>{sessionsError}</Text><Button variant="secondary" onPress={loadSessions}>Retry</Button></View>}
      <Field label="Batch admission year" error={show('erp_batch_year')}>
        <Input style={fieldStyle} value={form.erp_batch_year} onChangeText={set('erp_batch_year')} keyboardType="number-pad" maxLength={4} placeholder="2025" accessibilityLabel="Batch admission year" />
      </Field>
      <Field label="Gender" error={show('gender')}>
        <Segments items={[['male', 'Male'], ['female', 'Female']]} value={form.gender} onChange={set('gender')} />
      </Field>
      {form.gender && /^\d{4}$/.test(form.erp_batch_year) && <View style={[styles.batch, { borderColor: batch ? colors.successSoft : colors.warningSoft }]}>
        {batch ? <CheckCircle2 size={18} color={colors.success} /> : <AlertTriangle size={18} color={colors.warning} />}
        <Text style={{ flex: 1, color: colors.text }}>{batch ? `${batch.name} · ${batch.hostel_name}` : matching.length > 1 ? 'More than one batch matches. Use the web app.' : 'No active batch matches this year and gender.'}</Text>
      </View>}
      <Field label="Department" required={false}>
        <Input style={fieldStyle} value={form.department} onChangeText={set('department')} autoCapitalize="characters" placeholder="CSE" accessibilityLabel="Department" />
      </Field>
      <View style={styles.toggle}>
        <View style={{ flex: 1 }}><Text style={styles.toggleTitle}>Needs a bed</Text><Text style={styles.toggleHint}>Turn off for day scholars using hostel services.</Text></View>
        <Switch accessibilityLabel="Needs a bed" value={form.requires_bed} onValueChange={set('requires_bed')} />
      </View>
      {form.requires_bed && <View style={styles.toggle}>
        <View style={{ flex: 1 }}><Text style={styles.toggleTitle}>Allot a room automatically</Text><Text style={styles.toggleHint}>Otherwise allot one later from Room allotment.</Text></View>
        <Switch accessibilityLabel="Allot a room automatically" value={form.auto_allocate_room} onValueChange={set('auto_allocate_room')} />
      </View>}
      {form.requires_bed && form.auto_allocate_room && <Field label="Room-sharing rule" required={false}>
        <Picker accessibilityLabel="Room-sharing rule" selectedValue={form.department_rule} onValueChange={set('department_rule')}>
          {Object.entries(ruleLabels).map(([value, label]) => <Picker.Item key={value} label={label} value={value} />)}
        </Picker>
      </Field>}
    </>}
    {step === 3 && <View style={styles.review}>
      {[['Name', form.userName], ['Roll number', form.roll_number], ['Email', form.email || '—'], ['Batch', batch ? `${batch.name} · ${batch.hostel_name}` : '—'],
        ['Gender', form.gender === 'male' ? 'Male' : 'Female'], ['Department', form.department || '—'],
        ['Room', !form.requires_bed ? 'No bed needed' : form.auto_allocate_room ? `Automatic (${ruleLabels[form.department_rule].toLowerCase()})` : 'Allot later']]
        .map(([label, value]) => <View key={label} style={styles.reviewRow}>
          <Text style={styles.reviewLabel}>{label}</Text><Text style={styles.reviewValue}>{value}</Text>
        </View>)}
      <Touchable accessibilityRole="button" onPress={() => setStep(1)} style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text style={{ color: colors.primary, fontWeight: '700' }}>Edit details</Text>
      </Touchable>
    </View>}
  </WardenPage>;
};

const styles = StyleSheet.create({
  footerRow: { flexDirection: 'row', gap: 10 },
  password: { flexDirection: 'row', alignItems: 'center', paddingRight: 0 },
  eye: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  batch: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 12, borderWidth: 1, backgroundColor: colors.card },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: 14 },
  toggleTitle: { fontSize: 14, fontWeight: '600', color: colors.text },
  toggleHint: { fontSize: 12, color: colors.mutedText, marginTop: 2 },
  review: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 6 },
  reviewRow: { flexDirection: 'row', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  reviewLabel: { width: 110, fontSize: 13, color: colors.mutedText },
  reviewValue: { flex: 1, fontSize: 14, fontWeight: '600', color: colors.text },
});

export default withScreenPermission(EnrollStudentScreen, 'students');
