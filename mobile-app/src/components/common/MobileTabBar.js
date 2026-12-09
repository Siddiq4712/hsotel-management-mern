import { usePermissions, mobileRouteScreens } from '../../auth/PermissionContext';
import { useAuth } from '../../hooks/useAuth';
import { Text } from './ReferenceDesign';
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, View, StyleSheet, Keyboard, useWindowDimensions } from 'react-native';
import { CommonActions } from '@react-navigation/native';
import TouchableOpacity from './Touchable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import colors from '../../theme/colors';

// Render all permitted routes without squeezing their labels into the screen width.
export default function MobileTabBar({ state, descriptors, navigation }) {
  const { can } = usePermissions();
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const scroll = useRef(null);
  const positions = useRef({});
  const [keyboardShown, setKeyboardShown] = useState(false);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardShown(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardShown(false));
    return () => { show.remove(); hide.remove(); };
  }, []);

  const visibleEntries = state.routes
    .map((route, index) => ({ route, index }))
    .filter(({ route }) => {
      const required = mobileRouteScreens(user?.role, route.name);
      return !required || required.some(id => can(id));
    });

  const fixedTabs = visibleEntries.length <= 4;
  const slotCount = Math.max(1, visibleEntries.length);
  const highlightWidth = fixedTabs
    ? Math.min(88, Math.max(64, Math.floor((width - 36) / slotCount)))
    : 84;
  const activeKey = state.routes[state.index]?.key;

  useEffect(() => {
    if (fixedTabs || !activeKey) return;
    const x = positions.current[activeKey];
    if (x !== undefined) scroll.current?.scrollTo({ x: Math.max(0, x - 16), animated: true });
  }, [activeKey, fixedTabs]);

  if (keyboardShown) return null;

  const tabItems = visibleEntries.map(({ route, index }) => {
    const { options } = descriptors[route.key];
    const focused = state.index === index;
    const color = focused ? colors.primary : colors.mutedText;
    const label = options.tabBarLabel ?? options.title ?? route.name;

    return (
      <TouchableOpacity
        key={route.key}
        accessibilityRole="tab"
        accessibilityState={{ selected: focused }}
        accessibilityLabel={options.tabBarAccessibilityLabel ?? (typeof label === 'string' ? label : route.name)}
        testID={options.tabBarButtonTestID}
        onLayout={fixedTabs ? undefined : ({ nativeEvent }) => {
          const previous = positions.current[route.key];
          positions.current[route.key] = nativeEvent.layout.x;
          if (focused && previous !== nativeEvent.layout.x) {
            scroll.current?.scrollTo({ x: Math.max(0, nativeEvent.layout.x - 16), animated: false });
          }
        }}
        onPress={() => {
          const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) {
            navigation.dispatch({ ...CommonActions.navigate(route), target: state.key });
          }
        }}
        onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
        activeOpacity={0.7}
        style={[styles.tab, fixedTabs && styles.fixedTab]}
      >
        <View style={[styles.pill, { width: highlightWidth }, focused && styles.activePill]}>
          {options.tabBarIcon?.({ focused, color, size: 22 })}
          {typeof label === 'function'
            ? label({ focused, color, position: 'below-icon', children: options.title ?? route.name })
            : (
              <Text
                allowSmallText
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                style={[styles.label, focused && styles.activeLabel, { color }]}
              >
                {label}
              </Text>
            )}
        </View>
      </TouchableOpacity>
    );
  });

  return (
    <View style={[styles.container, { paddingBottom: Math.max(insets.bottom, 6) }]}>
      {fixedTabs ? (
        <View style={[styles.content, styles.fixedContent]}>{tabItems}</View>
      ) : (
        <ScrollView
          ref={scroll}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          {tabItems}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.card,
    boxShadow: '0px -2px 12px rgba(23, 43, 77, 0.06)',
    paddingTop: 6,
  },
  content: { paddingHorizontal: 12, gap: 6 },
  fixedContent: { flexDirection: 'row', alignItems: 'center' },
  fixedTab: { flex: 1, flexBasis: 0, width: 0, minWidth: 0 },
  tab: { minWidth: 84, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  pill: {
    maxWidth: '100%',
    minHeight: 48,
    paddingHorizontal: 8,
    paddingVertical: 5,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'transparent',
    gap: 3,
  },
  activePill: {
    backgroundColor: colors.primarySoft,
    borderColor: colors.primaryTint,
    borderRadius: 16,
  },
  label: { fontSize: 12, lineHeight: 16, fontWeight: '500', textAlign: 'center' },
  activeLabel: { fontWeight: '700' },
});
