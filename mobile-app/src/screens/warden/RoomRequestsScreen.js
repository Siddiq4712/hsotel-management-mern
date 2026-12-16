import RequestQueue from '../../components/warden/RequestQueue';
import WardenRequestCard from '../../components/warden/WardenRequestCard';
import Screen from '../../components/common/Screen';
import AppHeader from '../../components/common/AppHeader';
import Input from '../../components/common/Input';
import useUnsavedChangesGuard from '../../hooks/useUnsavedChangesGuard';
import ReviewSheet from '../../components/common/ReviewSheet';
import { withScreenPermission } from '../../auth/PermissionContext';
import { useEmbeddedHeader, Text } from '../../components/common/ReferenceDesign';
import Button from '../../components/common/Button';
import React, { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import moment from 'moment';
import { BedDouble, Users } from 'lucide-react-native';
import { showNotice } from '../../utils/appAlert';
import { wardenAPI } from '../../api/api';
import { fieldStyle } from '../../components/warden/WardenPage';
import colors from '../../theme/colors';

const roomLabel = request => {
  const room = request.Room;
  if (!room) return 'Room not specified';
  const capacity = Number(room.RoomType?.capacity) || 0;
  const free = capacity ? Math.max(0, capacity - (Number(room.occupancy_count) || 0)) : null;
  return [`Room ${room.room_number}`, room.RoomType?.name, free == null ? null : `${free} bed${free === 1 ? '' : 's'} free`].filter(Boolean).join(' · ');
};

const roomFacts = request => {
  const room = request.Room;
  if (!room) return [];
  const capacity = Number(room.RoomType?.capacity) || 0;
  const free = capacity ? Math.max(0, capacity - (Number(room.occupancy_count) || 0)) : null;
  return [
    { icon: BedDouble, label: 'Type', value: room.RoomType?.name ? `${room.RoomType.name}${capacity ? ` · ${capacity} beds` : ''}` : null },
    { icon: Users, label: 'Free', value: free == null ? null : free === 0 ? 'Room is full' : `${free} bed${free === 1 ? '' : 's'}`, tone: free === 0 ? 'danger' : 'success' },
  ];
};

const RoomRequestsScreen = ({ openId, onOpened }) => {
  const embedded=useEmbeddedHeader();
  const [search,setSearch]=useState('');
  const [remarks,setRemarks]=useState('');
  const [rejecting,setRejecting]=useState(false);
  const [saveError,setSaveError]=useState('');
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('pending');
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);

  const close=()=>{ setSelected(null); setRemarks(''); setRejecting(false); setSaveError(''); };
  const guard=useUnsavedChangesGuard(!!selected&&!!remarks.trim(),close);
  const fetchRequests = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await wardenAPI.getRoomRequests();
      setRequests(res.data.data || []);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load room requests.');
    } finally {
      setLoading(false);
    }
  }, []);
  useFocusEffect(useCallback(() => { fetchRequests(); }, [fetchRequests]));

  // Opened from the To do list: show that request's review sheet once it has loaded.
  React.useEffect(() => {
    if (openId == null || loading) return;
    const match = requests.find(item => String(item.id) === String(openId));
    if (match) setSelected(match);
    onOpened?.();
  }, [openId, loading, requests, onOpened]);

  const decide = async action => {
    if (busy||!selected||(action==='Rejected'&&!remarks.trim()))return;
    setSaveError('');
    setBusy(true);
    try {
      const decision = action.toLowerCase();
      await wardenAPI.decideRoomRequest(selected.id, { decision, remarks:remarks.trim() });
      showNotice(decision === 'approved' ? 'Request approved' : 'Request rejected', selected.Student?.userName || '');
      close();
      await fetchRequests();
      return true;
    } catch (err) {
      setSaveError(err.response?.data?.message || err.message || 'Unable to save your decision. Try again.');
      return false;
    } finally { setBusy(false); }
  };

  // One tap from the card; rejecting still needs a reason, so it stays in the review sheet.
  const [approving,setApproving]=useState(null);
  const approveNow = async item => {
    if (approving != null) return;
    setApproving(item.id);
    try {
      await wardenAPI.decideRoomRequest(item.id, { decision: 'approved', remarks: '' });
      showNotice('Request approved', item.Student?.userName || '');
      await fetchRequests();
    } catch (err) {
      showNotice('Could not approve', err.response?.data?.message || err.message || 'Try again.');
    } finally { setApproving(null); }
  };
  const pending = requests.filter(item => item.status === 'pending');
  const rows = (filter === 'pending' ? pending : requests).filter(item =>
    [item.Student?.userName,item.Student?.roll_number,item.Room?.room_number,item.Room?.RoomType?.name]
      .join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  return <Screen>
    {!embedded&&<AppHeader title="Room requests" back settings={false}/>}
    <RequestQueue data={rows} loading={loading} error={error} onRefresh={fetchRequests}
      filters={[['pending','Waiting · '+pending.length],['all','All']]} value={filter} onChange={setFilter}
      query={search} onSearch={setSearch} searchLabel="Search student or room"
      emptyTitle={filter==='pending'?'No room requests waiting':'No room requests yet'}
      emptyBody={filter==='pending'?'Requests for a new room or a room change will appear here.':undefined}
      renderItem={({item})=><WardenRequestCard reference={'Room request #'+item.id} domain="room" status={item.status}
        name={item.Student?.userName||'Student'} meta={item.Student?.roll_number}
        title={item.Room?'Room '+item.Room.room_number:'Room not specified'} summary={item.remarks}
        facts={roomFacts(item)}
        submitted={item.requested_at?'Requested '+moment(item.requested_at).format('D MMM YYYY'):null}
        action={<>
          <Button variant="secondary" style={{flexGrow:1,flexBasis:110}} accessibilityLabel={'Review room request '+item.id}
            onPress={()=>setSelected(item)}>{item.status==='pending'?'Review':'View details'}</Button>
          {item.status==='pending'&&<Button permissionAction="approve" style={{flexGrow:1,flexBasis:110}} loading={approving===item.id}
            disabled={approving!=null} accessibilityLabel={'Approve room request from '+(item.Student?.userName||'student')}
            onPress={()=>approveNow(item)}>Approve</Button>}
        </>}>
      </WardenRequestCard>}/>
    <ReviewSheet visible={!!selected} busy={busy} title={rejecting?'Reject room request':'Room request'}
      onClose={()=>guard(close)} description={selected?[selected.Student?.userName,selected.Student?.roll_number].filter(Boolean).join(' · '):''}>
      {selected&&<>
        <Text style={{fontWeight:'700',fontSize:16,color:colors.text}}>{roomLabel(selected)}</Text>
        {!!selected.remarks&&<Text selectable>{selected.remarks}</Text>}
        {!!selected.ProcessedBy?.userName&&<Text>Reviewed by {selected.ProcessedBy.userName}</Text>}
        {selected.status==='pending'&&<>
          <Text style={{fontWeight:'600'}}>{rejecting?'Reason for rejection *':'Remarks (optional)'}</Text>
          <Input accessibilityLabel={rejecting?'Required rejection reason':'Optional remarks'} value={remarks} onChangeText={setRemarks}
            style={[fieldStyle,{padding:12,minHeight:96}]} multiline maxLength={1000} editable={!busy}
            placeholder={rejecting?'Explain why the room cannot be assigned':'Add a note for the student'}/>
          {!!saveError&&<Text accessibilityRole="alert" style={{color:colors.danger}}>{saveError}</Text>}
          <View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>
            <Button variant="secondary" disabled={busy} style={{flexGrow:1,flexBasis:92}}
              onPress={()=>{setSaveError('');setRejecting(!rejecting);}}>{rejecting?'Back':'Reject'}</Button>
            <Button permissionAction="approve" variant={rejecting?'danger':'primary'} loading={busy}
              style={{flexGrow:1,flexBasis:128}} disabled={rejecting&&!remarks.trim()}
              onPress={()=>decide(rejecting?'Rejected':'Approved')}>{rejecting?'Confirm rejection':'Approve'}</Button>
          </View>
        </>}
      </>}
    </ReviewSheet>
  </Screen>;
};

export default withScreenPermission(RoomRequestsScreen, 'room-requests');
