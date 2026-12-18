import React from 'react';
import { StyleSheet, View } from 'react-native';
import { CalendarArrowDown, CalendarArrowUp, Clock3, Paperclip } from 'lucide-react-native';
import Card from '../common/Card';
import Button from '../common/Button';
import StatusPill from '../common/StatusPill';
import { Text } from '../common/ReferenceDesign';
import colors from '../../theme/colors';
import { radius, spacing } from '../../theme/layout';

/*
 * Request card, read top to bottom in four groups separated by space, not lines:
 *   1. Urgency banner (only when time-critical) - the strongest signal, so it sits first and tints the border.
 *   2. Who: avatar, name, roll/room; status on the right as a quiet dot pill.
 *   3. What: the title is the focal point (largest, darkest); summary underneath in muted text.
 *   4. Key facts: icon + label + value rows (dates, category, beds) so values line up and scan vertically.
 * Then one divider, a meta line (reference, age, attachments) and the actions: secondary left, primary right.
 */
export default function WardenRequestCard({ reference, status, domain, name, meta, title, summary, facts = [], trip,
  attention, attachments, submitted, onReview, reviewLabel='View details', action, children }) {
  const initials = String(name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase() || '?';
  const shownFacts = [...tripFacts(trip), ...facts].filter(fact => fact && fact.value);
  return <Card style={[styles.card, !!attention && styles.urgentCard]}>
    {!!attention && <View style={styles.banner} accessibilityRole="alert">
      <Clock3 size={16} color={colors.warning}/><Text style={styles.bannerText}>{attention}</Text>
    </View>}
    <View style={styles.body}>
      <View style={styles.who}>
        <View style={styles.avatar}><Text style={styles.initials}>{initials}</Text></View>
        <View style={styles.whoText}>
          <Text numberOfLines={1} style={styles.name}>{name || 'Student'}</Text>
          {!!meta && <Text numberOfLines={1} style={styles.meta}>{meta}</Text>}
        </View>
        <StatusPill compact domain={domain} status={status}/>
      </View>
      {(!!title || !!summary) && <View style={styles.what}>
        {!!title && <Text numberOfLines={2} style={styles.title}>{title}</Text>}
        {!!summary && <Text numberOfLines={2} style={styles.summary}>{summary}</Text>}
      </View>}
      {shownFacts.length > 0 && <View style={styles.facts}>
        {shownFacts.map(({ icon: Icon, label, value, tone }) => <View key={label} style={styles.fact}
          accessible accessibilityLabel={label + ': ' + value}>
          {!!Icon && <Icon size={16} color={tone ? colors[tone] : colors.mutedText}/>}
          <Text style={styles.factLabel}>{label}</Text>
          <Text numberOfLines={1} style={[styles.factValue, tone && { color: colors[tone] }]}>{value}</Text>
        </View>)}
      </View>}
      {children}
    </View>
    <View style={styles.footer}>
      <View style={styles.metaRow}>
        <Text numberOfLines={1} style={styles.reference}>{[reference, submitted].filter(Boolean).join('  ·  ')}</Text>
        {!!attachments && <View style={styles.attach} accessible accessibilityLabel={attachments + (attachments === 1 ? ' attachment' : ' attachments')}>
          <Paperclip size={14} color={colors.mutedText}/><Text style={styles.reference}>{attachments}</Text>
        </View>}
      </View>
      {(onReview || action) && <View style={styles.actions}>
        {!!onReview && <Button accessibilityLabel={reviewLabel+' for '+name+', '+reference} onPress={onReview}
          variant="secondary" style={styles.action}>{reviewLabel}</Button>}
        {action}
      </View>}
    </View>
  </Card>;
}

const ist=(time,options)=>new Date(time+'+05:30').toLocaleString('en-IN',{timeZone:'Asia/Kolkata',...options});
const when=time=>ist(time,{weekday:'short',day:'numeric',month:'short'})+', '+ist(time,{hour:'numeric',minute:'2-digit',hour12:true});

// Trip dates as card facts: one row each so departure and return line up and never wrap into each other.
export const tripFacts=trip=>trip?.depart?[
  {icon:CalendarArrowUp,label:'Departs',value:when(trip.depart)},
  {icon:CalendarArrowDown,label:'Returns',value:trip.returnAt?when(trip.returnAt):null},
]:[];

export function TripPeriod({trip}) {
  return <View style={styles.period}>
    {[['Departure',trip.depart],['Return',trip.returnAt]].map(([label,time])=>{
      const date=new Date(time+'+05:30');
      const format=options=>date.toLocaleString('en-IN',{timeZone:'Asia/Kolkata',...options});
      return <View key={label} style={styles.date}>
        <Text style={styles.caption}>{label} · IST</Text>
        <Text style={styles.dateValue}>{format({day:'numeric',month:'short',year:'numeric'})}</Text>
        <Text style={styles.time}>{format({hour:'numeric',minute:'2-digit',hour12:true})}</Text>
      </View>;
    })}
  </View>;
}

const styles=StyleSheet.create({
  card:{padding:0, gap:0, borderRadius:radius.lg, overflow:'hidden'},
  urgentCard:{borderColor:colors.warning},
  banner:{flexDirection:'row', alignItems:'center', gap:spacing.sm, backgroundColor:colors.warningSoft,
    paddingHorizontal:spacing.lg, paddingVertical:spacing.sm},
  bannerText:{flex:1, fontSize:13, lineHeight:18, fontWeight:'700', color:colors.warning},
  body:{padding:spacing.lg, paddingBottom:spacing.md, gap:spacing.md},
  who:{flexDirection:'row', alignItems:'center', gap:spacing.md},
  avatar:{width:40, height:40, borderRadius:20, backgroundColor:colors.primarySoft, alignItems:'center', justifyContent:'center'},
  initials:{fontSize:14, fontWeight:'700', color:colors.primary},
  whoText:{flex:1, minWidth:0, gap:2},
  name:{fontSize:15, lineHeight:20, fontWeight:'600', color:colors.text},
  meta:{fontSize:13, lineHeight:18, color:colors.mutedText},
  what:{gap:spacing.xs},
  title:{fontSize:17, lineHeight:24, fontWeight:'700', color:colors.primaryDark, letterSpacing:-0.2},
  summary:{fontSize:14, lineHeight:21, color:colors.mutedText},
  facts:{gap:spacing.sm, backgroundColor:colors.surface, borderRadius:radius.sm, padding:spacing.md},
  fact:{flexDirection:'row', alignItems:'center', gap:spacing.sm, minHeight:20},
  factLabel:{width:64, fontSize:13, lineHeight:18, color:colors.mutedText},
  factValue:{flex:1, fontSize:14, lineHeight:20, fontWeight:'600', color:colors.text},
  footer:{borderTopWidth:1, borderTopColor:colors.border, paddingHorizontal:spacing.lg, paddingTop:spacing.md, paddingBottom:spacing.lg, gap:spacing.md},
  metaRow:{flexDirection:'row', alignItems:'center', justifyContent:'space-between', gap:spacing.sm},
  reference:{flexShrink:1, fontSize:12, lineHeight:16, color:colors.mutedText, fontWeight:'500'},
  attach:{flexDirection:'row', alignItems:'center', gap:spacing.xs},
  actions:{flexDirection:'row', gap:spacing.sm},
  action:{flex:1, minHeight:48, paddingHorizontal:spacing.sm},
  caption:{fontSize:12, color:colors.mutedText, fontWeight:'500'},
  period:{flexDirection:'row', flexWrap:'wrap', gap:spacing.md, backgroundColor:colors.surface, padding:spacing.md, borderRadius:radius.sm},
  date:{flexBasis:102, flexGrow:1, gap:spacing.xs},
  dateValue:{fontSize:14, color:colors.primaryDark, fontWeight:'700'},
  time:{fontSize:14, color:colors.text},
});
