import React from 'react';
import { Radio } from 'antd';
import './SelectionOptions.css';

export default function SelectionOptions({ options, onChange, optionLabel, ...props }) {
  return <Radio.Group {...props} className="selection-options" buttonStyle="solid"
    onChange={event => onChange?.(event.target.value)}>
    {options.map(({ value, label }) => (
      <Radio.Button key={value} value={value} aria-label={optionLabel?.(label)}>{label}</Radio.Button>
    ))}
  </Radio.Group>;
}
