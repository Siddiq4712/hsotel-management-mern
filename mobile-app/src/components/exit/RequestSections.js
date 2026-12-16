import React from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { ClipboardCheck, DoorOpen, FileText, Route, Utensils } from 'lucide-react-native';
import { Text } from '../common/ReferenceDesign';
import Card from '../common/Card';
import StatusPill from '../common/StatusPill';
import Touchable from '../common/Touchable';
import colors from '../../theme/colors';

const icons = { 'Checkout': DoorOpen, 'Leave letter': FileText, 'Gate pass': Route, 'Mess reduction': Utensils };
export const applicationIcon = name => icons[name] || ClipboardCheck;

// Shared section header: one title size for every section on a request page.
export function SectionTitle({ title, detail, right }) {
  return <View style={s.titleRow}>
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text accessibilityRole="header" style={s.title}>{title}</Text>
      {!!detail && <Text style={s.muted}>{detail}</Text>}
    </View>
    {right}
  </View>;
}

// Trip details: one card, label-over-value rows, the phone number paired with a single Call action.
export function TripContact({ trip, place = false }) {
  const phone = String(trip.contact || '').trim();
  const reason = String(trip.reason || '').trim();
  const destination = place && trip.destination ? [trip.destination, trip.purpose].filter(Boolean).join(' · ') : '';
  if (!phone && !reason && !destination) return null;
  return <Card style={s.card}>
    <SectionTitle title="Trip details" />
    {!!destination && <View style={s.field}>
      <Text style={s.caption}>Going to</Text>
      <Text selectable style={s.value}>{destination}</Text>
    </View>}
    {!!phone && <View style={[s.field, s.contactRow]}>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={s.caption}>Contact during the trip</Text>
        <Text selectable style={s.phone}>{phone}</Text>
      </View>
      <Touchable accessibilityRole="button" accessibilityLabel={'Call ' + phone}
        onPress={() => Linking.openURL('tel:' + phone.replace(/[^\d+]/g, '')).catch(() => {})} style={s.call}>
        <Text style={s.callText}>Call</Text>
      </Touchable>
    </View>}
    {!!reason && <View style={s.field}>
      <Text style={s.caption}>Reason</Text>
      <Text selectable style={s.reason}>{reason}</Text>
    </View>}
  </Card>;
}

/**
 * items: [{ key, name, status, detail, feedback, leading, children }]
 * detail is the "Awaiting …" line; children holds per-item actions (upload, attachment, select).
 */
export function ApplicationList({ items, title = 'Applications', note, children }) {
  const done = items.filter(item => item.status === 'Approved').length;
  return <Card style={s.card}>
    <SectionTitle title={title} detail={note}
      right={items.length > 1 ? <Text style={s.counter}>{done} of {items.length} approved</Text> : null} />
    {children}
    <View style={s.appList}>
      {items.map((item, index) => {
        const Icon = applicationIcon(item.name);
        return <View key={item.key || item.name} style={[s.app, index > 0 && s.divider]}>
          <View style={s.appHead}>
            {item.leading}
            <View style={s.tile}><Icon size={18} color={colors.primary} /></View>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={s.value}>{item.name}</Text>
              {!!item.detail && <Text style={s.muted}>{item.detail}</Text>}
            </View>
            <StatusPill compact domain="exit" status={item.status} />
          </View>
          {!!item.feedback && <View style={s.feedback}>
            <Text style={s.feedbackLabel}>Approver's note</Text>
            <Text style={s.feedbackText}>{item.feedback}</Text>
          </View>}
          {item.children}
        </View>;
      })}
    </View>
  </Card>;
}

export { default as Timeline } from '../common/Timeline';

const s = StyleSheet.create({
  card: { padding: 16, gap: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 17, lineHeight: 23, fontWeight: '700', color: colors.text },
  muted: { fontSize: 13, lineHeight: 18, color: colors.mutedText },
  caption: { fontSize: 12, lineHeight: 16, color: colors.mutedText },
  value: { fontSize: 15, lineHeight: 21, fontWeight: '600', color: colors.text },
  body: { fontSize: 15, lineHeight: 22, color: colors.text },
  divider: { borderTopWidth: 1, borderColor: colors.border },
  tile: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  field: { gap: 4 },
  contactRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  phone: { fontSize: 17, lineHeight: 23, fontWeight: '700', color: colors.text, letterSpacing: 0.3 },
  reason: { fontSize: 15, lineHeight: 22, color: colors.text, backgroundColor: colors.surface, borderRadius: 10, padding: 12 },
  call: { minHeight: 44, minWidth: 72, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18,
    borderRadius: 999, backgroundColor: colors.primarySoft },
  callText: { fontSize: 14, fontWeight: '700', color: colors.primary },
  counter: { fontSize: 12, fontWeight: '700', color: colors.primary, backgroundColor: colors.primarySoft, borderRadius: 999,
    paddingHorizontal: 10, paddingVertical: 4 },
  appList: { marginTop: -4 },
  app: { gap: 10, paddingVertical: 12 },
  appHead: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 40 },
  feedback: { backgroundColor: colors.warningSoft, borderRadius: 10, padding: 12, gap: 2 },
  feedbackLabel: { fontSize: 12, fontWeight: '700', color: colors.warning },
  feedbackText: { fontSize: 14, lineHeight: 20, color: colors.text },
});
