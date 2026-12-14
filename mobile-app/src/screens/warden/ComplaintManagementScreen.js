import TouchableOpacity from '../../components/common/Touchable';
import { Segments } from '../../components/common/ReferenceDesign';
import useUnsavedChangesGuard from '../../hooks/useUnsavedChangesGuard';
import { ErrorState } from '../../components/common/States';
import { withScreenPermission } from '../../auth/PermissionContext';
import { useEmbeddedHeader } from '../../components/common/ReferenceDesign';
import { Text } from "../../components/common/ReferenceDesign";
import RequestDetails, { personName, displayDate } from '../../components/common/RequestDetails';
import WardenRequestCard from '../../components/warden/WardenRequestCard';
import { SearchField } from '../../components/warden/WardenUI';
import Screen from '../../components/common/Screen';
import MoreSectionNav from '../../components/common/MoreSectionNav';
import Input from '../../components/common/Input';
import Button from '../../components/common/Button';
import ReviewSheet from '../../components/common/ReviewSheet';
import colors from '../../theme/colors';
import React, { useState, useCallback } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { View, FlatList, ActivityIndicator } from 'react-native';
import { AppAlert, showNotice } from '../../utils/appAlert';
import { Image as ImageIcon } from 'lucide-react-native';
import { wardenAPI } from '../../api/api';
import { openComplaintPhoto } from '../../utils/complaintPhotos';
import Header from '../../components/common/Header';

const ComplaintManagementScreen = ({ requestId } = {}) => {
  const [filter,setFilter]=useState('open');
  const [failed,setFailed]=useState(false);
  const detailView = requestId != null;
  const RequestCard = detailView ? RequestDetails : WardenRequestCard;
  const [complaints, setComplaints] = useState([]);
  const embedded = useEmbeddedHeader();
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const [selectedComplaint, setSelectedComplaint] = useState(null);
  const [resolution, setResolution] = useState('');
  const [statusUpdate, setStatusUpdate] = useState('');
  const [actionLoading, setActionLoading] = useState(false);

  const missingNote=['resolved','closed'].includes(statusUpdate)&&!resolution.trim();
  const guard=useUnsavedChangesGuard(modalVisible && resolution !== (selectedComplaint?.resolution||''),()=>setModalVisible(false));
  useFocusEffect(useCallback(() => { fetchComplaints(); }, [requestId]));

  const fetchComplaints = async () => {
    setLoading(true);
    try {
      const res = await wardenAPI.getComplaints(detailView?{id:requestId}:{});
      setFailed(false);
      setComplaints(res.data.data);
    } catch (e) {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  const updateStatus = async () => {
    if (!statusUpdate || missingNote) return;
    setActionLoading(true);
    try {
      await wardenAPI.updateComplaint(selectedComplaint.id, { 
        status: statusUpdate, 
        resolution: resolution 
      });
      showNotice("Updated", `Complaint marked as ${statusUpdate}`);
      setModalVisible(false);
      fetchComplaints();
    } catch (e) {
      AppAlert.alert("Error", e.message);
    } finally {
      setActionLoading(false);
    }
  };

  const renderComplaintItem = ({ item }) => <RequestCard detailLayout={detailView} kind="Complaint" studentMeta={item.Student?.roll_number}
    title={item.subject} reference={item.id} status={item.status}
    submittedBy={personName(item.Student,item.student_id)}
    reviewedBy={item.assigned_to?personName(item.AssignedTo,item.assigned_to):null} reviewLabel="Assigned to"
    submittedAt={item.createdAt} reason={item.description} reasonLabel="Description"
    fields={[
      {label:'Category',value:item.category}, {label:'Priority',value:item.priority,tone:['urgent','high'].includes(item.priority)?'danger':'warning'},
      {label:'Resolved on',value:item.resolved_date?displayDate(item.resolved_date):null},
      {label:'Resolution',value:item.resolution,full:true},
      {label:'Reason for reopening',value:item.reopen_note,full:true},
    ]}>
    {Array.isArray(item.photos)&&item.photos.length>0&&<View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>
      {item.photos.map((photo,index)=><TouchableOpacity key={photo.key||index} accessibilityRole="button"
        accessibilityLabel={`Open complaint photo ${index+1}`} onPress={()=>openComplaintPhoto('warden',item.id,photo)}
        style={{flexDirection:'row',alignItems:'center',gap:6,paddingHorizontal:10,paddingVertical:6,borderRadius:9,backgroundColor:colors.primarySoft,borderWidth:1,borderColor:colors.primaryTint}}>
        <ImageIcon size={14} color={colors.primary}/><Text style={{fontSize:12,fontWeight:'600',color:colors.primary}}>{`Photo ${index+1}`}</Text>
      </TouchableOpacity>)}
    </View>}
    {item.status!=='resolved'&&item.status!=='closed'&&<Button variant="secondary" disabled={loading||actionLoading}
      onPress={()=>{setSelectedComplaint(item);setResolution(item.resolution||'');setStatusUpdate(item.status);setModalVisible(true);}}>Update status</Button>}
  </RequestCard>;

  return (
    <Screen className="flex-1 bg-background">
      <Header />
      <MoreSectionNav />
      <View className="p-4 flex-1">
        {!embedded && <Text className="text-2xl font-bold text-indigo-900 mb-4">Complaints</Text>}
        {!detailView && <SearchField accessibilityLabel="Search requests" placeholder="Search complaints" value={search} onChangeText={setSearch} style={{ marginBottom: 12 }} />}
        {failed&&<ErrorState message="Unable to load complaints." onRetry={fetchComplaints}/>}
        {!detailView&&<Segments items={[['open','Open'],['resolved','Resolved'],['all','All']]} value={filter} onChange={setFilter}/>}
          <FlatList style={{flex:1}}
            keyboardShouldPersistTaps="handled"
            refreshing={loading}
            onRefresh={fetchComplaints}
            ListEmptyComponent={loading ? <ActivityIndicator color={colors.primary} size="large" style={{padding:32}}/> : <Text className="text-center text-gray-600 py-6">{detailView ? 'This complaint is unavailable.' : 'No complaints found.'}</Text>}
            data={complaints.filter(item => detailView ? String(item.id) === String(requestId) :
              (filter==='all'||(filter==='open'?['submitted','in_progress'].includes(item.status):item.status===filter)) &&
              [item.Student?.userName,item.Student?.roll_number,item.subject,item.category,item.description].join(' ').toLowerCase().includes(search.toLowerCase()))
              .sort((a,b)=>['urgent','high','medium','low'].indexOf(a.priority)-['urgent','high','medium','low'].indexOf(b.priority)||Date.parse(a.createdAt)-Date.parse(b.createdAt))}
            renderItem={renderComplaintItem}
            keyExtractor={item => item.id.toString()}
            contentContainerStyle={{ paddingBottom: 20 }}
          />
      </View>

      <ReviewSheet visible={modalVisible} title="Update complaint" description={selectedComplaint?.subject} busy={actionLoading} onClose={()=>guard(()=>setModalVisible(false))}>
            <Text style={{ fontWeight: '600', color: colors.text }}>Status</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {['in_progress', 'resolved', 'closed'].map((s) => (
                <Button
                  key={s}
                  disabled={actionLoading}
                  onPress={() => setStatusUpdate(s)}
                  variant={statusUpdate === s ? 'primary' : 'secondary'}
                  accessibilityState={{ selected: statusUpdate === s, disabled: actionLoading }}
                >
                  <Text className={`capitalize font-medium ${statusUpdate === s ? 'text-white' : 'text-gray-600'}`}>
                    {s.replace('_', ' ')}
                  </Text>
                </Button>
              ))}
            </View>

            <Text style={{ fontWeight: '600', color: colors.text }}>Resolution note</Text>
            <Input
              accessibilityLabel="Complaint resolution note"
              placeholder="Describe the solution..."
              multiline
              value={resolution}
              onChangeText={setResolution}
              className="bg-white border border-gray-300 rounded-xl p-4 text-gray-800"
              style={{ minHeight: 100 }}
              textAlignVertical="top"
            />

            {missingNote&&<Text accessibilityRole="alert" style={{color:colors.danger}}>Enter a resolution note to save.</Text>}
            <Button permissionAction="edit"
              disabled={actionLoading||missingNote||!statusUpdate}
              loading={actionLoading}
              onPress={updateStatus}
            >
              <Text className="text-white font-bold text-lg">Save Changes</Text>
            </Button>

      </ReviewSheet>
    </Screen>
  );
};

export default withScreenPermission(ComplaintManagementScreen, 'complaint-management');
