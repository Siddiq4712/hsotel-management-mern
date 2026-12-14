import { Text } from "./ReferenceDesign";
import React, { useMemo } from 'react';
import { ScrollView, View, StyleSheet } from 'react-native';
import TouchableOpacity from './Touchable';
import { ChevronRight } from 'lucide-react-native';
import colors from '../../theme/colors';

function QuickActionsRow({ actions, title = 'Quick actions', style }) {
  const order = ['Exit requests','Attendance','Complaints','Verification','Students','Rooms','Bills','GPS Attendance'];
  const ordered = useMemo(() => [...actions].sort((a,b) => order.indexOf(a.label)-order.indexOf(b.label)), [actions]);
  return <View style={[styles.container, style]}>
    <View style={styles.heading}>
      <Text style={styles.title}>{title}</Text>

    </View>
    <View style={{flexDirection:'row',flexWrap:'wrap',justifyContent:'space-between',rowGap:10}}>
      {ordered.map(({ label, icon: Icon, onPress, disabled, color = colors.primary, backgroundColor = colors.primarySoft }) => (
        <TouchableOpacity key={label} onPress={onPress} disabled={disabled} activeOpacity={0.7}
          accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: Boolean(disabled) }}
          style={[styles.action, disabled && styles.disabled]}>
          <View style={[styles.icon, { backgroundColor }]}>
            <Icon size={24} color={color} strokeWidth={2.2} />
          </View>
          <Text style={styles.label} numberOfLines={2}>{label}</Text>
          <View style={[styles.accent, { backgroundColor: color }]} />
        </TouchableOpacity>
      ))}
    </View>
  </View>;
}
export default React.memo(QuickActionsRow);
const styles = StyleSheet.create({
  container: { gap: 10 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  title: { fontSize: 17, fontWeight: '800', color: colors.text, letterSpacing: -0.2 },
  hint: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  hintText: { fontSize: 12, fontWeight: '600', color: colors.primary },
  // Negative margin + padding lets card shadows render without being clipped by the ScrollView.
  scroller: { marginHorizontal: -4 },
  row: { gap: 12, paddingHorizontal: 4, paddingTop: 4, paddingBottom: 12 },
  action: { width: '24%', minHeight: 118, paddingTop: 16, paddingBottom: 14, paddingHorizontal: 2, gap: 10,
    alignItems: 'center', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 18,
    boxShadow: '0px 4px 12px rgba(23, 43, 77, 0.07)' },
  icon: { width: 50, height: 50, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 12, lineHeight: 16, fontWeight: '700', color: colors.text, textAlign: 'center' },
  accent: { position: 'absolute', bottom: -1, alignSelf: 'center', width: 28, height: 3, borderRadius: 3, opacity: 0.85 },
  disabled: { opacity: 0.45 },
});
