import { useAuth } from './useAuth';
import { AppAlert } from '../utils/appAlert';

export default function useConfirmSignOut() {
  const { logout } = useAuth();
  return () => AppAlert.alert('Sign out', 'Sign out of your account?', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Sign out', style: 'destructive', onPress: logout },
  ]);
}
