import React, { useEffect, useState } from 'react';
import { Button, Card, Collapse, Empty, Skeleton, Typography } from 'antd';
import { CalendarDays, ChefHat } from 'lucide-react';
import moment from 'moment';
import api from '../../services/api';
import { HOSTEL_INFORMATION } from '../../../../shared/permissions.js';
import WorkspaceAlert from './WorkspaceAlert';
import WorkspacePageHeader from './WorkspacePageHeader';

const formatDate = date => moment(date, 'YYYY-MM-DD').format('dddd, D MMMM YYYY');

function MenuDays({ days }) {
  return <Collapse defaultActiveKey={[days[0]?.date]} items={days.map(day => ({
    key: day.date,
    label: formatDate(day.date),
    children: day.meals.length ? <ul className="m-0 grid list-none gap-3 p-0">
      {day.meals.map((meal, index) => <li key={index}>
        <Typography.Text strong>{meal.label} · {moment(meal.time, 'HH:mm').format('h:mm A')}</Typography.Text>
        <div className="whitespace-pre-line">{meal.skipped ? 'Meal cancelled' : meal.dishes}</div>
      </li>)}
    </ul> : <Typography.Text type="secondary">No menu published for this day.</Typography.Text>,
  }))} />;
}

export default function HostelInformation({ screen }) {
  const [hostels, setHostels] = useState(null);
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  const menu = screen === 'published-menu';

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    api.get(`/hostel-information/${screen}`, { signal: controller.signal })
      .then(({ data }) => setHostels(data.data))
      .catch(error => {
        if (!controller.signal.aborted) setError(error.response?.data?.message || 'Unable to load hostel information.');
      });
    return () => controller.abort();
  }, [screen, attempt]);

  return <div className="space-y-4">
    <WorkspacePageHeader title={HOSTEL_INFORMATION[screen].label} icon={menu ? ChefHat : CalendarDays}
      description={menu ? 'Meals for today and the next six days.' : 'Upcoming holidays for your hostel.'} />
    {error ? <WorkspaceAlert type="error" showIcon title={error}
      action={<Button onClick={() => retry(value => value + 1)}>Retry</Button>} />
      : !hostels ? <Skeleton active />
      : !hostels.length ? <Empty description="No active hostel is assigned to this account." />
      : hostels.map(hostel => <Card key={hostel.id} title={hostel.name}>
        {menu ? <MenuDays days={hostel.days} /> : hostel.holidays.length
          ? <ul className="m-0 grid list-none gap-3 p-0">
            {hostel.holidays.map(holiday => <li key={holiday.id}>
              <Typography.Text strong>{holiday.name}</Typography.Text>
              <div><time dateTime={holiday.date}>{formatDate(holiday.date)}</time></div>
            </li>)}
          </ul> : <Typography.Text type="secondary">No upcoming holidays.</Typography.Text>}
      </Card>)}
  </div>;
}
