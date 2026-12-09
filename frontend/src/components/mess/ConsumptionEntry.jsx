import React, { useState } from 'react';
import { Tabs } from 'antd';
import { MessPageHeader } from './MessPageDesign';
import MonthlyConsumptionEntry from './MonthlyConsumptionEntry';
import SinglePageDailyConsumption from './SinglePageDailyConsumption';

export default function ConsumptionEntry() {
  const [active, setActive] = useState('daily');
  const [revision, setRevision] = useState(0);
  const [monthlyBusy, setMonthlyBusy] = useState(false);
  const refresh = () => setRevision(value => value + 1);
  return <section className="mess-design">
    <MessPageHeader title="Consumption Entry" />
    <Tabs className="mess-tabs" activeKey={active} onChange={tab => { setActive(tab); refresh(); }} items={[
      { key: 'daily', label: 'Daily Entry', disabled: monthlyBusy,
        children: <SinglePageDailyConsumption showHeader={false} active={active === 'daily'} revision={revision} /> },
      { key: 'monthly', label: 'Monthly Entry',
        children: <MonthlyConsumptionEntry active={active === 'monthly'} revision={revision} onBusyChange={setMonthlyBusy} onPosted={refresh} /> },
    ]} />
  </section>;
}
