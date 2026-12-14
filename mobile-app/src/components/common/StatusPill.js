import React from 'react';
import { Text } from './ReferenceDesign';
import { statusTone, statusLabel } from '../../theme/status';
import colors from '../../theme/colors';
import { radius } from '../../theme/layout';

export default function StatusPill({domain='exit',status}) {
  const tone=statusTone(domain,status);
  return <Text style={{alignSelf:'flex-start',color:colors[tone]||colors.mutedText,backgroundColor:colors[tone+'Soft']||colors.surface,
    paddingHorizontal:11,paddingVertical:5,borderRadius:radius.pill,fontWeight:'600'}}>{statusLabel(domain,status)}</Text>;
}
