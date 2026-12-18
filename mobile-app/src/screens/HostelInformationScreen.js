import React, { useCallback, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { CalendarDays, ChefHat } from 'lucide-react-native';
import moment from 'moment';
import api from '../api/api';
import { usePermissions } from '../auth/PermissionContext';
import { useAuth } from '../hooks/useAuth';
import { HOSTEL_INFORMATION, screenForView } from '../../../shared/permissions.js';
import Button from '../components/common/Button';
import Card from '../components/common/Card';
import ReferenceHeader from '../components/common/ReferenceHeader';
import { ServiceLink, Text, ui } from '../components/common/ReferenceDesign';
import Screen from '../components/common/Screen';
import colors from '../theme/colors';

const formatDate = date => moment(date, 'YYYY-MM-DD').format('dddd, D MMMM YYYY');

export function HostelInformationLinks() {
  const { user } = useAuth();
  const { can } = usePermissions();
  const navigation = useNavigation();
  return Object.entries(HOSTEL_INFORMATION).filter(([screen]) =>
    screenForView(screen, user?.role) === screen && can(screen),
  ).map(([screen, { label }]) => <ServiceLink key={screen} title={label}
    icon={screen === 'published-menu' ? ChefHat : CalendarDays}
    onPress={() => navigation.navigate(screen)} />);
}

export default function HostelInformationScreen({ screen }) {
  const [hostels, setHostels] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, reload] = useState(0);
  const menu = screen === 'published-menu';
  const title = HOSTEL_INFORMATION[screen].label;
  const refresh = () => reload(value => value + 1);

  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.get(`/hostel-information/${screen}`, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setHostels(data.data);
      })
      .catch(error => {
        if (!controller.signal.aborted) setError(error.response?.data?.message || 'Unable to load hostel information.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [screen, attempt]));

  return <Screen>
    <ReferenceHeader title={title} back notifications={false} settings={false} />
    <ScrollView contentContainerStyle={ui.content}
      refreshControl={<RefreshControl refreshing={loading && hostels !== null} onRefresh={refresh} />}>
      <Text style={ui.small}>{menu ? 'Meals for today and the next six days.' : 'Upcoming holidays for your hostel.'}</Text>
      {error ? <Card style={{ gap: 12 }}>
        <Text>{error}</Text><Button variant="secondary" onPress={refresh}>Retry</Button>
      </Card> : !hostels ? <ActivityIndicator color={colors.primary} />
      : !hostels.length ? <Text>No active hostel is assigned to this account.</Text>
      : hostels.map(hostel => <View key={hostel.id} style={{ gap: 12 }}>
        <Text accessibilityRole="header" style={ui.sectionTitle}>{hostel.name}</Text>
        {menu ? hostel.days.map(day => <Card key={day.date} style={{ gap: 8 }}>
          <Text accessibilityRole="header" style={ui.sectionTitle}>{formatDate(day.date)}</Text>
          {day.meals.length ? day.meals.map((meal, index) => <View key={index}>
            <Text style={{ fontWeight: '600' }}>{meal.label} · {moment(meal.time, 'HH:mm').format('h:mm A')}</Text>
            <Text>{meal.skipped ? 'Meal cancelled' : meal.dishes}</Text>
          </View>) : <Text>No menu published for this day.</Text>}
        </Card>) : hostel.holidays.length ? <Card style={{ gap: 12 }}>
          {hostel.holidays.map(holiday => <View key={holiday.id}>
            <Text style={{ fontWeight: '600' }}>{holiday.name}</Text>
            <Text>{formatDate(holiday.date)}</Text>
          </View>)}
        </Card> : <Text>No upcoming holidays.</Text>}
      </View>)}
    </ScrollView>
  </Screen>;
}
