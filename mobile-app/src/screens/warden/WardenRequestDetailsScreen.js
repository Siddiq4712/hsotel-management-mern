import { withScreenPermission } from '../../auth/PermissionContext';
import React from 'react';
import Screen from '../../components/common/Screen';
import AppHeader from '../../components/common/AppHeader';
import { EmbeddedHeader, Text } from '../../components/common/ReferenceDesign';
import ComplaintManagementScreen from './ComplaintManagementScreen';

function WardenRequestDetailsScreen({ route, navigation }) {
  const { kind, requestId } = route.params || {};
  return <Screen>
    <AppHeader title="Complaint" back settings={false} />
    {kind==='complaints' && requestId!=null ?
      <EmbeddedHeader value={true}><ComplaintManagementScreen requestId={requestId} navigation={navigation} route={route}/></EmbeddedHeader>
      : <Text style={{padding:24}}>This complaint is unavailable.</Text>}
  </Screen>;
}

export default withScreenPermission(WardenRequestDetailsScreen, 'complaint-management');
