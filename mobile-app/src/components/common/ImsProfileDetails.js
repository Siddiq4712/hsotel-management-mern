import React from 'react';
import { View } from 'react-native';
import { Text } from './ReferenceDesign';
import Card from './Card';
import { imsProfileSections } from '../../../../shared/imsProfile.js';

export default function ImsProfileDetails({ ims, renderGuardianAction }) {
  if (!ims) return null;
  const formatDate = value => new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });
  return (
    <View className="gap-4 mb-6">
      {imsProfileSections(ims, formatDate).map(([title, fields]) => (
        <Card key={title} className="p-5">
          <Text className="text-lg font-semibold mb-3">{title}</Text>
          {fields.map(([label, value]) => <Text key={label} className="mb-1">{label}: {value}</Text>)}
        </Card>
      ))}
      {Boolean(ims.relatives?.length) && (
        <Card className="p-5">
          <Text className="text-lg font-semibold mb-3">Family contacts</Text>
          <View className="gap-3">
            {ims.relatives.map(relative => <View key={relative.id}>
              <Text className="font-semibold">{[relative.name, relative.relationship].filter(Boolean).join(' · ')}</Text>
              {relative.phone && <Text>{relative.phone}</Text>}
              {relative.email && <Text>{relative.email}</Text>}
              <Text className="text-sm text-gray-600">
                {relative.approved ? 'Approved by tutor' : relative.loginOverride ? 'Parent sign-in override active' : 'Waiting for tutor approval'}
              </Text>
              {relative.canOverrideLogin && renderGuardianAction?.(relative)}
            </View>)}
          </View>
        </Card>
      )}
    </View>
  );
}
