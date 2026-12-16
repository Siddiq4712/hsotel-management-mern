import React, { useState } from 'react';
import { View, ScrollView, RefreshControl, StyleSheet, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import DateTimePicker from '@react-native-community/datetimepicker';
import { CalendarDays, ChevronRight, Inbox } from 'lucide-react-native';
import moment from 'moment';
import AppHeader from '../common/AppHeader';
import Card from '../common/Card';
import Touchable from '../common/Touchable';
import { Text, useEmbeddedHeader } from '../common/ReferenceDesign';
import { ErrorState, SkeletonRows } from '../common/States';
import StatusPill from '../common/StatusPill';
import { StudentIdentity } from './WardenUI';
import { useAuth } from '../../hooks/useAuth';
import colors from '../../theme/colors';
import { radius, spacing } from '../../theme/layout';

// One scaffold for every warden section page: back header, one title, one primary action.
export default function WardenPage({ title, subtitle, action, footer, children, refreshing = false, onRefresh, scroll = true }) {
  const embedded = useEmbeddedHeader();
  const { user } = useAuth();
  const body = scroll
    ? <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh}
        tintColor={colors.primary} colors={[colors.primary]} /> : undefined}>{children}</ScrollView>
    : <View style={[styles.content, styles.fill]}>{children}</View>;
  return <SafeAreaView edges={['left', 'right']} style={styles.page}>
    {!embedded && <AppHeader back title={title} subtitle={subtitle ?? user?.hostel?.name} settings={false} actions={action} />}
    {body}
    {!!footer && <SafeAreaView edges={['bottom']} style={styles.footer}>{footer}</SafeAreaView>}
  </SafeAreaView>;
}

// Loading, error and empty states in one place so every list behaves the same.
export function ListState({ loading, error, onRetry, empty, emptyTitle, emptyBody, emptyAction, children }) {
  if (loading) return <SkeletonRows count={3} />;
  if (error) return <Card><ErrorState message={error} onRetry={onRetry} /></Card>;
  if (empty) return <Card style={styles.empty}>
    <View style={styles.emptyIcon}><Inbox size={22} color={colors.mutedText} /></View>
    <Text style={styles.emptyTitle}>{emptyTitle}</Text>
    {!!emptyBody && <Text style={styles.emptyBody}>{emptyBody}</Text>}
    {emptyAction}
  </Card>;
  return children;
}

// A person row: initials, name, one line of detail, status and an optional action area.
export function RecordRow({ name, meta, status, statusDomain, trailing, onPress, children, accessibilityLabel }) {
  const content = <>
    <View style={styles.rowTop}>
      <StudentIdentity name={name} meta={meta} style={{ flex: 1 }} />
      {status ? <StatusPill domain={statusDomain} status={status} /> : trailing}
      {onPress && <ChevronRight size={18} color={colors.mutedText} />}
    </View>
    {children}
  </>;
  return onPress
    ? <Touchable accessibilityRole="button" accessibilityLabel={accessibilityLabel || name} onPress={onPress} style={styles.row}>{content}</Touchable>
    : <View style={styles.row}>{content}</View>;
}

export function Field({ label, hint, error, required = true, children }) {
  return <View style={{ gap: 6 }}>
    <Text style={styles.label}>{label}{required ? <Text style={{ color: colors.danger }}> *</Text> : null}</Text>
    {children}
    {!!error && <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
    {!error && !!hint && <Text style={styles.hint}>{hint}</Text>}
  </View>;
}

export const fieldStyle = { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.sm, paddingHorizontal: 14 };

// Calendar picker in place of typed YYYY-MM-DD text. The value stays YYYY-MM-DD.
export function DateField({ value, onChange, placeholder = 'Choose a date', minimumDate, accessibilityLabel }) {
  const [open, setOpen] = useState(false);
  return <>
    <Touchable accessibilityRole="button" accessibilityLabel={accessibilityLabel || placeholder} onPress={() => setOpen(true)}
      style={[fieldStyle, styles.date]}>
      <CalendarDays size={18} color={colors.mutedText} />
      <Text style={[styles.dateText, !value && { color: colors.mutedText }]}>{value ? moment(value).format('ddd, D MMM YYYY') : placeholder}</Text>
    </Touchable>
    {open && <DateTimePicker mode="date" value={value ? moment(value).toDate() : new Date()} minimumDate={minimumDate}
      display={Platform.OS === 'ios' ? 'inline' : 'default'}
      onChange={(event, date) => { setOpen(false); if (event.type !== 'dismissed' && date) onChange(moment(date).format('YYYY-MM-DD')); }} />}
  </>;
}

export function StatTiles({ items }) {
  return <View style={styles.tiles}>{items.map(([label, value, tone = 'text']) =>
    <View key={label} style={styles.tile} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text adjustsFontSizeToFit numberOfLines={1} style={[styles.tileValue, { color: colors[tone] || colors.text }]}>{value}</Text>
      <Text style={styles.tileLabel}>{label}</Text>
    </View>)}</View>;
}

export function Steps({ steps, current }) {
  return <View style={styles.steps} accessibilityLabel={`Step ${current} of ${steps.length}: ${steps[current - 1]}`}>
    {steps.map((step, index) => {
      const state = index + 1 < current ? 'done' : index + 1 === current ? 'current' : 'next';
      return <View key={step} style={styles.step}>
        <View style={[styles.stepBar, state !== 'next' && { backgroundColor: colors.primary }]} />
        <Text style={[styles.stepText, state === 'current' && { color: colors.primary, fontWeight: '700' }]}>{index + 1}. {step}</Text>
      </View>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, paddingBottom: 32, gap: spacing.md },
  fill: { flex: 1, paddingBottom: spacing.lg },
  footer: { backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.border, padding: spacing.md, gap: spacing.sm },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 28 },
  emptyIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: colors.text, textAlign: 'center' },
  emptyBody: { fontSize: 13, lineHeight: 19, color: colors.mutedText, textAlign: 'center' },
  row: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: 14, gap: 10 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 36 },
  label: { fontSize: 13, fontWeight: '600', color: colors.text },
  hint: { fontSize: 12, lineHeight: 17, color: colors.mutedText },
  error: { fontSize: 12, lineHeight: 17, color: colors.danger },
  date: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10 },
  dateText: { fontSize: 15, color: colors.text },
  tiles: { flexDirection: 'row', gap: spacing.sm },
  tile: { flex: 1, minWidth: 0, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: 12, gap: 2 },
  tileValue: { fontSize: 20, fontWeight: '800' },
  tileLabel: { fontSize: 12, color: colors.mutedText },
  steps: { flexDirection: 'row', gap: 8 },
  step: { flex: 1, gap: 6 },
  stepBar: { height: 4, borderRadius: 2, backgroundColor: colors.border },
  stepText: { fontSize: 12, color: colors.mutedText },
});
