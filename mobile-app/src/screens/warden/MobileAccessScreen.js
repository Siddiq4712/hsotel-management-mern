import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { AppAlert } from '../../utils/appAlert';
import { useFocusEffect } from '@react-navigation/native';
import DateTimePicker from '@react-native-community/datetimepicker';
import moment from 'moment';
import { mobileAccessAPI } from '../../api/api';
import { usePermissions } from '../../auth/PermissionContext';
import Button from '../../components/common/Button';
import Input from '../../components/common/Input';
import ReferenceHeader from '../../components/common/ReferenceHeader';
import { PageIntro, Segments, Text } from '../../components/common/ReferenceDesign';
import Screen from '../../components/common/Screen';
import { useAuth } from '../../hooks/useAuth';
import colors from '../../theme/colors';

const formatExpiry = value => moment(value).format('DD MMM YYYY, h:mm a');

export default function MobileAccessScreen() {
  const { user } = useAuth();
  const { can } = usePermissions();
  const staffAllowed = can('attendance', 'edit');
  const guestAllowed = can('complaint-management', 'edit');
  const [section, setSection] = useState(staffAllowed ? 'staff' : 'guests');
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [chooseDate, setChooseDate] = useState(null);
  const [credentials, setCredentials] = useState(null);
  const [pastStays, setPastStays] = useState(false);
  const [loadingRows, setLoadingRows] = useState(false);
  const sequence = useRef(0);
  const isStaff = staffAllowed && (section === 'staff' || !guestAllowed);
  const list = isStaff ? 'staff' : pastStays ? 'past' : 'guests';

  const load = useCallback(async () => {
    if (!staffAllowed && !guestAllowed) return;
    const request = ++sequence.current;
    setLoadingRows(true);
    setError('');
    try {
      const { data } = isStaff ? await mobileAccessAPI.getStaff() : await mobileAccessAPI.getGuests(pastStays);
      if (request === sequence.current) setRows({ section: list, data: data.data });
    } catch (err) {
      if (request === sequence.current) setError(err.message);
    } finally {
      if (request === sequence.current) setLoadingRows(false);
    }
  }, [isStaff, list, pastStays, staffAllowed, guestAllowed]);

  useFocusEffect(useCallback(() => {
    load();
    return () => { sequence.current++; setCredentials(null); setChooseDate(null); };
  }, [load]));

  const run = async action => {
    setBusy(true);
    try {
      await action();
      await load();
    } catch (err) {
      AppAlert.alert('Could not update access', err.message);
    } finally {
      setBusy(false);
    }
  };

  const changeAccess = (title, message, action, destructive = false) => AppAlert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Confirm', style: destructive ? 'destructive' : 'default', onPress: () => run(action) },
  ]);

  const issueLogin = async data => {
    const response = await mobileAccessAPI.issueGuestLogin(data);
    setCredentials(response.data.data);
    setGuestName('');
  };

  const finishDateSelection = (event, date) => {
    const current = chooseDate;
    setChooseDate(null);
    if (event.type === 'dismissed' || !date || !current) return;
    const expiry = moment(date).endOf('day').toISOString();
    const hostel = user?.hostel?.name || 'your assigned hostel';
    if (current.staff) {
      changeAccess('Grant attendance access?', `${current.staff.userName} can take attendance for ${hostel} through ${formatExpiry(expiry)}.`,
        () => mobileAccessAPI.grantAttendance(current.staff.userId, expiry));
    } else {
      const name = current.guest?.name || guestName.trim();
      const details = current.guest ? { guest_id: current.guest.id } : { name };
      changeAccess('Create guest login?', `${name} can use the app for their stay in ${hostel} through ${formatExpiry(expiry)}.`,
        () => issueLogin({ ...details, check_out_date: expiry }));
    }
  };

  const showAttendance = async guest => {
    try {
      const { data } = await mobileAccessAPI.getGuestAttendance(guest.id);
      const dates = data.data.map(row => `${moment(row.attendance_date, 'YYYY-MM-DD').format('DD MMM YYYY')} (${row.session.toLowerCase()})`);
      AppAlert.alert(`${guest.name} · Attendance`, dates.length ? dates.join('\n') : 'No confirmed check-ins.', [{ text: 'OK' }]);
    } catch (err) {
      AppAlert.alert('Could not load attendance', err.message);
    }
  };

  const visibleRows = rows?.section === list ? rows.data : null;
  return <Screen>
    <ReferenceHeader title="Mobile Access" subtitle={user?.hostel?.name} back notifications={false} settings={false} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loadingRows && Boolean(visibleRows)} onRefresh={load} />}>
      {staffAllowed && guestAllowed && <Segments items={[[ 'staff', 'Staff attendance' ], [ 'guests', 'Guests' ]]}
        value={section} onChange={value => { if (!busy) setSection(value); }} />}
      {!staffAllowed && !guestAllowed && <Text>You don’t have permission to manage mobile access.</Text>}
      {!isStaff && guestAllowed && <Button variant="secondary" disabled={busy} onPress={() => setPastStays(value => !value)}>
        {pastStays ? 'Show current stays' : 'Show recent ended stays'}
      </Button>}
      {!isStaff && guestAllowed && !pastStays && <View style={styles.card}>
        <PageIntro title="New guest stay" />
        <Input accessibilityLabel="Guest name" value={guestName} onChangeText={setGuestName} placeholder="Guest name" maxLength={255} />
        <Button disabled={busy || !guestName.trim()} onPress={() => setChooseDate({})}>Choose checkout date</Button>
      </View>}
      {!isStaff && credentials && <View style={styles.card}>
        <PageIntro title="Guest sign-in details" />
        <Text>Give these details to the guest for password sign-in in the NEC Hostel app.</Text>
        <Text selectable>Username {credentials.username}</Text>
        <Text selectable>Password {credentials.password}</Text>
        <Button variant="secondary" onPress={() => setCredentials(null)}>Done</Button>
      </View>}
      {error ? <View style={styles.card}><Text accessibilityRole="alert">{error}</Text>
        <Button variant="secondary" onPress={load}>Retry</Button></View> :
        (!visibleRows && (staffAllowed || guestAllowed)) && <ActivityIndicator color={colors.primary} />}
      {visibleRows?.length === 0 && <Text>{isStaff ? 'No active Staff accounts are assigned to this hostel.' : 'No guest stays to display.'}</Text>}
      {isStaff && visibleRows?.map(staff => <View key={staff.userId} style={styles.card}>
        <Text style={styles.name}>{staff.userName}</Text>
        <Text>{staff.expires_at ? `Access ends ${formatExpiry(staff.expires_at)}` : 'No attendance access'}</Text>
        <Button disabled={busy} variant="secondary" onPress={() => setChooseDate({ staff })}>
          {staff.expires_at ? 'Change expiry' : 'Grant attendance access'}
        </Button>
        {staff.expires_at && <Button disabled={busy} variant="ghost" onPress={() => changeAccess('Revoke attendance access?',
          `${staff.userName} will lose attendance access immediately.`, () => mobileAccessAPI.revokeAttendance(staff.userId), true)}>
          Revoke access
        </Button>}
      </View>)}
      {!isStaff && visibleRows?.map(guest => <View key={guest.id} style={styles.card}>
        <Text style={styles.name}>{guest.name}</Text>
        <Text>{guest.check_out_date ? `Checkout ${formatExpiry(guest.check_out_date)}` : 'Checkout date required'}</Text>
        {!pastStays && (guest.active || !guest.check_out_date) && <Button variant="secondary" disabled={busy} onPress={() => {
          if (!guest.check_out_date) return setChooseDate({ guest });
          changeAccess(guest.has_account ? 'Replace guest password?' : 'Create guest login?', guest.has_account
            ? `The current password and session for ${guest.name} will expire.` : `Give ${guest.name} mobile access for this stay.`,
          () => issueLogin({ guest_id: guest.id }), guest.has_account);
        }}>{guest.has_account ? 'Replace password' : 'Create login'}</Button>}
        {guest.has_account && <Button variant="secondary" onPress={() => showAttendance(guest)}>Attendance history</Button>}
        {!pastStays && <Button variant="ghost" disabled={busy} onPress={() => changeAccess('Check out guest?',
          `${guest.name} will lose access to attendance and complaints.`, () => mobileAccessAPI.checkoutGuest(guest.id), true)}>
          Check out
        </Button>}
      </View>)}
    </ScrollView>
    {chooseDate && <DateTimePicker mode="date" value={new Date()} minimumDate={new Date()} onChange={finishDateSelection} />}
  </Screen>;
}

const styles = StyleSheet.create({
  content: { padding: 16, paddingBottom: 32, gap: 12 },
  card: { backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: 14, padding: 16, gap: 10 },
  name: { fontSize: 16, fontWeight: '700', color: colors.text },
});
