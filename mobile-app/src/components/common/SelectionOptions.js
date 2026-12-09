import React from 'react';
import { StyleSheet, View } from 'react-native';
import { PermissionTouchable } from '../../auth/PermissionContext';
import colors from '../../theme/colors';
import { Text } from './ReferenceDesign';

export default function SelectionOptions({ label, items, value, onChange, optionLabel, permissionAction, disabled, style }) {
  return <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[styles.group, disabled && styles.disabled, style]}>
    {items.map(([key, text], index) => {
      const checked = value === key;
      return <PermissionTouchable key={key} permissionAction={permissionAction}
        accessibilityRole="radio" accessibilityLabel={optionLabel?.(text) ?? text} accessibilityState={{ checked }}
        disabled={disabled} onPress={() => onChange(key)}
        style={[styles.option, index > 0 && styles.separator, checked && styles.checked]}>
        <Text style={[styles.label, checked && styles.checkedLabel]}>{text}</Text>
      </PermissionTouchable>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  group: { flexDirection: 'row', borderWidth: 1, borderColor: colors.border, borderRadius: 12, overflow: 'hidden', backgroundColor: colors.card },
  option: { flex: 1, minWidth: 0, minHeight: 48, paddingHorizontal: 4, paddingVertical: 8, alignItems: 'center', justifyContent: 'center' },
  separator: { borderStartWidth: 1, borderStartColor: colors.border },
  checked: { backgroundColor: colors.primary, borderStartColor: colors.primary },
  label: { fontSize: 12, fontWeight: '600', color: colors.text, textAlign: 'center' },
  checkedLabel: { color: colors.buttonText },
  disabled: { opacity: 0.6 },
});
