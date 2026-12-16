import { WardenExitCard } from '../../screens/exit/ExitStaff';
import React, { useCallback, useRef, useState } from 'react';
import { View, ActivityIndicator, StyleSheet } from 'react-native';
import useAfterPaintFocusEffect from '../../hooks/useAfterPaintFocusEffect';
import moment from 'moment';
import { getDashboardResource } from '../../api/api';
import { trendDates, buildAttendanceTrend } from '../../utils/wardenDashboard';
import { Text, SectionTitle, ui } from '../common/ReferenceDesign';
import Card from '../common/Card';
import Button from '../common/Button';
import colors from '../../theme/colors';

export default function WardenHomeDetails({ navigation, refreshToken = 0, approvals, pending, between = null }) {
  const serial = useRef(0);
  const previousRefresh = useRef(refreshToken);
  const loaded = useRef(false);
  const sources = useRef([]);
  const sourcesDay = useRef(null);
  const [trend, setTrend] = useState([]);
  const [loading, setLoading] = useState(true), [trendError, setTrendError] = useState(false);
  const today = moment().format('YYYY-MM-DD');
  const load = useCallback(async (force = false) => {
    const request = ++serial.current;
    if (!loaded.current || force === true) setLoading(true);
    setTrendError(false);
    const dates = trendDates(today);
    const months = [...new Set(dates.map(date => date.slice(0, 7)))];
    const results = await Promise.allSettled([
      ...months.map(month => getDashboardResource('/warden/attendance', { view: 'monthly', year: Number(month.slice(0, 4)), month: Number(month.slice(5, 7)) }, { force })),
    ]);
    if (request !== serial.current) return;
    const nextSources = results.map(result => result.status === 'fulfilled' ? result.value.data.data : undefined);
    if (loaded.current && sourcesDay.current === today && nextSources.length === sources.current.length
      && results.every(result => result.status === 'fulfilled')
      && nextSources.every((source, index) => source === sources.current[index])) {
      setLoading(false);
      return;
    }
    sources.current = nextSources;
    sourcesDay.current = today;
    loaded.current = true;
    const data = result => result.status === 'fulfilled' && Array.isArray(result.value?.data?.data) ? result.value.data.data : [];
    setTrendError(results.some(result => result.status === 'rejected'));
    setTrend(buildAttendanceTrend(results.flatMap(data), dates));
    setLoading(false);
  }, [today]);
  useAfterPaintFocusEffect(useCallback(() => {
    const force = previousRefresh.current !== refreshToken;
    previousRefresh.current = refreshToken;
    load(force);
    return () => { serial.current++; };
  }, [load, refreshToken]));
  return <View style={{ gap: 12 }}>
    {approvals&&<>
      <SectionTitle title="Exit requests to decide" action={pending.length>2?`See all ${pending.length}`:undefined} onPress={()=>navigation.navigate('Requests',{kind:'exit',request:Date.now()})}/>
      {approvals.loading?<ActivityIndicator color={colors.primary}/>:approvals.error?
        <Card><Text style={ui.description}>Could not load approvals.</Text><Button variant="secondary" onPress={()=>approvals.refresh()}>Retry</Button></Card>:
        pending.length?pending.slice(0,2).map(row=><WardenExitCard key={row.id} row={row} refresh={approvals.refresh}
          onReview={()=>navigation.navigate('ExitApprovalDetail',{id:row.id,queue:pending.map(p=>p.id)})}/>):
          <Card><Text style={ui.description}>No exit requests are waiting for you.</Text></Card>}
    </>}
    {between}
    <SectionTitle title="Attendance, last 7 days" />
    <Card style={{ gap: 14, padding: 16 }}>
      <View style={styles.chartHeading}><Text style={styles.chartTitle}>Last 7 days</Text><Text style={ui.small}>{moment(today).subtract(6, 'days').format('D MMM')} – {moment(today).format('D MMM')}</Text></View>
      {loading ? <View style={styles.loading}><ActivityIndicator color={colors.primary} /></View> : trendError ? <View style={{ gap: 10 }}><Text style={ui.description}>Unable to load the attendance trend.</Text><Button variant="secondary" onPress={load}>Retry</Button></View> : <>
        <View style={styles.chart}>{trend.map(day => <View key={day.date} style={styles.column} accessible
          accessibilityLabel={moment(day.date).format('D MMM') + ': ' + (day.percent == null ? 'No records' : day.percent + ' percent, ' + (day.present + day.od) + ' present or on duty out of ' + day.total + ' recorded')}>
          <Text style={styles.percent}>{day.percent == null ? '—' : day.percent + '%'}</Text>
          <View style={styles.track}><View style={[styles.bar, { height: (day.percent ?? 0) + '%' }]} /></View>
          <Text style={styles.day}>{moment(day.date).format('DD')}</Text>
        </View>)}</View>
        <Text style={styles.chartNote}>Present + on duty as a share of recorded attendance. — means no records.</Text>
      </>}
    </Card>
  </View>;
}
const styles = StyleSheet.create({
  loading: { minHeight: 100, alignItems: 'center', justifyContent: 'center' },
  chartHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  chartTitle: { fontSize: 13, fontWeight: '600', color: colors.text },
  chart: { flexDirection: 'row', gap: 6, alignItems: 'flex-end', paddingTop: 6 },
  column: { flex: 1, alignItems: 'center', gap: 7, minWidth: 0 },
  percent: { color: colors.primaryDark, fontSize: 12, fontWeight: '600' },
  track: { height: 88, width: '72%', backgroundColor: colors.surface, borderRadius: 6, overflow: 'hidden', justifyContent: 'flex-end' },
  bar: { backgroundColor: colors.primary, width: '100%', borderRadius: 6 },
  day: { fontSize: 12, color: colors.mutedText },
  chartNote: { fontSize: 12, color: colors.mutedText, lineHeight: 18 },
});
