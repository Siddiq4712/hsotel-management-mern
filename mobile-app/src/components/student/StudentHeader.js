import React from 'react';
import { useStudentPresentation } from './StudentPresentation';
import AppHeader from '../common/AppHeader';

export default function StudentHeader({title='NEC Hostel',back=false}) {
  const {embedded}=useStudentPresentation();
  return embedded ? null : <AppHeader title={title} back={back} settings={false}/>;
}
