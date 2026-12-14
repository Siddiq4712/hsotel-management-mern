import { useCallback, useEffect } from 'react';
import { useNavigation, usePreventRemove } from '@react-navigation/native';
import { AppAlert } from '../utils/appAlert';

export default function useUnsavedChangesGuard(dirty, discard, message = 'Your unsaved changes will be lost.') {
  const navigation = useNavigation();
  const guard = useCallback(action => {
    if (!dirty) return action();
    AppAlert.alert('Discard changes?', message, [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => { discard(); action(); } },
    ]);
  }, [dirty, discard, message]);
  usePreventRemove(dirty, ({ data }) => guard(() => navigation.dispatch(data.action)));
  useEffect(() => {
    if (!dirty) return;
    let tabs = navigation;
    while (tabs && tabs.getState().type !== 'tab') tabs = tabs.getParent();
    return tabs?.addListener('tabPress', event => {
      if (!navigation.isFocused()) return;
      const state = tabs.getState();
      const dest = state.routes.find(r => r.key === event.target);
      if (!dest || state.routes[state.index].key === dest.key) return;
      event.preventDefault();
      guard(() => tabs.navigate(dest.name));
    });
  }, [dirty, guard, navigation]);
  return guard;
}
