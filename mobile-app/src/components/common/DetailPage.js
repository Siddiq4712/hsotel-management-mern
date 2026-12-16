import React from 'react';
import { View, ScrollView, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import colors from '../../theme/colors';
import { ErrorState, InlineError, SkeletonRows } from './States';

export default function DetailPage({children,footer,loading,error,refresh}) {
  return <SafeAreaView edges={['left','right','bottom']} style={{flex:1,backgroundColor:colors.background}}>
    <ScrollView contentContainerStyle={{padding:16,paddingBottom:32,gap:16}} keyboardShouldPersistTaps="handled"
      refreshControl={refresh?<RefreshControl refreshing={!!loading} onRefresh={()=>refresh()}/>:undefined}>
      {loading&&<SkeletonRows/>}
      {!!error&&<ErrorState message={error} onRetry={refresh}/>}
      {children}
    </ScrollView>
    {!!footer&&<View style={{paddingHorizontal:16,paddingVertical:12,gap:8,backgroundColor:colors.card,borderTopWidth:1,borderColor:colors.border}}>
      <InlineError message={error}/>{footer}
    </View>}
  </SafeAreaView>;
}
