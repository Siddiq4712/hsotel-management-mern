import React from 'react';
import { StyleSheet, View } from 'react-native';
import { CalendarDays, Clock, DoorOpen, FileText, MapPin, NotebookText } from 'lucide-react-native';
import moment from 'moment';
import Card from '../../components/common/Card';
import { Text, ui } from '../../components/common/ReferenceDesign';
import colors from '../../theme/colors';
import { requestDate, requestStatus, requestTime } from '../../utils/requestDetails';

export const parentRequestTypes = {
  outpass: 'Gate pass',
  leave: 'Leave request',
  reduction: 'Mess reduction',
};

export function needsParentConsent(kind, item) {
  const awaitingParent = (item.awaiting_stages || []).includes('parent');
  if (kind === 'leave') return awaitingParent && item.status?.startsWith('pending');
  if (kind === 'reduction') return awaitingParent && ['pending_admin', 'needs_correction'].includes(item.status);
  if (!['pending', 'approved'].includes(item.status)) return false;
  const parentStep = item.ApprovalSteps?.find(step => step.stage === 'parent');
  return parentStep ? awaitingParent : item.Hostel?.parent_approval_required && !item.ParentDecision;
}

const fieldText = value => value?.trim() || 'Not recorded';
const readableName = value => value?.replaceAll('_', ' ').replace(/^./, first => first.toUpperCase());

export function parentRequestFields(kind, item) {
  if (kind === 'outpass') {
    const hasRecordedExit = Boolean(item.exit_time);
    return [
      ['Purpose of visit', fieldText(item.purpose), NotebookText],
      ['Destination', fieldText(item.destination), MapPin],
      [hasRecordedExit ? 'Exit date and time' : 'Scheduled exit date and time', requestTime(item.exit_time || item.from_date), DoorOpen],
      ['Expected return date and time', requestTime(item.to_date), Clock],
    ];
  }
  const isLeave = kind === 'leave';
  const category = isLeave ? readableName(item.leave_type) : item.category === 'od' ? 'On duty (OD)' : readableName(item.category);
  return [
    [isLeave ? 'Leave type' : 'Reduction category', category || 'Not recorded', NotebookText],
    ['Reason', fieldText(item.reason), FileText],
    ...(!isLeave && item.activity?.trim() ? [['Activity', item.activity.trim(), NotebookText]] : []),
    ['From date', requestDate(item.from_date), CalendarDays],
    ['To date', requestDate(item.to_date), CalendarDays],
  ];
}

function StatusBadge({ label, tone }) {
  return <Text style={[styles.badge, { backgroundColor: colors[`${tone}Soft`] || colors.surface, color: colors[tone] }]}>{label}</Text>;
}

const stageNames = { parent: 'Parent', tutor: 'Tutor', warden: 'Warden', admin: 'Admin', security: 'Security' };
const stageStates = {
  pending: ['Pending', 'warning'],
  approved: ['Approved', 'success'],
  rejected: ['Rejected', 'danger'],
  declined: ['Declined', 'danger'],
  skipped_override: ['Overridden', 'mutedText'],
};

export default function ParentRequestCard({ kind, item, title = parentRequestTypes[kind], showApproval = false, children }) {
  const overdue = item.status === 'outside' && item.to_date && moment(item.to_date).isBefore(moment());
  const overall = overdue ? { tone: 'danger', label: 'Outside · Return overdue' } :
    needsParentConsent(kind, item) ? { tone: 'warning', label: 'Awaiting consent' } : requestStatus(item);
  const steps = item.ApprovalSteps?.length ? item.ApprovalSteps :
    item.ParentDecision?.decision ? [{ stage: 'parent', status: item.ParentDecision.decision }] : [];

  return <Card style={styles.card}>
    <View style={styles.heading}>
      <Text accessibilityRole="header" style={ui.sectionTitle}>{title}</Text>
      <StatusBadge {...overall} />
    </View>
    <View style={styles.details}>
      {parentRequestFields(kind, item).map(([label, value, Icon]) => <View key={label} style={styles.field}>
        <Icon size={17} color={colors.primary} />
        <View style={styles.fieldText}>
          <Text style={styles.label}>{label}</Text>
          <Text style={styles.value}>{value}</Text>
        </View>
      </View>)}
    </View>
    {showApproval && steps.length > 0 && <View style={styles.steps}>
      <Text style={styles.label}>Approval stages</Text>
      {steps.map((step, index) => {
        const [label, tone] = stageStates[step.status] || [readableName(step.status) || 'Unknown', 'mutedText'];
        return <View key={`${step.stage}-${index}`} style={styles.heading}>
          <Text style={styles.stage}>{stageNames[step.stage] || readableName(step.stage)}</Text>
          <StatusBadge label={label} tone={tone} />
        </View>;
      })}
    </View>}
    {children}
  </Card>;
}

const styles = StyleSheet.create({
  card: { padding: 16, gap: 12, borderColor: colors.border },
  heading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  badge: { fontSize: 12, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  details: { gap: 10, padding: 12, borderRadius: 12, backgroundColor: colors.surface },
  field: { flexDirection: 'row', alignItems: 'flex-start', gap: 9 },
  fieldText: { flex: 1, minWidth: 0, gap: 2 },
  label: { fontSize: 12, fontWeight: '600', color: colors.mutedText },
  value: { fontSize: 16, lineHeight: 23, fontWeight: '700', color: colors.text },
  steps: { gap: 7 },
  stage: { fontSize: 14, fontWeight: '600', color: colors.text },
});
