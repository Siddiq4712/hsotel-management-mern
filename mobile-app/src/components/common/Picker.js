import React from 'react';
import { StyleSheet } from 'react-native';
import { styled } from 'nativewind';
import Dropdown from './Dropdown';

function collectItems(children, items = []) {
  React.Children.forEach(children, child => {
    if (!React.isValidElement(child)) return;
    if (child.type === React.Fragment) {
      collectItems(child.props.children, items);
      return;
    }
    if (child.props && ('value' in child.props || 'label' in child.props)) {
      items.push({
        label: child.props.label ?? String(child.props.value ?? ''),
        value: child.props.value,
        disabled: child.props.enabled === false || Boolean(child.props.disabled),
      });
    }
  });
  return items;
}

const isEmptyOption = item => item.value === '' || item.value === null || item.value === undefined;

const ScaledPicker = React.forwardRef(({
  children,
  selectedValue,
  onValueChange,
  enabled = true,
  disabled = false,
  placeholder,
  style,
  itemStyle: _itemStyle,
  ...props
}, _ref) => {
  const rawItems = collectItems(children);
  const hasNonEmpty = rawItems.some(item => !isEmptyOption(item));
  const placeholderItem = hasNonEmpty ? rawItems.find(isEmptyOption) : null;
  const options = placeholderItem ? rawItems.filter(item => !isEmptyOption(item)) : rawItems;

  const flatStyle = StyleSheet.flatten(style) || {};
  const { height: _h, maxHeight: _mh, minHeight: _minH, overflow: _ov, borderWidth: _bw, borderColor: _bc, borderRadius: _br, ...containerStyle } = flatStyle;

  return (
    <Dropdown
      {...props}
      value={selectedValue}
      options={options}
      onChange={onValueChange}
      disabled={disabled || enabled === false}
      placeholder={placeholder || placeholderItem?.label || 'Select an option'}
      style={containerStyle}
    />
  );
});
ScaledPicker.displayName = 'ScaledPicker';

const PickerItem = () => null;
PickerItem.displayName = 'PickerItem';

export const Picker = styled(ScaledPicker);
Picker.Item = PickerItem;
