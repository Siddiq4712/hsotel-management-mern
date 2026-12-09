import React from 'react';
import moment from 'moment';
import { DatePicker } from './MomentPickers';
import { MonthControl } from './MonthSelector';

export default function MomentMonthSelector(props) {
  return <MonthControl picker={DatePicker} today={moment} {...props} />;
}
