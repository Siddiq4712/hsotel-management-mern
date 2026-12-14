import { withScreenPermission } from '../../auth/PermissionContext';
import React from 'react';
import Screen from '../../components/common/Screen';
import ReferenceHeader from '../../components/common/ReferenceHeader';
import Button from '../../components/common/Button';
import { useAuth } from '../../hooks/useAuth';
import colors from '../../theme/colors';
import { ExitApprovalsList } from '../exit/ExitStaff';

function TutorDashboardScreen({navigation}) {
  return <Screen>
    <ReferenceHeader title="Tutor approvals"/>
    <ExitApprovalsList navigation={navigation}/>
  </Screen>;
}

export default withScreenPermission(TutorDashboardScreen, 'tutor-portal');
