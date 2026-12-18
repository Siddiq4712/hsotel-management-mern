import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import api from '../api/api';
import Button from '../components/common/Button';
import Dropdown from '../components/common/Dropdown';
import RoomOccupancyDetailsModal from '../components/warden/RoomOccupancyDetailsModal';
import { Text } from '../components/common/ReferenceDesign';
import { AppAlert } from '../utils/appAlert';
import colors from '../theme/colors';

const errorText = error => error.response?.data?.message || 'Unable to load room occupancy.';

export default function ManagementRoomOccupancyScreen({ role }) {
  const [hostels, setHostels] = useState([]);
  const [hostel, setHostel] = useState('');
  const [stats, setStats] = useState(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const fetchRoomDetails = useCallback(params => api.get('/oversight/room-occupancy', {
    params: { ...params, hostel_id: hostel },
  }), [hostel]);

  useEffect(() => {
    const controller = new AbortController();
    api.get('/oversight/room-occupancy/scope', { signal: controller.signal }).then(({ data }) => {
      setHostels(data.data);
      if (!data.data.length) setError('No hostels are available in your assignment.');
      else setHostel(data.data[0].id);
    }).catch(error => { if (!controller.signal.aborted) setError(errorText(error)); });
    return () => controller.abort();
  }, []);

  const refresh = useCallback(async signal => {
    if (!hostel) return;
    try {
      const { data } = await api.get('/oversight/room-occupancy', { params: { hostel_id: hostel, summary: 1 }, signal });
      setStats(data.data);
      setError('');
    } catch (error) {
      if (!signal?.aborted) setError(errorText(error));
    }
  }, [hostel]);

  useEffect(() => {
    const controller = new AbortController();
    setStats(null);
    refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  const roomActions = (room, reload) => <RoomAvailabilityAction room={room} onUpdated={() => Promise.all([reload(), refresh()])} />;

  return <SafeAreaView edges={['bottom']} style={styles.screen}>
    <View style={styles.content}>
      {!!hostels.length && <Dropdown accessibilityLabel="Hostel" value={hostel}
        options={hostels.map(row => [row.id, row.name])} onChange={setHostel} />}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : !stats && <ActivityIndicator />}
      {stats && <Button onPress={() => setOpen(true)}>View room occupancy</Button>}
      <RoomOccupancyDetailsModal key={hostel} visible={open && !!stats} onClose={() => setOpen(false)} stats={stats}
        fetchRoomDetails={fetchRoomDetails} renderRoomActions={role === 'admin' ? roomActions : null} />
    </View>
  </SafeAreaView>;
}

function RoomAvailabilityAction({ room, onUpdated }) {
  const [edit, setEdit] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const available = room.availability === 'available';
  const save = async () => {
    setSaving(true);
    try {
      await api.post('/admin/rooms/' + room.id + '/availability', available
        ? { availability: 'unavailable', reason: reason.trim(), occupant_handling: 'keep' }
        : { availability: 'available' });
      setEdit(false);
      setReason('');
      setSaving(false);
      await onUpdated();
    } catch (error) {
      AppAlert.alert('Unable to update room', errorText(error));
      setSaving(false);
    }
  };
  if (available && edit) return <View style={{ gap: 8 }}>
    <TextInput accessibilityLabel="Reason for marking room unavailable" placeholder="Reason" value={reason}
      style={styles.reason} onChangeText={setReason} maxLength={250} editable={!saving} />
    <Text>Current residents stay in the room. New allotments are blocked.</Text>
    <Button onPress={save} disabled={saving || !reason.trim()}>Confirm unavailable</Button>
    <Button variant="ghost" onPress={() => setEdit(false)} disabled={saving}>Cancel</Button>
  </View>;
  return <Button variant="secondary" disabled={saving} onPress={available ? () => setEdit(true) : save}>
    {available ? 'Mark unavailable' : 'Mark available'}
  </Button>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 16, gap: 14 },
  error: { color: colors.danger },
  reason: { minHeight: 46, borderRadius: 10, borderWidth: 1, borderColor: colors.borderStrong, paddingHorizontal: 10, color: colors.text },
});
