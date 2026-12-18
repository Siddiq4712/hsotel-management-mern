import TouchableOpacity from '../common/Touchable';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Modal, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DoorOpen, X } from 'lucide-react-native';
import { wardenAPI } from '../../api/api';
import colors from '../../theme/colors';
import Button from '../common/Button';
import Card from '../common/Card';
import { Text, ui } from '../common/ReferenceDesign';
import { SearchField } from './WardenUI';

const TABS = [
  ['types', 'Room Types'],
  ['batches', 'Batches'],
  ['rooms', 'Rooms'],
];

const STATUS_FILTERS = [
  ['all', 'All'],
  ['full', 'Full'],
  ['partial', 'Partial'],
  ['empty', 'Empty'],
  ['unavailable', 'Unavailable'],
];

const STATUS_BADGE = {
  unavailable: { label: 'Unavailable', bg: colors.warningSoft, fg: colors.warning },
  full: { label: 'Full', bg: colors.primarySoft, fg: colors.primary },
  partial: { label: 'Partial', bg: colors.warningSoft, fg: colors.warning },
  empty: { label: 'Empty', bg: colors.successSoft, fg: colors.success },
};

export default function RoomOccupancyDetailsModal({ visible, onClose, stats, navigation, fetchRoomDetails = wardenAPI.getRoomOccupancy, renderRoomActions = null }) {
  const analysis = stats?.roomAnalysis;
  const summary = analysis?.summary || stats || {};
  const byRoomType = analysis?.byRoomType || [];
  const byBatch = analysis?.byBatch || [];

  const [activeTab, setActiveTab] = useState('types');
  const [statusFilter, setStatusFilter] = useState('all');
  const [roomTypeFilter, setRoomTypeFilter] = useState({ id: 'all', name: '' });
  const [search, setSearch] = useState('');
  const [rooms, setRooms] = useState([]);
  const [roomsLoading, setRoomsLoading] = useState(false);
  const [roomsError, setRoomsError] = useState('');

  const loadRooms = useCallback(async (nextStatus = statusFilter, nextTypeId = roomTypeFilter.id, nextSearch = search) => {
    setRoomsLoading(true);
    setRoomsError('');
    try {
      const params = {};
      if (nextStatus !== 'all') params.status = nextStatus;
      if (nextTypeId !== 'all') params.room_type_id = nextTypeId;
      if (nextSearch.trim()) params.search = nextSearch.trim();
      const res = await fetchRoomDetails(params);
      setRooms(res?.data?.data || []);
    } catch (error) {
      setRoomsError(error?.response?.data?.message || 'Unable to load room occupancy details.');
    } finally {
      setRoomsLoading(false);
    }
  }, [statusFilter, roomTypeFilter.id, search, fetchRoomDetails]);

  useEffect(() => {
    if (visible && activeTab === 'rooms') {
      loadRooms();
    }
  }, [visible, activeTab, statusFilter, roomTypeFilter.id, loadRooms]);

  const inspectRoomType = (roomTypeId, roomTypeName) => {
    const val = roomTypeId !== null && roomTypeId !== undefined ? String(roomTypeId) : 'all';
    setRoomTypeFilter({ id: val, name: roomTypeName || '' });
    setStatusFilter('all');
    setActiveTab('rooms');
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <View style={styles.headerTitleRow}>
            <View style={styles.headerIcon}>
              <DoorOpen size={20} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.headerTitle}>Room occupancy analysis</Text>
              <Text style={ui.small}>
                {summary.occupiedRooms ?? 0} of {summary.totalRooms ?? 0} active rooms occupied ({summary.roomOccupancyRate ?? 0}%)
              </Text>
            </View>
          </View>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Close room occupancy analysis"
            onPress={onClose}
            style={styles.closeBtn}
          >
            <X size={20} color={colors.text} />
          </TouchableOpacity>
        </View>

        <View style={styles.tabBar}>
          {TABS.map(([key, label]) => {
            const active = activeTab === key;
            return (
              <TouchableOpacity
                key={key}
                onPress={() => setActiveTab(key)}
                style={[styles.tabPill, active && styles.tabPillActive]}
              >
                <Text style={[styles.tabText, active && styles.tabTextActive]}>{label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <ScrollView contentContainerStyle={styles.content}>
          <Card style={styles.summaryCard}>
            <View style={styles.summaryGrid}>
              {[
                ['Total', summary.totalRooms ?? 0],
                ['Full', summary.fullRooms ?? 0],
                ['Partial', summary.partiallyOccupiedRooms ?? 0],
                ['Empty', summary.emptyRooms ?? summary.availableRooms ?? 0],
                ['Open rooms', summary.roomsWithVacancy ?? 0],
                ['Unallotted', summary.unallottedStudents ?? 0],
              ].map(([label, value]) => (
                <View key={label} style={styles.summaryTile}>
                  <Text style={styles.summaryValue}>{value}</Text>
                  <Text style={styles.summaryLabel}>{label}</Text>
                </View>
              ))}
            </View>
          </Card>

          {activeTab === 'types' && (
            <View style={styles.list}>
              {byRoomType.length === 0 ? (
                <Card><Text style={ui.description}>No room type breakdown available.</Text></Card>
              ) : byRoomType.map((row) => (
                <Card key={`${row.hostelId}-${row.roomTypeId}`} style={styles.itemCard}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.itemTitle}>{row.roomTypeName} ({row.capacity}-bed)</Text>
                    <Text style={styles.rateTag}>{row.occupancyRate ?? 0}% occupied</Text>
                  </View>
                  <Text style={ui.small}>
                    Total {row.totalRooms} • Full {row.fullRooms} • Partial {row.partiallyOccupiedRooms} • Empty {row.emptyRooms}
                  </Text>
                  <View style={styles.progressTrack}>
                    <View style={[styles.progressFill, { width: `${row.occupancyRate ?? 0}%` }]} />
                  </View>
                  <View style={styles.rowBetween}>
                    <Text style={styles.metaText}>{row.openSlots ?? 0} open slots remaining</Text>
                    <TouchableOpacity onPress={() => inspectRoomType(row.roomTypeId, row.roomTypeName)}>
                      <Text style={styles.linkText}>Inspect rooms →</Text>
                    </TouchableOpacity>
                  </View>
                </Card>
              ))}
            </View>
          )}

          {activeTab === 'batches' && (
            <View style={styles.list}>
              {byBatch.length === 0 ? (
                <Card><Text style={ui.description}>No active student batches found.</Text></Card>
              ) : byBatch.map((row) => (
                <Card key={`${row.hostelId}-${row.sessionId ?? 'none'}`} style={styles.itemCard}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.itemTitle}>{row.batchName}</Text>
                    {!!row.college && <Text style={styles.rateTag}>{String(row.college).toUpperCase()}</Text>}
                  </View>
                  <Text style={ui.small}>
                    Active {row.activeStudents} • Allotted {row.allottedStudents} • Unallotted {row.unallottedStudents}
                  </Text>
                </Card>
              ))}
            </View>
          )}

          {activeTab === 'rooms' && (
            <View style={styles.list}>
              <View style={styles.filterRow}>
                {STATUS_FILTERS.map(([key, label]) => {
                  const active = statusFilter === key;
                  return (
                    <TouchableOpacity
                      key={key}
                      onPress={() => setStatusFilter(key)}
                      style={[styles.filterChip, active && styles.filterChipActive]}
                    >
                      <Text style={[styles.filterText, active && styles.filterTextActive]}>{label}</Text>
                    </TouchableOpacity>
                  );
                })}
                {roomTypeFilter.id !== 'all' && (
                  <TouchableOpacity
                    onPress={() => setRoomTypeFilter({ id: 'all', name: '' })}
                    style={[styles.filterChip, styles.filterChipActive]}
                  >
                    <Text style={styles.filterTextActive}>{roomTypeFilter.name || `Type ${roomTypeFilter.id}`} ×</Text>
                  </TouchableOpacity>
                )}
              </View>

              <SearchField
                placeholder="Search room number"
                value={search}
                onChangeText={setSearch}
                onSubmitEditing={() => loadRooms(statusFilter, roomTypeFilter.id, search)}
                returnKeyType="search"
              />

              {roomsLoading ? (
                <Card style={styles.centered}><ActivityIndicator color={colors.primary} /></Card>
              ) : roomsError ? (
                <Card style={{ gap: 10 }}>
                  <Text style={ui.description}>{roomsError}</Text>
                  <Button variant="secondary" onPress={() => loadRooms()}>Retry</Button>
                </Card>
              ) : rooms.length === 0 ? (
                <Card><Text style={ui.description}>No matching rooms found.</Text></Card>
              ) : rooms.map((room) => {
                const badge = STATUS_BADGE[room.status] || STATUS_BADGE.empty;
                return (
                  <Card key={room.id} style={styles.itemCard}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.itemTitle}>
                        Room {room.room_number} • {room.roomTypeName}
                      </Text>
                      <View style={[styles.badge, { backgroundColor: badge.bg }]}>
                        <Text style={[styles.badgeText, { color: badge.fg }]}>{badge.label}</Text>
                      </View>
                    </View>
                    <Text style={ui.small}>
                      {room.occupied}/{room.capacity} occupied ({room.openSlots} open)
                    </Text>
                    {room.occupants?.length > 0 && (
                      <Text style={styles.metaText}>
                        Occupants: {room.occupants.map((o) => (o.roll_number ? `${o.roll_number} (${o.userName})` : o.userName)).join(', ')}
                      </Text>
                    )}
                    {renderRoomActions?.(room, loadRooms)}
                  </Card>
                );
              })}
            </View>
          )}

          {navigation && (
            <Button
              variant="secondary"
              onPress={() => {
                onClose();
                navigation.navigate('More', { screen: 'Rooms', initial: false });
              }}
            >
              <Text style={{ color: colors.primary, fontWeight: '700' }}>Manage rooms & allotment</Text>
            </Button>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: 10,
  },
  headerTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  headerIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontSize: 17, fontWeight: '800', color: colors.text },
  closeBtn: { padding: 8, borderRadius: 10, backgroundColor: colors.surface },
  tabBar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 10,
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  tabPill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: colors.surface,
    alignItems: 'center',
  },
  tabPillActive: { backgroundColor: colors.primarySoft },
  tabText: { fontSize: 12, fontWeight: '700', color: colors.mutedText },
  tabTextActive: { color: colors.primary },
  content: { padding: 18, gap: 14 },
  summaryCard: { padding: 14 },
  summaryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  summaryTile: {
    flexBasis: '30%',
    flexGrow: 1,
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 10,
    alignItems: 'center',
  },
  summaryValue: { fontSize: 18, fontWeight: '800', color: colors.text },
  summaryLabel: { fontSize: 11, color: colors.mutedText, marginTop: 2 },
  list: { gap: 10 },
  itemCard: { gap: 8, padding: 14 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  itemTitle: { fontSize: 14, fontWeight: '700', color: colors.text, flex: 1 },
  rateTag: { fontSize: 12, fontWeight: '700', color: colors.primary },
  progressTrack: { height: 7, borderRadius: 4, backgroundColor: colors.surface, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: colors.primary, borderRadius: 4 },
  metaText: { fontSize: 12, color: colors.mutedText, lineHeight: 18 },
  linkText: { fontSize: 12, fontWeight: '700', color: colors.primary },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  filterChipActive: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  filterText: { fontSize: 12, fontWeight: '600', color: colors.mutedText },
  filterTextActive: { color: colors.primary, fontWeight: '700' },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10 },
  badgeText: { fontSize: 11, fontWeight: '700' },
  centered: { minHeight: 90, alignItems: 'center', justifyContent: 'center' },
});
