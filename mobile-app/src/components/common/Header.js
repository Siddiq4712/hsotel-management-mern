import { Text } from "./ReferenceDesign";
import React, { useMemo, useState } from 'react';
import { View, Image } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../../hooks/useAuth';
import colors from '../../theme/colors';
import NotificationBell from './NotificationBell';
import ReferenceHeader from './ReferenceHeader';
import { useReferenceDesign, useEmbeddedHeader } from './ReferenceDesign';

const Header = () => {
  const { user } = useAuth();
  const { enabled } = useReferenceDesign();
  const embedded = useEmbeddedHeader();
  const [imageError, setImageError] = useState(false);

  const initials = useMemo(() => {
    const name =
      user?.name ||
      user?.fullName ||
      user?.username ||
      user?.email ||
      '';
    return name
      .toString()
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join('') || '?';
  }, [user]);

  const renderAvatar = () => {
    if (user?.profile_picture && !imageError) {
      return (
        <Image
          source={{ uri: user.profile_picture }}
          onError={() => setImageError(true)}
          className="w-10 h-10 rounded-full border border-gray-300"
        />
      );
    }
    return (
      <View className="w-10 h-10 rounded-full items-center justify-center" style={{ backgroundColor: '#285AE8' }}>
        <Text className="text-white text-base font-bold">{initials}</Text>
      </View>
    );
  };

  if (embedded) return null;
  if (enabled) return <ReferenceHeader title="NEC Hostel"
    subtitle={user?.hostel?.name || 'Your hostel workspace'}
    settings={false} />;

  return (
    <SafeAreaView edges={['top', 'left', 'right']} className="bg-white" style={{ boxShadow: '0px 2px 12px rgba(23, 43, 77, 0.06)', zIndex: 1 }}>
      <View className="px-4 pt-3 pb-4">
        <View className="flex-row items-center justify-between">
          <View className="flex-row items-center flex-1 mr-3">
            <Image source={require('../../../assets/nec-logo.png')}
              style={{ width: 32, height: 40, marginRight: 10 }} resizeMode="contain"
              accessibilityLabel="National Engineering College logo" />
            <View className="flex-1" style={{ minWidth: 0 }}>
              <Text style={{ fontSize: 14 }} className="font-bold text-indigo-900">NEC Hostel</Text>
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <NotificationBell />
          </View>
        </View>
        <View className="flex-row items-center mt-4">
          {renderAvatar()}
          <View className="flex-1 mx-3">
            <Text className="text-sm font-semibold text-gray-900" numberOfLines={1}>
              {user?.username || user?.userName || user?.name || user?.email}
            </Text>
            {user?.hostel && <Text className="text-xs text-gray-500 mt-1" numberOfLines={1}>
              {user.hostel.name}
            </Text>}
          </View>
          <View className="bg-indigo-50 rounded-full px-3 py-2" style={{ maxWidth: '35%' }}>
            <Text className="text-xs font-semibold text-indigo-800" numberOfLines={1}>
              {String(user?.role?.roleName ?? user?.role ?? '').toUpperCase()}
            </Text>
          </View>
        </View>
      </View>
    </SafeAreaView>
  );
};

export default Header;
