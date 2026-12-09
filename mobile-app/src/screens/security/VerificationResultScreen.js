import { withScreenPermission } from '../../auth/PermissionContext';
import Screen from '../../components/common/Screen';
import { Text } from "../../components/common/ReferenceDesign";
import Button from '../../components/common/Button';
import Card from '../../components/common/Card';
import colors from '../../theme/colors';
import React from 'react';
import { View, Image, ScrollView, StyleSheet } from 'react-native';
import { CheckCircle, XCircle, AlertTriangle, User, ScanLine } from 'lucide-react-native';
import moment from 'moment';

const getDurationDifference = (toDate, returnDate) => {
  if (!toDate || !returnDate) return null;
  const expected = moment(toDate);
  const actual = moment(returnDate);
  const diffMs = actual.diff(expected); // Positive if late, negative if early
  const isLate = diffMs > 0;
  const absDiff = Math.abs(diffMs);

  const duration = moment.duration(absDiff);
  const days = Math.floor(duration.asDays());
  const hours = duration.hours();
  const minutes = duration.minutes();

  let parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (parts.length === 0) return 'Right on time';

  return `${parts.join(' ')} ${isLate ? 'late' : 'early'}`;
};

const Detail = ({ label, value, tone }) => value ? (
  <View style={styles.detail}>
    <Text style={styles.detailLabel}>{label}</Text>
    <Text style={[styles.detailValue, tone && { color: tone }]}>{value}</Text>
  </View>
) : null;

const VerificationResultScreen = ({ route, navigation }) => {
  const { success, message, outpass } = route.params || {};

  const isReturn = message?.toLowerCase().includes('return') || outpass?.status === 'completed' || outpass?.status === 'late_return';
  const returnedAt = outpass?.return_time || outpass?.updatedAt;
  const isLateComer = isReturn && outpass?.to_date && moment(returnedAt).isAfter(moment(outpass.to_date));
  const student = outpass?.Student;

  // The verdict is read from a distance at the gate, so it gets the full-width colour band.
  const tone = !success ? 'danger' : isLateComer ? 'warning' : 'success';
  const band = {
    success: { bg: colors.success, Icon: CheckCircle },
    warning: { bg: colors.warning, Icon: AlertTriangle },
    danger: { bg: colors.danger, Icon: XCircle },
  }[tone];

  return (
    <Screen><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <View style={[styles.band, { backgroundColor: band.bg }]} accessibilityRole="alert" accessibilityLiveRegion="assertive">
        <band.Icon size={40} color={colors.card} />
        <Text style={styles.bandTitle}>{message || (success ? 'Verification successful' : 'Verification failed')}</Text>
        {isLateComer && <Text style={styles.bandNote}>Late return · {getDurationDifference(outpass.to_date, returnedAt)}</Text>}
      </View>

      {student && (
        <Card style={styles.card}>
          {/* Large photo: the guard compares it with the person at the gate. */}
          <View style={styles.identity}>
            {student.profile_picture ? (
              <Image source={{ uri: student.profile_picture }} style={styles.photo} accessibilityLabel={`Photo of ${student.userName}`} />
            ) : (
              <View style={[styles.photo, styles.photoEmpty]}>
                <User size={36} color={colors.mutedText} />
                <Text style={styles.noPhoto}>No photo</Text>
              </View>
            )}
            <View style={styles.identityText}>
              <Text style={styles.name}>{student.userName}</Text>
              <Text style={styles.roll}>{student.roll_number || 'No roll number'}</Text>
              <Text style={styles.hostel}>{outpass.Hostel?.name || student.Hostel?.name || 'Hostel not set'}</Text>
            </View>
          </View>

          <View style={styles.details}>
            <Detail label="Purpose of visit" value={outpass.purpose?.trim() || 'Not recorded'} />
            <Detail label="Destination" value={outpass.destination} />
            <Detail label="Return by" value={outpass.to_date ? moment(outpass.to_date).format('D MMM, h:mm A') : null} />
            {isReturn && outpass.to_date && returnedAt && (
              <Detail label="Returned" value={`${moment(returnedAt).format('D MMM, h:mm A')} (${getDurationDifference(outpass.to_date, returnedAt)})`}
                tone={isLateComer ? colors.danger : colors.success} />
            )}
          </View>
        </Card>
      )}

      <View style={styles.actions}>
        <Button onPress={() => navigation.popTo('QRScanner', { manual: false })} style={styles.primary}>
          <ScanLine size={20} color={colors.buttonText} />
          <Text style={styles.primaryLabel}>Scan next</Text>
        </Button>
        <Button variant="secondary" onPress={() => navigation.getParent('SecurityTabs').jumpTo('SecurityDashboard')} style={styles.secondary}>
          Back to console
        </Button>
      </View>
    </ScrollView></Screen>
  );
};

const styles = StyleSheet.create({
  content: { padding: 16, paddingBottom: 32, gap: 16 },
  band: { borderRadius: 16, paddingVertical: 22, paddingHorizontal: 18, alignItems: 'center', gap: 8 },
  bandTitle: { color: colors.card, fontSize: 20, fontWeight: '800', textAlign: 'center' },
  bandNote: { color: colors.card, fontSize: 14, fontWeight: '600', opacity: 0.95 },
  card: { padding: 16, gap: 16 },
  identity: { flexDirection: 'row', gap: 14, alignItems: 'center' },
  photo: { width: 96, height: 112, borderRadius: 12, backgroundColor: colors.surface },
  photoEmpty: { alignItems: 'center', justifyContent: 'center', gap: 4, borderWidth: 1, borderColor: colors.border },
  noPhoto: { fontSize: 11, color: colors.mutedText },
  identityText: { flex: 1, minWidth: 0, gap: 3 },
  name: { fontSize: 19, fontWeight: '800', color: colors.text },
  roll: { fontSize: 15, fontWeight: '600', color: colors.text, fontVariant: ['tabular-nums'] },
  hostel: { fontSize: 13, color: colors.mutedText },
  details: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 4 },
  detail: { flexDirection: 'row', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.surface },
  detailLabel: { width: 92, fontSize: 13, color: colors.mutedText },
  detailValue: { flex: 1, minWidth: 0, fontSize: 14, fontWeight: '600', color: colors.text },
  actions: { gap: 10 },
  primary: { minHeight: 56, borderRadius: 14, gap: 8 },
  primaryLabel: { color: colors.buttonText, fontSize: 16, fontWeight: '700' },
  secondary: { minHeight: 48, borderRadius: 14 },
});

export default withScreenPermission(VerificationResultScreen, 'gate-scan');
