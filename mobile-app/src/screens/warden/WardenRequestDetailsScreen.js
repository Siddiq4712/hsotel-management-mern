import { withScreenPermission } from '../../auth/PermissionContext';
import React from 'react';
import Screen from '../../components/common/Screen';
import ReferenceHeader from '../../components/common/ReferenceHeader';
import { EmbeddedHeader, Text } from '../../components/common/ReferenceDesign';
import ComplaintManagementScreen from './ComplaintManagementScreen';

function WardenRequestDetailsScreen({ route, navigation }) {
  const { kind, requestId } = route.params || {};
  return <Screen>
    <ReferenceHeader title="Complaint details" back />
    {kind==='complaints' && requestId!=null ?
      <EmbeddedHeader value={true}><ComplaintManagementScreen requestId={requestId} navigation={navigation} route={route}/></EmbeddedHeader>
      : <Text style={{padding:24}}>This complaint is unavailable.</Text>}
  </Screen>;
}

export default withScreenPermission(WardenRequestDetailsScreen, 'complaint-management');
