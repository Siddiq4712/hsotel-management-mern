import React from 'react';
import { Button, DatePicker as DayPicker } from 'antd';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import dayjs from 'dayjs';
import './MonthSelector.css';

export function MonthControl({ picker: Picker, today, value, onChange, minDate, maxDate, disabledDate,
  disabled, className, style, 'aria-label': label = 'Month', ...pickerProps }) {
  const current = value || today();
  const previous = current.clone().subtract(1, 'month');
  const next = current.clone().add(1, 'month');
  const unavailable = month => (minDate && month.isBefore(minDate, 'month')) ||
    (maxDate && month.isAfter(maxDate, 'month')) || disabledDate?.(month, { type: 'month' });

  return <div className={['workspace-month-selector', className].filter(Boolean).join(' ')} style={style}>
    <Button type="text" aria-label={`Previous ${label.toLowerCase()}`} icon={<ChevronLeft size={16} />}
      disabled={disabled || unavailable(previous) || undefined} onClick={() => onChange?.(previous, previous.format('MMMM YYYY'))} />
    <Picker {...pickerProps} aria-label={label} picker="month" value={value} onChange={onChange}
      className="workspace-month-center" classNames={{ popup: { root: 'workspace-month-popup' } }}
      minDate={minDate} maxDate={maxDate} disabledDate={disabledDate} disabled={disabled}
      format="MMMM YYYY" variant="borderless" inputReadOnly suffixIcon={null} allowClear={false} placeholder="Select month" />
    <Button type="text" aria-label={`Next ${label.toLowerCase()}`} icon={<ChevronRight size={16} />}
      disabled={disabled || unavailable(next) || undefined} onClick={() => onChange?.(next, next.format('MMMM YYYY'))} />
  </div>;
}

export default function MonthSelector(props) {
  return <MonthControl picker={DayPicker} today={dayjs} {...props} />;
}

export function MonthStringSelector({ value, onChange, min, max, ...props }) {
  return <MonthSelector {...props} value={value ? dayjs(`${value}-01`) : null}
    minDate={min ? dayjs(`${min}-01`) : undefined} maxDate={max ? dayjs(`${max}-01`) : undefined}
    onChange={month => onChange(month.format('YYYY-MM'))} />;
}
