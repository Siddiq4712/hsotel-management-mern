import React from 'react';
import { useAuth } from '../../hooks/useAuth';
import { useEmbeddedHeader } from './ReferenceDesign';
import AppHeader from './AppHeader';

export default function Header() {
  const { user } = useAuth();
  const embedded = useEmbeddedHeader();
  return embedded ? null : <AppHeader title="NEC Hostel" subtitle={user?.hostel?.name || 'Your hostel workspace'} settings={false}/>;
}
