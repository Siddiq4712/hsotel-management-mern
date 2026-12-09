import { withScreenPermission } from '../../auth/PermissionContext';
import { Text } from "../../components/common/ReferenceDesign";
import Screen from '../../components/common/Screen';
import Button from '../../components/common/Button';
import Card from '../../components/common/Card';
import { SectionTitle, useEmbeddedHeader } from '../../components/common/ReferenceDesign';
import { InfoNote, StudentIdentity } from '../../components/warden/WardenUI';
import { MapPin, Clock, ArrowLeft } from 'lucide-react-native';
import useForegroundScreen from '../../hooks/useForegroundScreen';
import Input from '../../components/common/Input';
import colors from '../../theme/colors';
import React, { useEffect, useMemo, useState } from 'react';
import { View, SectionList, ActivityIndicator, StyleSheet } from 'react-native';
import { AppAlert } from '../../utils/appAlert';
import * as Location from 'expo-location';
import Constants from 'expo-constants';
import { Picker } from '../../components/common/Picker';
import Header from '../../components/common/Header';
import { gpsAttendanceAPI, wardenAPI } from '../../api/api';

const CONFIG_RADIUS = Number(Constants.expoConfig?.extra?.GEOFENCE_RADIUS_M);
const DEFAULT_RADIUS = Number.isFinite(CONFIG_RADIUS) ? CONFIG_RADIUS : 150;
const DEFAULT_DURATION = 20;
const CONFIG_GEOFENCE = {
  latitude: Number(Constants.expoConfig?.extra?.GEOFENCE_LAT),
  longitude: Number(Constants.expoConfig?.extra?.GEOFENCE_LNG)
};
const hasConfiguredGeofence =
  Number.isFinite(CONFIG_GEOFENCE.latitude) &&
  Number.isFinite(CONFIG_GEOFENCE.longitude);

// Keep the one-second clock local so attendance rows do not render on each tick.
const SessionCountdown = React.memo(function SessionCountdown({ endTime, serverOffsetMs, active }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, endTime]);
  const remaining = Math.max(0, Math.floor((new Date(endTime).getTime() - now - serverOffsetMs) / 1000)) || 0;
  return <View style={styles.timer}><Clock size={18} color={colors.accent}/><Text style={styles.timerText}>{String(Math.floor(remaining / 60)).padStart(2, '0')}:{String(remaining % 60).padStart(2, '0')} remaining</Text></View>;
});

const GPSAttendanceScreen = ({ navigation }) => {
  const isFocused = useForegroundScreen();
  const embedded = useEmbeddedHeader();
  const [activeSession, setActiveSession] = useState(null);
  const [lastClosedSession, setLastClosedSession] = useState(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [summary, setSummary] = useState([]);
  const [students, setStudents] = useState([]);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [selectedBatch, setSelectedBatch] = useState('all');
  const [yearInput, setYearInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [refreshingSummary, setRefreshingSummary] = useState(false);
  const [starting, setStarting] = useState(false);
  const [closing, setClosing] = useState(false);
  const [radius, setRadius] = useState(String(DEFAULT_RADIUS));
  const [duration, setDuration] = useState(String(DEFAULT_DURATION));
  const [customRadius, setCustomRadius] = useState(!['150','200','250'].includes(String(DEFAULT_RADIUS)));
  const [customDuration, setCustomDuration] = useState(false);
  const sessionForResults = activeSession || lastClosedSession;
  const isSessionActive = !!activeSession;

  useEffect(() => {
    if (!isFocused) return;
    refreshActiveSession();
    fetchStudents();
  }, [isFocused]);

  useEffect(() => {
    if (!isFocused || !activeSession?.id) return;
    fetchSummary();
    const summaryTimer = setInterval(fetchSummary, 10000);
    return () => {
      clearInterval(summaryTimer);
    };
  }, [activeSession?.id, isFocused]);

  const studentsById = useMemo(() => {
    const map = new Map();
    students.forEach((s) => map.set(Number(s.id), s));
    return map;
  }, [students]);

  const matchesBatch = (student, batch) => {
    if (batch === 'all') return true;
    if (!student) return false;
    const target = String(batch).trim();
    if (student.erp_batch_year != null && String(student.erp_batch_year) === target) return true;
    const year = String(student.enrollment_year || '').trim();
    return year === target || year.startsWith(`${target}-`);
  };

  const filteredStudents = useMemo(() => {
    if (selectedBatch === 'all') return students;
    return students.filter((s) => matchesBatch(s, selectedBatch));
  }, [students, selectedBatch]);

  const filteredSummary = useMemo(() => {
    return summary.filter(s => s.resident_type !== 'guest' && matchesBatch(studentsById.get(Number(s.id)), selectedBatch));
  }, [summary, selectedBatch, studentsById]);
  const guestCheckIns = summary.filter(row => row.resident_type === 'guest' && row.status === 'CHECKED_IN');
  const guestsPresent = summary.filter(row => row.resident_type === 'guest' && row.status === 'P');

  const presentList = useMemo(
    () => filteredSummary.filter((s) => s.status === 'P'),
    [filteredSummary]
  );
  const absentList = useMemo(
    () => filteredSummary.filter((s) => s.status === 'A'),
    [filteredSummary]
  );
  const checkIns = filteredSummary.filter(student => student.status === 'CHECKED_IN');

  const refreshActiveSession = async () => {
    setLoading(true);
    try {
      const res = await gpsAttendanceAPI.getActiveSession({ session: 'EVENING' });
      const serverTime = new Date(res.data.server_time).getTime();
      setServerOffsetMs(serverTime - Date.now());
      if (res.data.active) {
        setActiveSession(res.data.session);
        setLastClosedSession(null);
      } else {
        setActiveSession(null);
      }
    } catch (error) {
      AppAlert.alert('Error', error.message || 'Failed to load session');
    } finally {
      setLoading(false);
    }
  };

  const fetchStudents = async (yearOverride) => {
    setStudentsLoading(true);
    try {
      const yearValue =
        typeof yearOverride === 'string' ? yearOverride : yearInput;
      const trimmedYear = yearValue?.trim();
      const res = await wardenAPI.getStudents(
        trimmedYear ? { enrollment_year: trimmedYear } : undefined
      );
      const fetchedStudents = res.data?.data || [];
      const normalizedStudents = fetchedStudents.map((student) => ({
        ...student,
        enrollment_year: student.enrollment_year || student.session || null,
        id: student.id || student.userId
      }));
      setStudents(normalizedStudents);
    } catch (error) {
      console.error('Failed to fetch enrolled students:', error);
    } finally {
      setStudentsLoading(false);
    }
  };

  const fetchSummary = async () => {
    if (!activeSession?.id) return;
    try {
      const res = await gpsAttendanceAPI.getSessionSummary(activeSession.id);
      const serverTime = new Date(res.data.server_time).getTime();
      setServerOffsetMs(serverTime - Date.now());
      setSummary(res.data.summary || []);
    } catch (error) {
      console.error(error);
    }
  };

  const handleRefreshSummary = async () => {
    if (refreshingSummary) return;
    setRefreshingSummary(true);
    try {
      await fetchSummary();
    } finally {
      setRefreshingSummary(false);
    }
  };

  const startSession = () => {
    setStarting(true);
    (async () => {
      try {
        let geofence_lat = CONFIG_GEOFENCE.latitude;
        let geofence_lng = CONFIG_GEOFENCE.longitude;
        if (!hasConfiguredGeofence) {
          const { status } = await Location.requestForegroundPermissionsAsync();
          if (status !== 'granted') {
            AppAlert.alert('Permission required', 'Location permission is needed to start attendance.');
            return;
          }

          const pos = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.High
          });
          geofence_lat = pos.coords.latitude;
          geofence_lng = pos.coords.longitude;
        }
        const duration_minutes = Number(duration || DEFAULT_DURATION);
        const geofence_radius_m = Number(radius || DEFAULT_RADIUS);

        const res = await gpsAttendanceAPI.startSession({
          session: 'EVENING',
          duration_minutes,
          geofence_lat,
          geofence_lng,
          geofence_radius_m
        });

        const serverTime = new Date(res.data.server_time).getTime();
        setServerOffsetMs(serverTime - Date.now());
        setActiveSession(res.data.session);
        setLastClosedSession(null);
        setSummary([]);
      } catch (error) {
        const existingSession = error?.response?.data?.session;
        if (existingSession) {
          setActiveSession(existingSession);
          setSummary([]);
          AppAlert.alert('Session Active', error?.response?.data?.message || 'Attendance session already active.');
        } else {
          AppAlert.alert('GPS Error', error.message || 'Failed to get location');
        }
      } finally {
        setStarting(false);
      }
    })();
  };

  const closeSession = async () => {
    if (!activeSession?.id) return;
    setClosing(true);
    try {
      const closeRes = await gpsAttendanceAPI.closeSession(activeSession.id);
      const closedSession = closeRes?.data?.session;
      const closedSessionId = closedSession?.id || activeSession.id;

      const summaryRes = await gpsAttendanceAPI.getSessionSummary(closedSessionId);
      const serverTime = new Date(summaryRes.data.server_time).getTime();
      setServerOffsetMs(serverTime - Date.now());
      setSummary(summaryRes.data.summary || []);
      setLastClosedSession(summaryRes.data.session || closedSession || null);
      setActiveSession(null);
    } catch (error) {
      AppAlert.alert('Error', error.message || 'Failed to close session');
    } finally {
      setClosing(false);
    }
  };

  const renderStudent = ({ item }) => {
    const tone = item.status === 'P' ? 'success' : item.status === 'A' ? 'danger' : 'warning';
    return <Card style={styles.studentCard}>
      <StudentIdentity name={item.userName} meta={[item.roll_number,item.distance != null ? 'Reported distance: '+Math.round(item.distance)+' m' : null].filter(Boolean).join(' · ')} style={{flex:1}} />
      {item.status === 'CHECKED_IN' && isSessionActive ? (
        <Button permissionAction="edit" onPress={() => AppAlert.alert('Confirm attendance', `Verify ${item.userName} in person before confirming.`, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Confirm present', onPress: async () => {
            try {
              await gpsAttendanceAPI.confirmAttendance(activeSession.id, item.id, item.resident_type);
              await fetchSummary();
            } catch (error) {
              AppAlert.alert('Attendance confirmation', error.message);
            }
          } },
        ])}>Verify</Button>
      ) : <Text style={[styles.statusPill,{backgroundColor:colors[tone+'Soft'],color:colors[tone]}]}>{item.status === 'CHECKED_IN' ? 'Unverified' : item.status}</Text>}
    </Card>;
  };
  const renderBatchSection = () => {
    const preview = filteredStudents.slice(0, 6);
    return <View style={{gap:12}}>
      <SectionTitle title="Enrolled students" action={studentsLoading?'Loading…':'Refresh'} onPress={studentsLoading?undefined:fetchStudents} />
      <Card style={{gap:14}}>
        <View style={styles.enrollmentSummary}>
          <View style={{flex:1,gap:4}}><Text style={styles.fieldLabel}>Enrollment year</Text><Text style={styles.summaryValue}>{selectedBatch==='all'?'All years':selectedBatch}</Text></View>
          <View style={{flex:1,gap:4}}><Text style={styles.fieldLabel}>Eligible students</Text><Text style={styles.summaryValue}>{studentsLoading?'—':filteredStudents.length}</Text></View>
        </View>
        <View style={styles.yearFilter}>
          <Input accessibilityLabel="Enrollment year" style={[styles.input,{flexGrow:1,flexBasis:110}]} keyboardType="numeric" value={yearInput} onChangeText={setYearInput} placeholder="e.g. 2025" maxLength={4} />
          <Button onPress={()=>{const trimmed=yearInput.trim();setSelectedBatch(trimmed||'all');fetchStudents(trimmed);}}>Apply</Button>
          <Button variant="ghost" onPress={()=>{setYearInput('');setSelectedBatch('all');fetchStudents('');}}>Clear</Button>
        </View>
        {studentsLoading?<ActivityIndicator color={colors.primary}/>:!filteredStudents.length?<Text style={styles.meta}>No enrolled students for this batch.</Text>:<View style={{gap:10}}>
          {preview.map(student=><StudentIdentity key={student.id} name={student.userName||student.username||student.name} meta={student.roll_number} />)}
          {filteredStudents.length>preview.length&&<Text style={styles.meta}>+{filteredStudents.length-preview.length} more students</Text>}
        </View>}
      </Card>
    </View>;
  };
  return <Screen><Header />
    <SectionList style={{flex:1}} keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:16,paddingBottom:32}}
      sections={sessionForResults?[
        ...(isSessionActive ? [{title:'Check-ins awaiting verification',data:checkIns}] : []),
        ...(isSessionActive && guestCheckIns.length ? [{title:'Guest check-ins awaiting verification',data:guestCheckIns}] : []),
        ...(guestsPresent.length ? [{title:'Guests present',data:guestsPresent}] : []),
        {title:'Present',data:presentList},{title:'Absent',data:absentList}
      ]:[]}
      keyExtractor={item=>String(item.id)} renderItem={renderStudent} stickySectionHeadersEnabled={false}
      renderSectionHeader={({section})=><Text style={styles.sectionHeader}>{section.title} · {section.data.length}</Text>}
      ListHeaderComponent={<View style={{gap:16,paddingBottom:16}}>
        {!embedded&&<Button variant="ghost" onPress={()=>navigation.navigate('AttendanceRecords')} style={{alignSelf:'flex-start'}}><ArrowLeft size={18} color={colors.primary}/>Attendance</Button>}
        {loading?<ActivityIndicator color={colors.primary}/>:sessionForResults?<>
          <Card style={styles.setup}>
            <View style={styles.locationIcon}><MapPin size={25} color={colors.accent}/></View>
            <Text style={styles.title}>{isSessionActive?'GPS session active':'Session completed'}</Text>
            {isSessionActive&&<SessionCountdown endTime={activeSession.end_time} serverOffsetMs={serverOffsetMs} active={isFocused} />}
            <View style={styles.sessionGrid}>
              {[[ 'Date',sessionForResults.attendance_date||'Not recorded' ],[ 'Enrollment year',selectedBatch==='all'?'All years':selectedBatch ],[ 'Radius',Math.round(sessionForResults.geofence_radius_m)+' m' ]].map(([label,value])=><View key={label} style={styles.sessionDetail}><Text style={styles.fieldLabel}>{label}</Text><Text style={styles.summaryValue}>{value}</Text></View>)}
            </View>
            {isSessionActive&&(
              <View style={styles.sessionActions}>
                <Button variant="ghost" onPress={handleRefreshSummary} loading={refreshingSummary} style={styles.refreshBtn}>Refresh check-ins</Button>
                <Button permissionAction="edit" variant="danger" onPress={closeSession} loading={closing} style={{flex:1}}>Close session</Button>
              </View>
            )}
          </Card>
          <View style={styles.results}>
            {[
              ...(isSessionActive ? [[ 'Check-ins',checkIns.length,'warning' ]] : []),
              [ 'Present',presentList.length,'success' ],
              [ 'Absent',absentList.length,'danger' ]
            ].map(([label,count,tone])=><Card key={label} style={{flex:1,gap:6,padding:16}}><Text style={styles.fieldLabel}>{label}</Text><Text style={{fontSize:26,fontWeight:'800',color:colors[tone]}}>{count}</Text></Card>)}
          </View>
        </>:<Card style={styles.setup}>
          <View style={styles.locationIcon}><MapPin size={25} color={colors.accent}/></View>
          <Text style={styles.title}>Evening GPS attendance</Text>
          <Text style={styles.setupDescription}>{hasConfiguredGeofence?'Start a timed session using the configured hostel coordinates.':'Start a timed session using your live location as the geofence center.'}</Text>
          <View style={styles.parameterGrid}>
            <View style={styles.parameter}><Text style={styles.fieldLabel}>Radius</Text>
              <Picker accessibilityLabel="GPS radius" triggerStyle={styles.pickerTrigger} selectedValue={customRadius?'custom':radius} onValueChange={value=>{setCustomRadius(value==='custom');if(value!=='custom')setRadius(value);}}>
                {['150','200','250'].map(value=><Picker.Item key={value} label={value+' m'} value={value}/>)}<Picker.Item label="Other" value="custom"/>
              </Picker>
              {customRadius&&<Input accessibilityLabel="Geofence radius in meters" style={styles.input} keyboardType="numeric" value={radius} onChangeText={setRadius} placeholder="Meters"/>}
            </View>
            <View style={styles.parameter}><Text style={styles.fieldLabel}>Duration</Text>
              <Picker accessibilityLabel="GPS duration" triggerStyle={styles.pickerTrigger} selectedValue={customDuration?'custom':duration} onValueChange={value=>{setCustomDuration(value==='custom');if(value!=='custom')setDuration(value);}}>
                {['15','20','30'].map(value=><Picker.Item key={value} label={value+' min'} value={value}/>)}<Picker.Item label="Other" value="custom"/>
              </Picker>
              {customDuration&&<Input accessibilityLabel="Session duration in minutes" style={styles.input} keyboardType="numeric" value={duration} onChangeText={setDuration} placeholder="Minutes"/>}
            </View>
          </View>
          <Button permissionAction="create" onPress={startSession} loading={starting}><MapPin size={19} color={colors.card}/>Start GPS session</Button>
        </Card>}
        <InfoNote icon={Clock}>Active results refresh every 10 seconds. This session uses its own geofence radius, separate from the Home location check.</InfoNote>
      </View>}
      ListFooterComponent={<View style={{paddingTop:16}}>{renderBatchSection()}</View>}
    />
  </Screen>;
};
export default withScreenPermission(GPSAttendanceScreen, 'gps-attendance');
const styles=StyleSheet.create({
  setup:{padding:20,gap:16,borderRadius:18},locationIcon:{width:50,height:50,borderRadius:14,backgroundColor:colors.accentSoft,alignSelf:'center',alignItems:'center',justifyContent:'center'},
  title:{fontSize:20,lineHeight:28,fontWeight:'700',color:colors.primaryDark,textAlign:'center'},setupDescription:{fontSize:13,lineHeight:20,color:colors.mutedText,textAlign:'center'},
  parameterGrid:{flexDirection:'row',flexWrap:'wrap',gap:12},parameter:{flexGrow:1,flexBasis:'44%',minWidth:115,gap:8},
  input:{backgroundColor:colors.background,borderWidth:1,borderColor:colors.borderStrong,borderRadius:12,paddingHorizontal:12,color:colors.text},fieldLabel:{fontSize:12,fontWeight:'700',color:colors.text},
  picker:{minHeight:50,backgroundColor:colors.background,borderWidth:1,borderColor:colors.borderStrong,borderRadius:12,overflow:'hidden'},pickerTrigger:{backgroundColor:colors.background,borderColor:colors.borderStrong},
  meta:{fontSize:12,lineHeight:18,color:colors.mutedText},yearFilter:{flexDirection:'row',flexWrap:'wrap',alignItems:'center',gap:8},
  enrollmentSummary:{flexDirection:'row',flexWrap:'wrap',gap:12,paddingBottom:14,borderBottomWidth:1,borderBottomColor:colors.border},summaryValue:{fontSize:14,fontWeight:'700',color:colors.text},
  sessionGrid:{flexDirection:'row',flexWrap:'wrap',gap:10},sessionDetail:{flexGrow:1,flexBasis:'44%',minWidth:110,gap:5,backgroundColor:colors.background,padding:12,borderRadius:12},
  sessionActions:{flexDirection:'row',flexWrap:'wrap',gap:10},refreshBtn:{flex:1,borderWidth:1,borderColor:colors.borderStrong},
  timer:{alignSelf:'center',flexDirection:'row',alignItems:'center',gap:8,backgroundColor:colors.accentSoft,padding:12,borderRadius:12},timerText:{fontSize:16,fontWeight:'700',color:colors.accent},
  results:{flexDirection:'row',gap:12},sectionHeader:{fontSize:15,fontWeight:'700',color:colors.text,marginVertical:12},
  studentCard:{padding:14,borderRadius:14,marginBottom:8,flexDirection:'row',alignItems:'center',gap:10},statusPill:{fontSize:12,fontWeight:'700',paddingHorizontal:10,paddingVertical:7,borderRadius:9},
});
