import React from 'react';
import { View } from 'react-native';
import { Text } from './ReferenceDesign';
import { statusTone, statusLabel } from '../../theme/status';
import colors from '../../theme/colors';
import { radius } from '../../theme/layout';

// compact: a dot + label for dense lists, so the status reads at a glance without outweighing the content.
export default function StatusPill({domain='exit',status,compact=false}) {
  const tone=statusTone(domain,status);
  const color=colors[tone]||colors.mutedText;
  const fill=colors[tone+'Soft']||colors.surface;
  if(compact)return <View accessibilityLabel={'Status: '+statusLabel(domain,status)} style={{flexDirection:'row',alignItems:'center',gap:6,
    alignSelf:'flex-start',backgroundColor:fill,paddingLeft:8,paddingRight:10,paddingVertical:4,borderRadius:radius.pill}}>
    <View style={{width:6,height:6,borderRadius:3,backgroundColor:color}}/>
    <Text style={{fontSize:12,lineHeight:16,fontWeight:'700',color}}>{statusLabel(domain,status)}</Text>
  </View>;
  return <Text style={{alignSelf:'flex-start',color,backgroundColor:fill,
    paddingHorizontal:11,paddingVertical:5,borderRadius:radius.pill,fontWeight:'600'}}>{statusLabel(domain,status)}</Text>;
}
