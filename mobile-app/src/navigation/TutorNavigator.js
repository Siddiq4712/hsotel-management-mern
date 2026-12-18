import { usePermissions } from '../auth/PermissionContext';
import ExitServices from '../screens/exit/ExitServices';
import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import TutorDashboardScreen from '../screens/tutor/TutorDashboardScreen';

const Stack = createNativeStackNavigator();

export default function TutorNavigator() {
  const {tutorEmail}=usePermissions();
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="TutorHome" component={tutorEmail?ExitServices:TutorDashboardScreen} />
    </Stack.Navigator>
  );
}
