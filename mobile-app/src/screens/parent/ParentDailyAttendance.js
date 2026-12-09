import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import moment from 'moment';
import Card from '../../components/common/Card';
import { Picker } from '../../components/common/Picker';
import { Text, ui } from '../../components/common/ReferenceDesign';
import colors from '../../theme/colors';

const attendanceStatus = {
  P: { label: 'Present', color: colors.success, backgroundColor: colors.successSoft },
  A: { label: 'Absent', color: colors.danger, backgroundColor: colors.dangerSoft },
  OD: { label: 'On duty', color: colors.accent, backgroundColor: colors.accentSoft },
  upcoming: { label: 'Upcoming', color: colors.mutedText, backgroundColor: colors.surface },
  unrecorded: { label: 'Not recorded', color: colors.mutedText, backgroundColor: colors.surface },
};

export default function ParentDailyAttendance({ records, today }) {
  const [selectedMonth, setSelectedMonth] = useState(null);
  if (!Array.isArray(records) || !today) {
    return <Card><Text style={ui.description}>Daily attendance is unavailable.</Text></Card>;
  }

  const currentMonth = today.slice(0, 7);
  const byDate = new Map(records.map(({ date, status }) => [date, status]));
  const earliestMonth = records.reduce((earliest, { date }) => {
    const month = date.slice(0, 7);
    return month < earliest ? month : earliest;
  }, currentMonth);
  const month = selectedMonth && selectedMonth >= earliestMonth && selectedMonth <= currentMonth ? selectedMonth : currentMonth;
  const firstDay = moment(month, 'YYYY-MM', true);
  const months = [];
  for (const cursor = moment(currentMonth, 'YYYY-MM', true); cursor.format('YYYY-MM') >= earliestMonth; cursor.subtract(1, 'month')) {
    months.push({ value: cursor.format('YYYY-MM'), label: cursor.format('MMMM YYYY') });
  }

  return <Card style={styles.card}>
    <Text accessibilityRole="header" style={ui.sectionTitle}>Daily attendance</Text>
    <Picker accessibilityLabel="Attendance month" selectedValue={month} onValueChange={setSelectedMonth}>
      {months.map(item => <Picker.Item key={item.value} label={item.label} value={item.value} />)}
    </Picker>
    <View>
      {Array.from({ length: firstDay.daysInMonth() }, (_, offset) => {
        const day = firstDay.clone().add(offset, 'days');
        const date = day.format('YYYY-MM-DD');
        const status = attendanceStatus[byDate.get(date)] || attendanceStatus[date > today ? 'upcoming' : 'unrecorded'];
        return <View key={date} style={[styles.row, offset > 0 && styles.divider]}>
          <Text style={styles.date}>{day.format('ddd, D MMM')}</Text>
          <Text style={[styles.badge, { color: status.color, backgroundColor: status.backgroundColor }]}>
            {status.label}
          </Text>
        </View>;
      })}
    </View>
  </Card>;
}

const styles = StyleSheet.create({
  card: { gap: 12 },
  row: { minHeight: 46, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 6, paddingVertical: 8 },
  divider: { borderTopWidth: 1, borderColor: colors.border },
  date: { fontSize: 14, fontWeight: '600', color: colors.text },
  badge: { borderRadius: 9, paddingVertical: 5, paddingHorizontal: 9, fontSize: 12, fontWeight: '700' },
});
