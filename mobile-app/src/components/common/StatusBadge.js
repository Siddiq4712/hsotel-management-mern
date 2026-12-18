import { statusTone } from '../../theme/status';
import { Text } from "./ReferenceDesign";
import colors from '../../theme/colors';
import React from 'react';
import { View, StyleSheet } from 'react-native';
import {
  CheckCircle,
  Clock,
  XCircle,
  AlertTriangle,
} from 'lucide-react-native';

const STATUS_MAP = {
  request: {
    pending: { label: 'Pending', icon: Clock },
    approved: { label: 'Approved', icon: CheckCircle },
    rejected: { label: 'Rejected', icon: XCircle },
  },

  complaint: {
    submitted: { label: 'Submitted', icon: Clock },
    in_progress: { label: 'In Progress', icon: Clock },
    resolved: { label: 'Resolved', icon: CheckCircle },
    closed: { label: 'Closed', icon: XCircle },
  },

  foodOrder: {
    pending: { label: 'Pending', icon: Clock },
    confirmed: { label: 'Confirmed', icon: CheckCircle },
    preparing: { label: 'Preparing', icon: Clock },
    ready: { label: 'Ready', icon: CheckCircle },
    delivered: { label: 'Delivered', icon: CheckCircle },
    cancelled: { label: 'Cancelled', icon: XCircle },
  },

  transaction: {
    completed: { label: 'Completed', icon: CheckCircle },
    pending: { label: 'Pending', icon: Clock },
    failed: { label: 'Failed', icon: XCircle },
    cancelled: { label: 'Cancelled', icon: XCircle },
  },

  bill: {
    pending: { label: 'Pending', icon: Clock },
    paid: { label: 'Paid', icon: CheckCircle },
    overdue: { label: 'Overdue', icon: AlertTriangle },
  },
};

const StatusBadge = ({ status, type = 'request' }) => {
  const data = STATUS_MAP[type]?.[status];

  if (!data) {
    return (
      <View style={[styles.badge, { backgroundColor: colors.offlineSoft }]}>
        <View style={styles.icon}>
          <AlertTriangle size={14} color={colors.offline} />
        </View>
        <Text className="text-xs font-semibold" style={[styles.label, { color: colors.offline }]}>Unknown</Text>
      </View>
    );
  }

  const Icon = data.icon;
  const tone = statusTone(type,status);
  const color = colors[tone] || colors.offline;
  const background = colors[tone+'Soft'] || colors.offlineSoft;

  return (
    <View style={[styles.badge, { backgroundColor: background }]}>
      {Icon && (
        <View style={styles.icon}>
          <Icon size={14} color={color} />
        </View>
      )}
      <Text className="text-xs font-semibold" style={[styles.label, { color: color }]}>
        {data.label}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  badge: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', flexShrink: 1,
    maxWidth: '100%', gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  icon: { flexShrink: 0 },
  label: { flexShrink: 1, paddingEnd: 2 },
});

export default StatusBadge;
