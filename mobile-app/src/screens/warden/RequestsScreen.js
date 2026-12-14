import { usePermissions } from '../../auth/PermissionContext';
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import Screen from '../../components/common/Screen';
import Header from '../../components/common/Header';
import { PageIntro, Segments, EmbeddedHeader } from '../../components/common/ReferenceDesign';
import { ExitApprovalsList } from '../exit/ExitStaff';
import ComplaintManagementScreen from './ComplaintManagementScreen';

export const requestAliases = { Leaves: 'exit', MessReductions: 'exit', GatePasses: 'exit', Complaints: 'complaints' };
const sections = [
  ['exit', 'Exit requests', 'exit-approvals'],
  ['complaints', 'Complaints', 'complaint-management'],
];

export default function RequestsScreen({ navigation, route }) {
  const { can } = usePermissions();
  const allowed = sections.filter(([, ,permission])=>can(permission)).map(([key,title])=>[key,title]);
  const [selected,choose] = useState(route.params?.kind);
  useEffect(()=>{choose(route.params?.kind);},[route.params?.kind,route.params?.request]);
  const kind = allowed.some(([key])=>key===selected)?selected:allowed[0]?.[0];
  return <Screen><Header />
    <View style={{ padding: 16, paddingBottom: 8, gap: 10 }}>
      <PageIntro title="Requests" />
      {allowed.length>1&&<Segments scrollable items={allowed} value={kind} onChange={choose}/>}
    </View>
    {kind==='exit'&&<ExitApprovalsList navigation={navigation}/>}
    {kind==='complaints'&&<EmbeddedHeader value={true}><ComplaintManagementScreen navigation={navigation} route={route}/></EmbeddedHeader>}
  </Screen>;
}
