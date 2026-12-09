import React, { useState } from 'react';
import { Keyboard, ScrollView, StyleSheet, View } from 'react-native';
import { styled } from 'nativewind';
import { Check, ChevronDown, ChevronUp } from 'lucide-react-native';
import Touchable from './Touchable';
import { Text } from './ReferenceDesign';
import colors from '../../theme/colors';
import { typography } from '../../theme/typography';

function normalizeOption(option) {
  if (Array.isArray(option)) {
    return { value: option[0], label: String(option[1] ?? option[0] ?? ''), disabled: false };
  }
  return {
    value: option?.value,
    label: String(option?.label ?? option?.value ?? ''),
    disabled: Boolean(option?.disabled),
  };
}

function valuesMatch(a, b) {
  if (a === b) return true;
  if (a == null || b == null || a === '' || b === '' || typeof a === 'boolean' || typeof b === 'boolean') {
    return false;
  }
  return String(a) === String(b);
}

function DropdownBase({
  value,
  options = [],
  onChange,
  placeholder = 'Select an option',
  disabled = false,
  accessibilityLabel,
  style,
  triggerStyle,
  menuStyle,
  maxHeight = 280,
  open: controlledOpen,
  onOpenChange,
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? Boolean(controlledOpen) : internalOpen;

  const setOpen = next => {
    const resolved = typeof next === 'function' ? next(open) : next;
    if (!isControlled) setInternalOpen(resolved);
    onOpenChange?.(resolved);
  };

  const normalized = options.map(normalizeOption);
  const selected = normalized.find(option => valuesMatch(option.value, value));

  const toggle = () => {
    if (disabled) return;
    if (!open) Keyboard.dismiss();
    setOpen(prev => !prev);
  };

  const selectOption = option => {
    if (option.disabled) return;
    onChange?.(option.value);
    setOpen(false);
  };

  return (
    <View style={[styles.container, style]}>
      <Touchable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel || placeholder}
        accessibilityState={{ expanded: open, disabled: Boolean(disabled) }}
        disabled={disabled}
        onPress={toggle}
        style={[
          styles.trigger,
          open && styles.triggerOpen,
          disabled && styles.triggerDisabled,
          triggerStyle,
        ]}
      >
        <Text
          numberOfLines={1}
          style={[styles.triggerText, !selected && styles.placeholderText]}
        >
          {selected ? selected.label : placeholder}
        </Text>
        {open
          ? <ChevronUp size={18} color={colors.mutedText} />
          : <ChevronDown size={18} color={colors.mutedText} />}
      </Touchable>

      {open && (
        <View style={[styles.menu, menuStyle]}>
          {normalized.length === 0 ? (
            <View style={styles.empty}>
              <Text style={styles.emptyText}>No options available</Text>
            </View>
          ) : (
            <ScrollView
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={normalized.length > 5}
              style={{ maxHeight }}
            >
              {normalized.map((option, index) => {
                const isSelected = valuesMatch(option.value, value);
                return (
                  <Touchable
                    key={`${String(option.value)}-${index}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected, disabled: option.disabled }}
                    disabled={option.disabled}
                    onPress={() => selectOption(option)}
                    style={[
                      styles.option,
                      isSelected && styles.optionSelected,
                      option.disabled && styles.optionDisabled,
                    ]}
                  >
                    <Text style={[styles.optionText, isSelected && styles.optionTextSelected]}>
                      {option.label}
                    </Text>
                    {isSelected && <Check size={17} color={colors.primary} />}
                  </Touchable>
                );
              })}
            </ScrollView>
          )}
        </View>
      )}
    </View>
  );
}

const Dropdown = styled(DropdownBase);
export default Dropdown;

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  trigger: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.card,
  },
  triggerOpen: {
    borderWidth: 1.5,
    borderColor: colors.primary,
  },
  triggerDisabled: {
    opacity: 0.55,
  },
  triggerText: {
    flex: 1,
    fontSize: typography.body,
    color: colors.text,
  },
  placeholderText: {
    color: colors.mutedText,
  },
  menu: {
    marginTop: 6,
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    shadowColor: colors.text,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.08,
    shadowRadius: 14,
    elevation: 4,
  },
  option: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 13,
    backgroundColor: colors.card,
  },
  optionSelected: {
    backgroundColor: colors.primarySoft,
  },
  optionDisabled: {
    opacity: 0.45,
  },
  optionText: {
    flex: 1,
    fontSize: typography.body,
    color: colors.text,
  },
  optionTextSelected: {
    color: colors.primary,
    fontWeight: '600',
  },
  empty: {
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  emptyText: {
    fontSize: typography.body,
    color: colors.mutedText,
  },
});
