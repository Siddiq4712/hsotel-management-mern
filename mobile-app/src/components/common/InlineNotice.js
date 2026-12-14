import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from './ReferenceDesign';
import NoticeCloseButton from './NoticeCloseButton';
import colors from '../../theme/colors';

export default function InlineNotice({ message, type, onDismiss }) {
  if (!message) return null;
  return (
    <View style={styles.row}>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite"
        style={[styles.message, type === 'error' && styles.error]}>{message}</Text>
      <NoticeCloseButton onPress={onDismiss} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  message: { flex: 1, color: colors.primaryDark, fontSize: 14, lineHeight: 21 },
  error: { color: colors.danger },
});
