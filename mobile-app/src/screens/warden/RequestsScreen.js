import { usePermissions } from '../../auth/PermissionContext';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { SectionList, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { BedDouble, CheckCircle2, ChevronRight, DoorOpen, MessageSquare } from 'lucide-react-native';
import moment from 'moment';
import Screen from '../../components/common/Screen';
import AppHeader from '../../components/common/AppHeader';
import Button from '../../components/common/Button';
import Touchable from '../../components/common/Touchable';
import { QueueTabs } from '../../components/warden/RequestQueue';
import { ListState } from '../../components/warden/WardenPage';
import { EmbeddedHeader, Text } from '../../components/common/ReferenceDesign';
import { wardenAPI } from '../../api/api';
import { ExitApprovalsList, loadApprovals, needsDecision } from '../exit/ExitStaff';
import ComplaintManagementScreen from './ComplaintManagementScreen';
import RoomRequestsScreen from './RoomRequestsScreen';
import colors from '../../theme/colors';
import { radius, spacing } from '../../theme/layout';

export const requestAliases = { Leaves: 'exit', MessReductions: 'exit', GatePasses: 'exit', Complaints: 'complaints' };
const sections = [
  ['exit', 'Exits', 'exit-approvals'],
  ['complaints', 'Complaints', 'complaint-management'],
  ['rooms', 'Rooms', 'room-requests'],
];
const DAY = 86400000;
const isOpenComplaint = item => ['submitted', 'in_progress'].includes(item.status);

// Turns each source into one row shape so the To do list can rank everything together.
function toTasks({ exits, complaints, rooms }, now) {
  const tasks = [];
  (exits || []).filter(needsDecision).forEach(row => {
    const until = row.start - now;
    tasks.push({ key: 'exit-' + row.id, type: 'exit', id: row.id, name: row.name,
      title: `Exit to ${row.trip?.destination || 'destination not given'}`,
      detail: until < 0 ? 'Departure time has passed' : until < DAY ? 'Leaves ' + moment(row.start).fromNow() : 'Leaves ' + moment(row.start).format('ddd D MMM, h:mm a'),
      urgent: until < DAY, rank: row.start });
  });
  (complaints || []).filter(isOpenComplaint).forEach(item => {
    const urgent = ['urgent', 'high'].includes(item.priority) && item.status === 'submitted';
    tasks.push({ key: 'complaint-' + item.id, type: 'complaints', id: item.id, name: item.Student?.userName || 'Student',
      title: item.subject || 'Complaint', urgent, rank: Date.parse(item.createdAt) || now,
      detail: [item.priority === 'urgent' ? 'Urgent' : item.priority === 'high' ? 'High priority' : null,
        item.status === 'in_progress' ? 'In progress' : 'New', 'raised ' + moment(item.createdAt).fromNow()].filter(Boolean).join(' · ') });
  });
  (rooms || []).filter(item => item.status === 'pending').forEach(item => {
    tasks.push({ key: 'room-' + item.id, type: 'rooms', id: item.id, name: item.Student?.userName || 'Student',
      title: item.Room ? `Room ${item.Room.room_number}${item.Room.RoomType?.name ? ' · ' + item.Room.RoomType.name : ''}` : 'Room request',
      detail: 'Requested ' + moment(item.requested_at).fromNow(), urgent: false, rank: Date.parse(item.requested_at) || now });
  });
  // Urgent first, soonest deadline first; everything else oldest first.
  tasks.sort((a, b) => a.rank - b.rank);
  return [
    { title: 'Urgent', data: tasks.filter(task => task.urgent) },
    { title: 'Waiting', data: tasks.filter(task => !task.urgent) },
  ].filter(section => section.data.length);
}

const typeStyle = {
  exit: [DoorOpen, 'Exit request', colors.primary, colors.primarySoft],
  complaints: [MessageSquare, 'Complaint', colors.warning, colors.warningSoft],
  rooms: [BedDouble, 'Room request', colors.accent, colors.accentSoft],
};

function TaskRow({ task, onPress }) {
  const [Icon, label, tone, fill] = typeStyle[task.type];
  return <Touchable accessibilityRole="button" onPress={onPress}
    accessibilityLabel={`${task.urgent ? 'Urgent. ' : ''}${label} from ${task.name}: ${task.title}. ${task.detail}`} style={[styles.task, task.urgent && styles.urgentTask]}>
    <View style={[styles.taskIcon, { backgroundColor: fill }]}><Icon size={19} color={tone} /></View>
    <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
      <Text numberOfLines={1} style={styles.taskName}>{task.name}</Text>
      <Text numberOfLines={1} style={styles.taskTitle}>{task.title}</Text>
      <Text numberOfLines={1} style={[styles.taskDetail, task.urgent && { color: colors.warning, fontWeight: '700' }]}>{task.detail}</Text>
    </View>
    <ChevronRight size={18} color={colors.mutedText} />
  </Touchable>;
}

// Loads every queue the warden can see, once per focus, for the To do list and the tab badges.
function useInbox(allowed) {
  const [data, setData] = useState({});
  const [errors, setErrors] = useState([]);
  const [loading, setLoading] = useState(true);
  const serial = useRef(0);
  const load = useCallback(async () => {
    const request = ++serial.current;
    setLoading(true);
    const sources = [
      ['exits', 'exit requests', allowed.exit && (() => loadApprovals().then(res => res.data || []))],
      ['complaints', 'complaints', allowed.complaints && (() => wardenAPI.getComplaints({}).then(res => res.data.data || []))],
      ['rooms', 'room requests', allowed.rooms && (() => wardenAPI.getRoomRequests({ status: 'pending' }).then(res => res.data.data || []))],
    ].filter(([, , fetch]) => fetch);
    const results = await Promise.allSettled(sources.map(([, , fetch]) => fetch()));
    if (request !== serial.current) return;
    const next = {};
    const failed = [];
    results.forEach((result, index) => {
      const [key, label] = sources[index];
      if (result.status === 'fulfilled') next[key] = result.value; else failed.push(label);
    });
    setData(next);
    setErrors(failed);
    setLoading(false);
  }, [allowed.exit, allowed.complaints, allowed.rooms]);
  useFocusEffect(useCallback(() => { load(); return () => { serial.current++; }; }, [load]));
  const counts = {
    exit: data.exits?.filter(needsDecision).length,
    complaints: data.complaints?.filter(isOpenComplaint).length,
    rooms: data.rooms?.filter(item => item.status === 'pending').length,
  };
  return { data, errors, loading, load, counts };
}

function TodoList({ inbox: { data, errors, loading, load }, onOpen }) {
  const tasks = toTasks(data, Date.now());
  const total = tasks.reduce((sum, section) => sum + section.data.length, 0);
  const urgent = tasks.find(section => section.title === 'Urgent')?.data.length || 0;
  const loaded = Object.keys(data).length > 0;
  return <SectionList sections={tasks} keyExtractor={task => task.key} stickySectionHeadersEnabled={false}
    refreshing={loading && loaded} onRefresh={load} contentContainerStyle={styles.list}
    ListHeaderComponent={<View style={{ gap: spacing.sm }}>
      {loaded && total > 0 && <Text accessibilityLiveRegion="polite" style={styles.summary}>
        {total} waiting for you{urgent ? ` · ${urgent} urgent` : ''}
      </Text>}
      {!!errors.length && loaded && <View style={styles.banner}>
        <Text style={{ flex: 1, color: colors.danger }}>Could not load {errors.join(' and ')}.</Text>
        <Button variant="ghost" onPress={load}>Retry</Button>
      </View>}
    </View>}
    renderSectionHeader={({ section }) => <Text accessibilityRole="header" style={[styles.section, section.title === 'Urgent' && { color: colors.warning }]}>
      {section.title} · {section.data.length}</Text>}
    renderItem={({ item }) => <TaskRow task={item} onPress={() => onOpen(item, tasks)} />}
    ListEmptyComponent={loaded && !errors.length ? <View style={styles.clear}>
      <View style={styles.clearIcon}><CheckCircle2 size={28} color={colors.success} /></View>
      <Text style={styles.clearTitle}>You’re all caught up</Text>
      <Text style={styles.clearBody}>New exit requests, complaints and room requests will appear here. Use the tabs above to see past decisions.</Text>
    </View> : <ListState loading={loading} error={errors.length ? `Could not load ${errors.join(' and ')}.` : ''} onRetry={load} />} />;
}

export default function RequestsScreen({ navigation, route }) {
  const { can } = usePermissions();
  const allowed = Object.fromEntries(sections.map(([key, , permission]) => [key, can(permission)]));
  const visible = sections.filter(([key]) => allowed[key]);
  const [selected, choose] = useState(route.params?.kind);
  const inbox = useInbox(allowed);
  const counts = inbox.counts;
  const [openRoom, setOpenRoom] = useState(null);
  useEffect(() => { choose(route.params?.kind); }, [route.params?.kind, route.params?.request]);
  const showTodo = visible.length > 1;
  const kind = selected === 'todo' && showTodo ? 'todo'
    : visible.some(([key]) => key === selected) ? selected : showTodo ? 'todo' : visible[0]?.[0];
  const total = Object.values(counts).reduce((sum, value) => sum + (value || 0), 0);
  const tabs = [...(showTodo ? [['todo', 'To do', total]] : []), ...visible.map(([key, title]) => [key, title, counts[key]])];

  const open = (task, groups) => {
    if (task.type === 'exit') {
      const queue = groups.flatMap(group => group.data).filter(item => item.type === 'exit').map(item => item.id);
      navigation.navigate('ExitApprovalDetail', { id: task.id, queue });
    } else if (task.type === 'complaints') {
      navigation.navigate('WardenRequestDetails', { kind: 'complaints', requestId: task.id });
    } else {
      setOpenRoom(task.id);
      choose('rooms');
    }
  };

  return <Screen>
    <AppHeader title="Requests" settings={false} />
    {tabs.length > 1 && <View style={styles.tabBar}>
      <View style={styles.tabWrap}><QueueTabs items={tabs} value={kind} onChange={key => { if (key === 'todo' && kind !== 'todo') inbox.load(); choose(key); }} /></View>
    </View>}
    {kind === 'todo' && <TodoList inbox={inbox} onOpen={open} />}
    {kind === 'exit' && <ExitApprovalsList navigation={navigation} warden />}
    {kind === 'complaints' && <EmbeddedHeader value={true}><ComplaintManagementScreen navigation={navigation} route={route} /></EmbeddedHeader>}
    {kind === 'rooms' && <EmbeddedHeader value={true}>
      <RoomRequestsScreen navigation={navigation} route={route} openId={openRoom} onOpened={() => setOpenRoom(null)} />
    </EmbeddedHeader>}
  </Screen>;
}

const styles = StyleSheet.create({
  tabBar: { backgroundColor: colors.card, borderBottomWidth: 1, borderBottomColor: colors.border },
  tabWrap: { width: '100%', maxWidth: 720, alignSelf: 'center', paddingHorizontal: spacing.md },
  list: { padding: spacing.lg, paddingBottom: spacing.xl, gap: spacing.md, width: '100%', maxWidth: 720, alignSelf: 'center' },
  summary: { fontSize: 15, fontWeight: '700', color: colors.text },
  banner: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.dangerSoft, borderRadius: radius.sm, paddingLeft: spacing.md },
  section: { fontSize: 13, fontWeight: '700', letterSpacing: 0.3, color: colors.mutedText, marginTop: spacing.md },
  task: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 80, backgroundColor: colors.card,
    borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  urgentTask: { borderColor: colors.warning, borderLeftWidth: 4 },
  taskIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  taskName: { fontSize: 15, lineHeight: 20, fontWeight: '600', color: colors.text },
  taskTitle: { fontSize: 15, lineHeight: 21, fontWeight: '700', color: colors.primaryDark },
  taskDetail: { fontSize: 13, lineHeight: 18, color: colors.mutedText },
  clear: { alignItems: 'center', gap: spacing.sm, paddingVertical: 48, paddingHorizontal: spacing.lg },
  clearIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.successSoft, alignItems: 'center', justifyContent: 'center' },
  clearTitle: { fontSize: 18, fontWeight: '800', color: colors.text },
  clearBody: { fontSize: 14, lineHeight: 20, color: colors.mutedText, textAlign: 'center' },
});
