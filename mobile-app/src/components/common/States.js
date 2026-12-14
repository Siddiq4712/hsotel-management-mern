import React from 'react';
import { View } from 'react-native';
import { Text } from './ReferenceDesign';
import Button from './Button';
import colors from '../../theme/colors';
import { radius, spacing } from '../../theme/layout';

export function InlineError({message}) {
  return message ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{color:colors.danger}}>{message}</Text> : null;
}
export function ErrorState({message,onRetry}) {
  return <View style={{gap:spacing.sm}}><InlineError message={message}/>
    {onRetry && <Button variant="secondary" onPress={()=>onRetry()}>Retry</Button>}</View>;
}
export function EmptyState({title,body,action,icon}) {
  return <View style={{gap:spacing.sm}}>{icon}<Text style={{fontWeight:'700'}}>{title}</Text>{!!body&&<Text>{body}</Text>}{action}</View>;
}
export function SkeletonRows({count=2}) {
  return <View accessible accessibilityLabel="Loading" style={{gap:spacing.sm}}>
    {Array.from({length:count},(_,i)=><View key={i} style={{height:44,borderRadius:radius.md,backgroundColor:colors.border}}/>)}
  </View>;
}
export function FormField({label,required=true,error,hint,children}) {
  return <View style={{gap:spacing.xs}}>
    <Text style={{fontWeight:'600'}}>{label}{required?' *':''}</Text>
    <View style={error?{borderColor:colors.danger,borderWidth:1,borderRadius:radius.sm}:null}>{children}</View>
    {!!hint&&<Text>{hint}</Text>}<InlineError message={error}/>
  </View>;
}
