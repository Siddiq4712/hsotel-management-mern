import React, { useEffect, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from './ReferenceDesign';
import colors from '../../theme/colors';
import { dismissNotice, getNotice, subscribeToNotice } from '../../utils/appAlert';

export default function AppNotice() {
  const notice = useSyncExternalStore(subscribeToNotice, getNotice);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (Platform.OS === 'ios' && notice) {
      AccessibilityInfo.announceForAccessibility([notice.title, notice.message].filter(Boolean).join('. '));
    }
  }, [notice]);

  if (!notice) return null;

  const content = (
    <View pointerEvents="box-none" style={[styles.overlay, { paddingTop: insets.top + 12 }]}>
      <View style={styles.card}>
        <View accessible accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.copy}>
          <Text style={styles.title}>{notice.title}</Text>
          {!!notice.message && <Text style={styles.message}>{notice.message}</Text>}
        </View>
        <View style={styles.actions}>
          {notice.action && (
            <Pressable accessibilityRole="button" style={styles.action} onPress={() => {
              dismissNotice();
              notice.action.onPress();
            }}>
              <Text style={styles.actionText}>{notice.action.text}</Text>
            </Pressable>
          )}
          <Pressable accessibilityRole="button" accessibilityLabel="Dismiss message" onPress={dismissNotice} style={styles.action}>
            <Text style={styles.actionText}>OK</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );

  if (Platform.OS === 'android') {
    return (
      <Modal transparent statusBarTranslucent navigationBarTranslucent onRequestClose={dismissNotice}>
        <Pressable accessible={false} onPress={dismissNotice} style={StyleSheet.absoluteFillObject} />
        {content}
      </Modal>
    );
  }
  if (Platform.OS === 'ios') return <FullWindowOverlay>{content}</FullWindowOverlay>;
  return content;
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFillObject, zIndex: 10, alignItems: 'center', paddingHorizontal: 16 },
  card: { width: '100%', maxWidth: 480, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', padding: 12, gap: 8,
    borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, elevation: 8,
    boxShadow: '0px 4px 16px #172B4D26' },
  copy: { flex: 1, minWidth: '50%', gap: 4 },
  title: { fontSize: 15, fontWeight: '700', color: colors.text },
  message: { fontSize: 14, color: colors.mutedText },
  actions: { flexDirection: 'row', marginLeft: 'auto', flexWrap: 'wrap' },
  action: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  actionText: { fontSize: 14, fontWeight: '700', color: colors.primary },
});
