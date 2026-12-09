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
  leave: {
    pending: { label: 'Pending', bg: colors.warningSoft, icon: Clock, color: colors.warning },
    approved: { label: 'Approved', bg: colors.successSoft, icon: CheckCircle, color: colors.success },
    rejected: { label: 'Rejected', bg: colors.dangerSoft, icon: XCircle, color: colors.danger },
  },

  complaint: {
    submitted: { label: 'Submitted', bg: colors.warningSoft, icon: Clock, color: colors.warning },
    in_progress: { label: 'In Progress', bg: colors.primarySoft, icon: Clock, color: colors.primary },
    resolved: { label: 'Resolved', bg: colors.successSoft, icon: CheckCircle, color: colors.success },
    closed: { label: 'Closed', bg: colors.offlineSoft, icon: XCircle, color: colors.offline },
  },

  foodOrder: {
    pending: { label: 'Pending', bg: colors.warningSoft, icon: Clock, color: colors.warning },
    confirmed: { label: 'Confirmed', bg: colors.primarySoft, icon: CheckCircle, color: colors.primary },
    preparing: { label: 'Preparing', bg: colors.primarySoft, icon: Clock, color: colors.primary },
    ready: { label: 'Ready', bg: colors.primarySoft, icon: CheckCircle, color: colors.primary },
    delivered: { label: 'Delivered', bg: colors.successSoft, icon: CheckCircle, color: colors.success },
    cancelled: { label: 'Cancelled', bg: colors.dangerSoft, icon: XCircle, color: colors.danger },
  },

  transaction: {
    completed: { label: 'Completed', bg: colors.successSoft, icon: CheckCircle, color: colors.success },
    pending: { label: 'Pending', bg: colors.warningSoft, icon: Clock, color: colors.warning },
    failed: { label: 'Failed', bg: colors.dangerSoft, icon: XCircle, color: colors.danger },
    cancelled: { label: 'Cancelled', bg: colors.offlineSoft, icon: XCircle, color: colors.offline },
  },

  bill: {
    pending: { label: 'Pending', bg: colors.warningSoft, icon: Clock, color: colors.warning },
    paid: { label: 'Paid', bg: colors.successSoft, icon: CheckCircle, color: colors.success },
    overdue: { label: 'Overdue', bg: colors.dangerSoft, icon: AlertTriangle, color: colors.danger },
  },
};

const StatusBadge = ({ status, type = 'leave' }) => {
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

  return (
    <View style={[styles.badge, { backgroundColor: data.bg }]}>
      {Icon && (
        <View style={styles.icon}>
          <Icon size={14} color={data.color} />
        </View>
      )}
      <Text className="text-xs font-semibold" style={[styles.label, { color: data.color }]}>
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
