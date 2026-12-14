import React from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Text } from './ReferenceDesign';
import colors from '../../theme/colors';

export default function NoticeCloseButton({ onPress }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Dismiss notification" onPress={onPress} style={styles.button}>
      <Text style={styles.icon}>×</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  icon: { color: colors.text, fontSize: 24, lineHeight: 28 },
});
