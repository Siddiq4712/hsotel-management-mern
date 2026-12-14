import TouchableOpacity from './Touchable';
import { useNavigation } from '@react-navigation/native';
import { notificationTarget } from '../../utils/notificationLinks';
import { normalizeRole } from '../../utils/role';
import { Segments } from './ReferenceDesign';
import { Text } from './ReferenceDesign';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, DeviceEventEmitter, Modal, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import { BedDouble, Bell, CalendarCheck, ChevronLeft, DoorOpen, Package, ReceiptText, ShieldAlert, Utensils, WifiOff, Wrench } from 'lucide-react-native';
import { notificationAPI } from '../../api/api';
import { FCM_NOTIFICATION_EVENT } from '../../services/fcm';
import { useAuth } from '../../hooks/useAuth';
import colors from '../../theme/colors';
import {
  formatNotificationTime,
  getNotificationMeta,
  groupNotificationsByDay,
  isNetworkFailure,
  readNotificationCache,
  writeNotificationCache,
} from '../../utils/notifications';
import Button from './Button';

const ICON_MAP = {
  receipt: ReceiptText,
  utensils: Utensils,
  package: Package,
  bell: Bell,
  calendar: CalendarCheck,
  wrench: Wrench,
  bed: BedDouble,
  door: DoorOpen,
  alert: ShieldAlert,
};

const sameNotificationRows = (left, right) => left.length === right.length && left.every((row, index) => {
  const next = right[index];
  return row.id === next?.id
    && row.status === next.status
    && row.title === next.title
    && row.message === next.message
    && row.type === next.type
    && row.createdAt === next.createdAt
    && row.updatedAt === next.updatedAt;
});

function StatusBanner({ title, subtitle }) {
  return (
    <View style={styles.banner} accessibilityRole="text">
      <View style={styles.bannerIconBox}>
        <WifiOff size={20} color={colors.offline} />
      </View>
      <View style={styles.bannerContent}>
        <Text style={styles.bannerTitle}>{title}</Text>
        <Text style={styles.bannerSubtitle}>{subtitle}</Text>
      </View>
    </View>
  );
}

// A new account gets a fresh inbox; requests from an old account cannot populate it.
export default function NotificationBell({inline=false}) {
  const { user } = useAuth();
  const userId = user?.userId ?? user?.id;
  return userId ? <AccountNotifications key={String(userId)} userId={userId} inline={inline} /> : null;
}

export function AccountNotifications({ userId, inline=false }) {
  const navigation=useNavigation();
  const {user}=useAuth();
  const [filter,setFilter]=useState('all');
  const focused = useIsFocused();
  const [appState, setAppState] = useState(AppState.currentState || 'active');
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [unread, setUnread] = useState(0);
  const [total, setTotal] = useState(0);
  const [latestId, setLatestId] = useState(0);
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [selectedFromCache, setSelectedFromCache] = useState(false);
  const page = useRef(1);
  const request = useRef(0);
  const fetching = useRef(0);
  const writing = useRef(false);
  const mounted = useRef(true);
  const liveLoaded = useRef(false);
  const itemsRef = useRef([]);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    mounted.current = true;
    liveLoaded.current = false;
    const subscription = AppState.addEventListener('change', setAppState);
    if (userId) {
      readNotificationCache(AsyncStorage, userId).then(cached => {
        if (!mounted.current || liveLoaded.current || !cached) return;
        setItems(cached.items);
        setUnread(cached.unreadCount);
        setTotal(cached.total);
        setLatestId(cached.latestId);
      });
    }
    return () => { mounted.current = false; request.current++; subscription.remove(); };
  }, [userId]);

  const load = useCallback(async (append = false, background = false) => {
    if (background && (fetching.current || writing.current)) return;
    const version = ++request.current;
    const nextPage = append ? page.current + 1 : 1;
    fetching.current = version;
    if (!background) setLoading(true);
    try {
      const response = await notificationAPI.getNotifications({ status: 'all', page: nextPage, pageSize: 20 });
      if (!mounted.current || version !== request.current) return;
      const data = response.data;
      const rows = data.data || [];
      const keepHistory = background && page.current > 1;
      let mergedRows = rows;
      setItems(current => {
        const next = append
          ? [...current.filter(row => !rows.some(item => item.id === row.id)), ...rows]
          : keepHistory ? [...rows, ...current.filter(row => !rows.some(item => item.id === row.id))] : rows;
        mergedRows = next;
        return sameNotificationRows(current, next) ? current : next;
      });
      page.current = append ? nextPage : keepHistory ? page.current : 1;
      const nextUnread = data.unreadCount || 0;
      const nextTotal = data.total || 0;
      const nextLatestId = data.latestId || 0;
      liveLoaded.current = true;
      setUnread(nextUnread);
      setTotal(nextTotal);
      setLatestId(nextLatestId);
      setOffline(false);
      setError('');
      writeNotificationCache(AsyncStorage, userId, {
        items: mergedRows,
        unreadCount: nextUnread,
        total: nextTotal,
        latestId: nextLatestId,
      });
    } catch (failure) {
      if (!mounted.current || version !== request.current) return;
      if (isNetworkFailure(failure)) {
        setOffline(true);
        setError('');
        if (!itemsRef.current.length && userId) {
          const cached = await readNotificationCache(AsyncStorage, userId);
          if (mounted.current && version === request.current && cached) {
            setItems(cached.items);
            setUnread(cached.unreadCount);
            setTotal(cached.total);
            setLatestId(cached.latestId);
          }
        }
      } else {
        setError(failure.message || 'Unable to load notifications.');
      }
    } finally {
      if (fetching.current === version) fetching.current = 0;
      if (!background && mounted.current && version === request.current) setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!focused || appState !== 'active') {
      request.current++;
      fetching.current = 0;
      setLoading(false);
      if (!focused) setOpen(false);
      return;
    }
    load();
    const timer = setInterval(() => load(false, true), 30000);
    const pushSub = DeviceEventEmitter.addListener(FCM_NOTIFICATION_EVENT, (event) => {
      load(false, true);
      if (event?.action === 'opened') setOpen(false);
    });
    return () => { request.current++; fetching.current = 0; clearInterval(timer); pushSub.remove(); };
  }, [focused, appState, load]);

  const read = async item => {
    setSelected(item);
    setSelectedFromCache(offline);
    if (item.status === 'read' || offline) return;
    if(writing.current){
      try{await notificationAPI.markRead(item.id);}
      catch{if(mounted.current)setError('Unable to mark this notification as read.');return;}
      if(mounted.current)load();
      return;
    }
    writing.current = true;
    request.current++;
    fetching.current = 0;
    setLoading(false);
    setWorking(true);
    try {
      await notificationAPI.markRead(item.id);
      if (!mounted.current) return;
      const updatedItems = itemsRef.current.map(row => row.id === item.id ? { ...row, status: 'read' } : row);
      const nextUnread = Math.max(0, unread - 1);
      setItems(updatedItems);
      setUnread(nextUnread);
      setSelected(current => current && current.id === item.id ? { ...current, status: 'read' } : current);
      writeNotificationCache(AsyncStorage, userId, {
        items: updatedItems,
        unreadCount: nextUnread,
        total,
        latestId,
      });
      await load(false, true);
    } catch (failure) {
      if (!mounted.current) return;
      if (isNetworkFailure(failure)) {
        setOffline(true);
        setSelectedFromCache(true);
        setError('');
      } else {
        setError(failure.message || 'Unable to mark this notification as read.');
      }
    } finally {
      writing.current = false;
      if (mounted.current) setWorking(false);
    }
  };

  const readAll = async () => {
    if (writing.current || !unread || loading || offline) return;
    writing.current = true;
    request.current++;
    fetching.current = 0;
    setWorking(true);
    try {
      await notificationAPI.markAllRead({ throughId: latestId });
      if (mounted.current) await load();
    } catch (failure) {
      if (!mounted.current) return;
      if (isNetworkFailure(failure)) {
        setOffline(true);
        setError('');
      } else {
        setError(failure.message || 'Unable to mark notifications as read.');
      }
    } finally {
      writing.current = false;
      if (mounted.current) setWorking(false);
    }
  };

  const show = () => {
    setOpen(true);
    setSelected(null);
    setSelectedFromCache(false);
    if (!fetching.current && !writing.current) load(false, itemsRef.current.length > 0);
  };

  const closeOrBack = () => {
    if (selected) {
      setSelected(null);
      setSelectedFromCache(false);
      setError('');
    } else {
      setOpen(false);
    }
  };

  const target=notificationTarget(normalizeRole(user?.role),selected);
  const sections = useMemo(() => groupNotificationsByDay(filter==='all'?items:items.filter(item=>item.status==='unread')), [items,filter]);
  const selectedMeta = useMemo(() => selected ? getNotificationMeta(selected.type) : null, [selected]);
  const selectedTime = useMemo(
    () => selected?.createdAt ? formatNotificationTime(selected.createdAt, new Date(), { detailed: true }) : '',
    [selected]
  );

  const bell = (
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={`Notifications${unread ? `, ${unread} unread` : ''}`}
        accessibilityState={{ expanded: open }}
        onPress={show}
        style={styles.bell}
      >
        <Bell size={21} color={colors.primary} />
        {unread > 0 && (
          <View pointerEvents="none" style={styles.badge}>
            <Text allowSmallText style={styles.badgeText}>{unread > 99 ? '99+' : unread}</Text>
          </View>
        )}
      </TouchableOpacity>);
  const content=(<SafeAreaView edges={inline?[]:['top', 'left', 'right', 'bottom']} style={styles.page}>
          <View style={styles.header}>
            {(!inline||selected)&&<TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={selected ? 'Back to notifications' : 'Close notifications'}
              onPress={closeOrBack}
              style={styles.backButton}
            >
              <ChevronLeft size={24} color={colors.text} />
            </TouchableOpacity>}
            <Text accessibilityRole="header" style={styles.headerTitle}>
              {selected ? 'Notification' : 'Notifications'}
            </Text>
            {!selected && unread > 0 && !offline && (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Mark all notifications as read"
                disabled={working || loading}
                onPress={readAll}
                style={[styles.markAllBtn, (working || loading) && styles.markAllDisabled]}
              >
                <Text style={styles.markAllText}>Mark all read</Text>
              </TouchableOpacity>
            )}
          </View>

          {!selected&&<Segments value={filter} onChange={setFilter} items={[['all','All'],['unread','Unread']]}/>}
          {selected ? (
            <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
              {(offline || selectedFromCache) && (
                <StatusBanner
                  title="Saved notification"
                  subtitle="You can read this message offline."
                />
              )}
              <View style={styles.detailCard}>
                <Text style={styles.detailTitle}>{selected.title}</Text>
                <Text style={styles.detailMeta}>
                  {selectedMeta?.category}
                  {selectedTime ? ` · ${selectedTime}` : ''}
                </Text>
                <View style={styles.detailDivider} />
                <Text selectable style={styles.detailBody}>{selected.message}</Text>
                {target&&!offline&&<Button onPress={()=>{setOpen(false);setSelected(null);navigation.navigate(target.screen,target.params);}}>{target.label}</Button>}
                {!!error && !offline && <Text style={styles.errorText}>{error}</Text>}
              </View>
            </ScrollView>
          ) : (
            <ScrollView
              style={styles.flex}
              contentContainerStyle={styles.content}
              refreshControl={(
                <RefreshControl
                  refreshing={loading}
                  onRefresh={() => !working && load()}
                  tintColor={colors.primary}
                  colors={[colors.primary]}
                />
              )}
            >
              {offline && (
                <StatusBanner
                  title="You’re offline"
                  subtitle="You can read saved alerts. Connect to the internet to receive new notifications."
                />
              )}

              {!!error && !offline && (
                <View style={styles.errorCard}>
                  <Text style={styles.errorText}>{error}</Text>
                  <Button variant="secondary" disabled={loading || working} onPress={() => load()}>
                    Retry
                  </Button>
                </View>
              )}

              {loading && !items.length ? (
                <View style={styles.empty}>
                  <ActivityIndicator size="large" color={colors.primary} />
                  <Text style={styles.emptySubtitle}>Loading notifications…</Text>
                </View>
              ) : !sections.length && (!error || offline) ? (
                <View style={styles.empty}>
                  <View style={styles.emptyIconBox}>
                    <Bell size={28} color={colors.mutedText} />
                  </View>
                  <Text style={styles.emptyTitle}>
                    {offline ? 'No saved notifications' : 'No notifications yet'}
                  </Text>
                  <Text style={styles.emptySubtitle}>
                    {offline
                      ? 'Connect to the internet to receive new notifications.'
                      : 'Updates about mess bills, dining, leaves and campus notices will appear here.'}
                  </Text>
                </View>
              ) : (
                sections.map((section, sectionIndex) => (
                  <View key={section.key} style={[styles.section, sectionIndex > 0 && styles.sectionSpaced]}>
                    <View style={styles.sectionHeader}>
                      <Text accessibilityRole="header" style={styles.sectionTitle}>{section.title}</Text>
                      {section.unreadCount > 0 && (
                        <View style={styles.unreadPill}>
                          <Text style={styles.unreadPillText}>{section.unreadCount} unread</Text>
                        </View>
                      )}
                    </View>

                    <View style={styles.groupCard}>
                      {section.items.map((item, itemIndex) => {
                        const isUnread = item.status === 'unread';
                        const meta = getNotificationMeta(item.type);
                        const IconComponent = ICON_MAP[meta.icon] || Bell;
                        const timeLabel = formatNotificationTime(item.createdAt);

                        return (
                          <TouchableOpacity
                            key={String(item.id)}
                            accessibilityRole="button"
                            accessibilityLabel={`${isUnread ? 'Unread' : 'Read'} notification: ${item.title}`}

                            activeOpacity={0.7}
                            onPress={() => read(item)}
                            style={[styles.rowItem, itemIndex > 0 && styles.rowDivider]}
                          >
                            <View style={[styles.rowIconBox, isUnread ? styles.rowIconUnread : styles.rowIconRead]}>
                              <IconComponent size={20} color={isUnread ? colors.primary : colors.mutedText} />
                            </View>
                            <View style={styles.rowBody}>
                              <View style={styles.rowTitleLine}>
                                <Text style={[styles.rowTitle, !isUnread && styles.rowTitleRead]}>{item.title}</Text>
                                {isUnread && <View style={styles.unreadDot} />}
                              </View>
                              <Text numberOfLines={2} style={styles.rowMessage}>{item.message}</Text>
                              <Text style={styles.rowMeta}>
                                <Text style={styles.rowCategory}>{meta.category}</Text>
                                {timeLabel ? ` · ${timeLabel}` : ''}
                              </Text>
                            </View>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                ))
              )}

              {!offline && items.length < total && (
                <Button
                  variant="secondary"
                  disabled={working || loading}
                  onPress={() => load(true)}
                  style={styles.loadMore}
                >
                  Load more
                </Button>
              )}
            </ScrollView>
          )}
    </SafeAreaView>);
  return inline ? content : <>{bell}<Modal visible={open} animationType="slide" onRequestClose={closeOrBack}>{content}</Modal></>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  bell: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 24 },
  badge: {
    position: 'absolute',
    top: 2,
    right: 0,
    minWidth: 19,
    height: 19,
    paddingHorizontal: 4,
    borderRadius: 10,
    backgroundColor: colors.danger,
    borderWidth: 2,
    borderColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: colors.card, fontSize: 10, fontWeight: '700' },
  page: { flex: 1, backgroundColor: colors.background },
  header: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 4,
    backgroundColor: colors.background,
  },
  backButton: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  headerTitle: { flex: 1, fontSize: 21, lineHeight: 28, fontWeight: '700', color: colors.text },
  markAllBtn: { minHeight: 48, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  markAllDisabled: { opacity: 0.45 },
  markAllText: { fontSize: 13, fontWeight: '600', color: colors.primary },
  content: { padding: 16, paddingTop: 10, paddingBottom: 32, gap: 16 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: colors.offlineSoft,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    padding: 14,
  },
  bannerIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerContent: { flex: 1, minWidth: 0, gap: 3 },
  bannerTitle: { fontSize: 15, lineHeight: 21, fontWeight: '700', color: colors.offline },
  bannerSubtitle: { fontSize: 13, lineHeight: 19, color: colors.offline },
  section: { gap: 10 },
  sectionSpaced: { marginTop: 4 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 2 },
  sectionTitle: { fontSize: 15, lineHeight: 22, fontWeight: '700', color: colors.text },
  unreadPill: {
    backgroundColor: colors.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  unreadPillText: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: colors.primary },
  groupCard: {
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  rowItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 15,
    backgroundColor: colors.card,
  },
  rowDivider: { borderTopWidth: 1, borderTopColor: colors.border },
  rowIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  rowIconUnread: { backgroundColor: colors.primarySoft },
  rowIconRead: { backgroundColor: colors.surface },
  rowBody: { flex: 1, minWidth: 0, gap: 4 },
  rowTitleLine: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  rowTitle: { flex: 1, minWidth: 0, fontSize: 15, lineHeight: 21, fontWeight: '700', color: colors.text },
  rowTitleRead: { fontWeight: '600' },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.primary, marginTop: 7 },
  rowMessage: { fontSize: 13, lineHeight: 19, color: colors.mutedText },
  rowMeta: { fontSize: 12, lineHeight: 17, color: colors.mutedText, marginTop: 2 },
  rowCategory: { fontWeight: '600', color: colors.mutedText },
  detailCard: {
    backgroundColor: colors.card,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 20,
  },
  detailTitle: { fontSize: 22, lineHeight: 30, fontWeight: '700', color: colors.text },
  detailMeta: { fontSize: 13, lineHeight: 19, color: colors.mutedText, marginTop: 6 },
  detailDivider: { height: 1, backgroundColor: colors.border, marginVertical: 16 },
  detailBody: { fontSize: 15, lineHeight: 24, color: colors.text },
  errorCard: {
    padding: 14,
    borderRadius: 14,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.dangerTint,
    gap: 10,
  },
  errorText: { color: colors.danger, fontSize: 14, lineHeight: 21, marginTop: 8 },
  empty: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingVertical: 48, paddingHorizontal: 24 },
  emptyIconBox: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: { fontSize: 16, lineHeight: 22, color: colors.text, textAlign: 'center', fontWeight: '700' },
  emptySubtitle: { fontSize: 13, lineHeight: 20, color: colors.mutedText, textAlign: 'center' },
  loadMore: { marginTop: 4 },
});
