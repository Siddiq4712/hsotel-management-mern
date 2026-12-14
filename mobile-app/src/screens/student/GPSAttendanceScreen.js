import TouchableOpacity from '../../components/common/Touchable';
import { PermissionTouchable, withScreenPermission } from '../../auth/PermissionContext';
import { Text } from '../../components/common/ReferenceDesign';
import { useStudentVisible } from '../../components/student/StudentPresentation';
import colors from '../../theme/colors';
import React, { useEffect, useState } from 'react';
import { View, ActivityIndicator, StyleSheet } from 'react-native';
import { AppAlert } from '../../utils/appAlert';
import * as Location from 'expo-location';
import Header from '../../components/student/StudentHeader';
import { gpsAttendanceAPI, guestAPI } from '../../api/api';

const GPSAttendanceScreen = ({ embedded = false, guest = false, onSessionRefresh }) => {
  const isVisible = useStudentVisible();
  const attendanceAPI = guest ? guestAPI : gpsAttendanceAPI;
  const [activeSession, setActiveSession] = useState(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [nowTick, setNowTick] = useState(Date.now);
  const [loading, setLoading] = useState(false);
  const [marking, setMarking] = useState(false);
  const [markedStatus, setMarkedStatus] = useState(null);

  const remainingSeconds = activeSession ? Math.max(0, Math.floor(
    (new Date(activeSession.end_time).getTime() - nowTick - serverOffsetMs) / 1000
  )) : 0;

  const refreshActiveSession = async () => {
    setLoading(true);
    try {
      const { data } = await attendanceAPI.getActiveSession({ session: 'EVENING' });
      const now = Date.now();
      setNowTick(now);
      setServerOffsetMs(new Date(data.server_time).getTime() - now);
      setActiveSession(data.active ? data.session : null);
      setMarkedStatus(data.session?.check_in_status || null);
    } catch (error) {
      AppAlert.alert('Check-in unavailable', error.message);
    } finally {
      setLoading(false);
    }
  };

  const handleRefresh = () => {
    refreshActiveSession();
    onSessionRefresh?.();
  };

  useEffect(() => {
    if (isVisible) refreshActiveSession();
  }, [isVisible]);

  useEffect(() => {
    if (!isVisible || !activeSession) return;
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isVisible, activeSession]);

  const markAttendance = async () => {
    setMarking(true);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') {
        AppAlert.alert('Location required', 'Allow location access to submit a GPS check-in.');
        return;
      }
      const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const { data } = await attendanceAPI.markAttendance({
        latitude: coords.latitude, longitude: coords.longitude, session: 'EVENING'
      });
      setMarkedStatus(data.status);
      AppAlert.alert('Attendance check-in', data.message);
    } catch (error) {
      AppAlert.alert('Check-in unavailable', error.message);
    } finally {
      setMarking(false);
    }
  };

  return (
    <View style={[styles.container, embedded && { flex: 0 }]}>
      {!embedded && <Header title="Attendance" />}
      <View style={[styles.content, embedded && { flex: 0 }]}>
        <Text style={styles.title}>Evening Attendance</Text>

        {loading ? (
          <ActivityIndicator color={colors.primary} />
        ) : activeSession ? (
          <View style={styles.card}>
            <Text style={styles.label}>Session Active</Text>
            <Text style={styles.meta}>Ends in: {Math.floor(remainingSeconds / 60)}m {remainingSeconds % 60}s</Text>
            <Text style={styles.meta}>Your warden will confirm your presence in person.</Text>
            <PermissionTouchable permissionAction="create" onPress={markAttendance}
              disabled={marking || Boolean(markedStatus) || remainingSeconds === 0}
              style={[styles.markBtn, (marking || markedStatus || remainingSeconds === 0) && { opacity: 0.6 }]}>
              <Text style={styles.markBtnText}>
                {markedStatus === 'P' ? 'Attendance confirmed' : markedStatus === 'PENDING'
                  ? 'Awaiting verification' : marking ? 'Submitting…' : 'Submit check-in'}
              </Text>
            </PermissionTouchable>
            <TouchableOpacity onPress={handleRefresh} style={styles.refreshBtn}>
              <Text style={styles.refreshText}>Refresh</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.label}>No active session</Text>
            <Text style={styles.meta}>
              Wait for the warden to start evening attendance.
            </Text>
            <TouchableOpacity onPress={handleRefresh} style={styles.refreshBtn}>
              <Text style={styles.refreshText}>Refresh</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    </View>
  );
};

export default withScreenPermission(GPSAttendanceScreen, 'gps-attendance');
export const GuestGPSAttendance = withScreenPermission(GPSAttendanceScreen, 'guest-attendance');

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1, padding: 16 },
  title: { fontSize: 16, fontWeight: '700', color: colors.primaryDark, marginBottom: 12 },
  card: {
    backgroundColor: colors.card,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border
  },
  label: { fontSize: 14, fontWeight: '700', marginBottom: 6 },
  meta: { color: colors.mutedText, fontSize: 14, marginBottom: 8 },
  markBtn: {
    backgroundColor: colors.buttonBackground,
    padding: 14, minHeight: 48,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 12
  },
  markBtnText: { color: colors.card, fontWeight: '700' },
  refreshBtn: {
    backgroundColor: colors.border,
    padding: 14, minHeight: 48,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 10
  },
  refreshText: { color: colors.text, fontWeight: '700' }
});
