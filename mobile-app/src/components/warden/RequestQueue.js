import React, { useRef, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { Search, X } from 'lucide-react-native';
import Button from '../common/Button';
import Touchable from '../common/Touchable';
import { Text } from '../common/ReferenceDesign';
import { ErrorState } from '../common/States';
import { SearchField } from './WardenUI';
import { ListState } from './WardenPage';
import colors from '../../theme/colors';
import { radius, spacing } from '../../theme/layout';

// items: [key, label, count?]. A count above zero shows as a badge so waiting work is visible from any tab.
export function QueueTabs({ items, value, onChange }) {
  return <View accessibilityRole="tablist" style={styles.tabs}>
    {items.map(([key, label, count]) => {
      const active = key === value;
      return <Touchable key={key} accessibilityRole="tab" accessibilityState={{selected:active}}
        accessibilityLabel={count ? `${label}, ${count} waiting` : label}
        style={[styles.tab, active && styles.activeTab]} onPress={() => onChange(key)}>
        <View style={styles.tabInner}>
          <Text numberOfLines={1} style={[styles.tabLabel, active && styles.activeLabel]}>{label}</Text>
          {count > 0 && <View style={[styles.badge, active && styles.activeBadge]}>
            <Text style={[styles.badgeText, active && {color:colors.card}]}>{count > 99 ? '99+' : count}</Text>
          </View>}
        </View>
      </Touchable>;
    })}
  </View>;
}

export default function RequestQueue({ data, renderItem, filters, value, onChange, query, onSearch,
  searchLabel, loading, error, onRefresh, emptyTitle, emptyBody }) {
  const list = useRef(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const hasQuery = Boolean(query.trim());
  const top = () => list.current?.scrollToOffset({offset:0, animated:false});
  const reset = () => { onSearch(''); setSearchOpen(false); top(); };
  const initial = !data.length && loading;
  return <View style={styles.body}>
    <View style={styles.toolbar}>
      <View style={styles.filters}>
        {filters.map(([key, label]) => {
          const active = key === value;
          return <Touchable key={key} accessibilityRole="button" accessibilityState={{selected:active}}
            style={[styles.filter, active && styles.selected]} onPress={() => { onChange(key); top(); }}>
            <Text style={[styles.label, active && styles.selectedLabel]}>{label}</Text>
          </Touchable>;
        })}
      </View>
      <Touchable accessibilityRole="button" accessibilityLabel={searchOpen ? 'Close search' : searchLabel}
        accessibilityState={{expanded:searchOpen}} onPress={searchOpen ? reset : () => setSearchOpen(true)}
        style={styles.icon}>
        {searchOpen ? <X size={20} color={colors.text}/> : <Search size={20} color={colors.text}/>}
      </Touchable>
    </View>
    {searchOpen && <SearchField autoFocus accessibilityLabel={searchLabel} placeholder={searchLabel}
      autoCorrect={false} value={query} onChangeText={text => {onSearch(text); top();}} style={styles.search}/>}
    {!!error && !!data.length && <ErrorState message={error} onRetry={onRefresh}/>}
    <FlatList ref={list} data={data} keyExtractor={item => String(item.id)} renderItem={renderItem}
      keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      refreshing={Boolean(loading && data.length)} onRefresh={() => onRefresh()}
      contentContainerStyle={styles.list} initialNumToRender={5} windowSize={7}
      ListEmptyComponent={<ListState loading={initial} error={error} onRetry={onRefresh} empty
        emptyTitle={hasQuery ? 'No matching requests' : emptyTitle}
        emptyBody={hasQuery ? 'Try a different name or clear your search.' : emptyBody}
        emptyAction={hasQuery ? <Button onPress={reset} variant="secondary">Clear search</Button> : null}/>}/>
  </View>;
}

const styles = StyleSheet.create({
  body:{flex:1, width:'100%', maxWidth:720, alignSelf:'center'},
  tabs:{flexDirection:'row', gap:spacing.xs, marginTop:spacing.xs},
  tab:{flex:1, minHeight:48, alignItems:'center', justifyContent:'center', paddingVertical:spacing.sm,
    borderBottomWidth:3, borderBottomColor:'transparent'},
  tabInner:{flexDirection:'row', alignItems:'center', gap:5, maxWidth:'100%'},
  tabLabel:{fontSize:13, fontWeight:'600', color:colors.mutedText, textAlign:'center', flexShrink:1},
  badge:{minWidth:20, height:20, paddingHorizontal:5, borderRadius:10, backgroundColor:colors.warningSoft, alignItems:'center', justifyContent:'center'},
  activeBadge:{backgroundColor:colors.primary},
  badgeText:{fontSize:11, fontWeight:'800', color:colors.warning},
  activeTab:{borderBottomColor:colors.primary},
  activeLabel:{fontWeight:'700', color:colors.primary},
  toolbar:{flexDirection:'row', alignItems:'center', gap:spacing.sm, marginHorizontal:spacing.lg, marginTop:spacing.md},
  filters:{flex:1, flexDirection:'row', flexWrap:'wrap', gap:spacing.sm},
  filter:{minHeight:48, justifyContent:'center', alignItems:'center', paddingHorizontal:spacing.md,
    borderRadius:radius.md, backgroundColor:colors.card, borderWidth:1, borderColor:colors.border},
  selected:{backgroundColor:colors.primaryDark, borderColor:colors.primaryDark},
  label:{fontSize:12, color:colors.mutedText, fontWeight:'700'},
  selectedLabel:{color:colors.card},
  icon:{width:48, height:48, alignItems:'center', justifyContent:'center', borderRadius:radius.md,
    backgroundColor:colors.card, borderWidth:1, borderColor:colors.border},
  search:{marginHorizontal:spacing.lg, marginTop:spacing.sm},
  list:{padding:spacing.lg, paddingTop:spacing.md, paddingBottom:spacing.xl, gap:spacing.lg},
});
