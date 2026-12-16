import RequestQueue from '../../components/warden/RequestQueue';
import { useNavigation } from '@react-navigation/native';
import TouchableOpacity from '../../components/common/Touchable';
import useUnsavedChangesGuard from '../../hooks/useUnsavedChangesGuard';
import { ErrorState } from '../../components/common/States';
import { withScreenPermission } from '../../auth/PermissionContext';
import { Segments, useEmbeddedHeader } from '../../components/common/ReferenceDesign';
import { Text } from "../../components/common/ReferenceDesign";
import RequestDetails, { personName, displayDate } from '../../components/common/RequestDetails';
import WardenRequestCard from '../../components/warden/WardenRequestCard';
import Screen from '../../components/common/Screen';
import Input from '../../components/common/Input';
import Button from '../../components/common/Button';
import ReviewSheet from '../../components/common/ReviewSheet';
import colors from '../../theme/colors';
import React, { useState, useCallback } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { View, FlatList } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { showNotice } from '../../utils/appAlert';
import { Flag, Image as ImageIcon, Tag } from 'lucide-react-native';
import { wardenAPI } from '../../api/api';
import { openComplaintPhoto } from '../../utils/complaintPhotos';
import AppHeader from '../../components/common/AppHeader';
import { ListState, fieldStyle } from '../../components/warden/WardenPage';

const isOpen = item => ['submitted', 'in_progress'].includes(item.status);

const ComplaintManagementScreen = ({ requestId } = {}) => {
  const [filter,setFilter]=useState('open');
  const [failed,setFailed]=useState(false);
  const detailView = requestId != null;
  const navigation = useNavigation();
  const [complaints, setComplaints] = useState([]);
  const embedded = useEmbeddedHeader();
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saveError,setSaveError]=useState("");
  const [modalVisible, setModalVisible] = useState(false);
  const [selectedComplaint, setSelectedComplaint] = useState(null);
  const [resolution, setResolution] = useState('');
  const [statusUpdate, setStatusUpdate] = useState('');
  const [actionLoading, setActionLoading] = useState(false);

  const needsNote=['resolved','closed'].includes(statusUpdate);
  const missingNote=['resolved','closed'].includes(statusUpdate)&&!resolution.trim();
  const guard=useUnsavedChangesGuard(modalVisible && (statusUpdate!==selectedComplaint?.status || resolution !== (selectedComplaint?.resolution||'')),()=>setModalVisible(false));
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
    setSaveError("");
    setActionLoading(true);
    try {
      await wardenAPI.updateComplaint(selectedComplaint.id, { 
        status: statusUpdate, 
        resolution: resolution 
      });
      showNotice(statusUpdate==='closed'?'Complaint closed':'Complaint resolved', selectedComplaint?.subject||'');
      setModalVisible(false);
      fetchComplaints();
    } catch (e) {
      setSaveError(e.response?.data?.message||e.message||"Unable to save. Try again.");
    } finally {
      setActionLoading(false);
    }
  };

  // One tap: "Start work" needs no note. Resolving or closing opens the sheet because a note is required.
  const startWork = async item => {
    if (actionLoading) return;
    setActionLoading(true);
    try {
      await wardenAPI.updateComplaint(item.id, { status: 'in_progress', resolution: item.resolution || '' });
      showNotice('Marked in progress', item.subject || '');
      fetchComplaints();
    } catch (e) {
      showNotice('Could not update the complaint', e.response?.data?.message || e.message || 'Try again.');
    } finally {
      setActionLoading(false);
    }
  };
  function editStatus(item, status = 'resolved') {
    setSelectedComplaint(item);
    setResolution(item.resolution||'');
    setStatusUpdate(status);
    setSaveError('');
    setModalVisible(true);
  }
  const complaintAction = (item, both = false) => <>
    {item.status==='submitted'&&<Button permissionAction="edit" variant={both?'secondary':'primary'} style={{flexBasis:110,flexGrow:1,paddingHorizontal:8}}
      disabled={actionLoading||loading} accessibilityLabel={'Start work on '+item.subject} onPress={()=>startWork(item)}>Start work</Button>}
    {(both||item.status==='in_progress')&&<Button permissionAction="edit" style={{flexBasis:110,flexGrow:1,paddingHorizontal:8}}
      disabled={actionLoading||loading} accessibilityLabel={'Resolve '+item.subject} onPress={()=>editStatus(item,'resolved')}>Resolve</Button>}
  </>;
  const priority=['urgent','high','medium','low'];
  const rows=complaints.filter(item=>detailView?String(item.id)===String(requestId):
    (filter==='all'||(filter==='open'?isOpen(item):item.status===filter)) &&
    [item.Student?.userName,item.Student?.roll_number,item.subject,item.category,item.description].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a,b)=>priority.indexOf(a.priority)-priority.indexOf(b.priority)||Date.parse(a.createdAt)-Date.parse(b.createdAt));
  const renderComplaintItem = ({ item }) => detailView ? <RequestDetails detailLayout={detailView} kind="Complaint" studentMeta={item.Student?.roll_number}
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
        style={{minHeight:48,flexDirection:'row',alignItems:'center',gap:8,paddingHorizontal:12,paddingVertical:6,borderRadius:9,backgroundColor:colors.primarySoft,borderWidth:1,borderColor:colors.primaryTint}}>
        <ImageIcon size={14} color={colors.primary}/><Text style={{fontSize:12,fontWeight:'600',color:colors.primary}}>{`Photo ${index+1}`}</Text>
      </TouchableOpacity>)}
    </View>}
  </RequestDetails> : <WardenRequestCard
    reference={'Complaint #'+item.id} domain="complaint" status={item.status}
    facts={[{icon:Tag,label:'Category',value:item.category?item.category.replace(/_/g,' ').replace(/^./,c=>c.toUpperCase()):'General'},
      {icon:Flag,label:'Priority',value:item.priority?item.priority.replace(/^./,c=>c.toUpperCase()):null,tone:['urgent','high'].includes(item.priority)?'danger':undefined}]}
    name={personName(item.Student,item.student_id)} meta={item.Student?.roll_number}
    title={item.subject} summary={item.description} submitted={'Raised '+displayDate(item.createdAt)}
    attention={item.status==='submitted'&&['urgent','high'].includes(item.priority)?(item.priority==='urgent'?'Urgent: not yet started':'High priority: not yet started'):null}
    attachments={item.photos?.length}
    onReview={()=>navigation.navigate('WardenRequestDetails',{kind:'complaints',requestId:item.id})}
    action={isOpen(item)?complaintAction(item):null}/>;

  return (
    <Screen>
      {!embedded && <AppHeader back title={detailView ? 'Complaint' : 'Complaints'} settings={false} />}
      {detailView ? <FlatList data={rows} renderItem={renderComplaintItem} keyExtractor={item=>String(item.id)}
        contentContainerStyle={{padding:16,paddingBottom:32,maxWidth:720,width:'100%',alignSelf:'center'}}
        refreshing={loading&&rows.length>0} onRefresh={fetchComplaints}
        ListHeaderComponent={failed&&rows.length>0?<ErrorState message="Unable to refresh." onRetry={fetchComplaints}/>:null}
        ListEmptyComponent={<ListState empty loading={loading} error={failed?'Unable to load this complaint.':''}
          onRetry={fetchComplaints} emptyTitle="This complaint is unavailable"/>}/>
      : null}
      {detailView&&rows[0]&&isOpen(rows[0])&&<SafeAreaView edges={['bottom']} style={{flexDirection:'row',gap:8,padding:12,backgroundColor:colors.card,borderTopWidth:1,borderTopColor:colors.border}}>
        {complaintAction(rows[0],true)}
      </SafeAreaView>}
      {!detailView ?
        <RequestQueue data={rows} renderItem={renderComplaintItem} loading={loading}
          error={failed?'Unable to load complaints.':''} onRefresh={fetchComplaints}
          filters={[['open','Open · '+complaints.filter(isOpen).length],['resolved','Resolved'],['all','All']]}
          value={filter} onChange={setFilter} query={search} onSearch={setSearch} searchLabel="Search student or complaint"
          emptyTitle={filter==='open'?'No open complaints':filter==='resolved'?'No resolved complaints':'No complaints yet'}
          emptyBody={filter==='open'?'New complaints from students will appear here.':undefined}/> : null}
      <ReviewSheet visible={modalVisible} title={statusUpdate==='closed'?'Close complaint':'Resolve complaint'} description={[selectedComplaint?.Student?.userName,selectedComplaint?.subject].filter(Boolean).join(' · ')} busy={actionLoading} onClose={()=>guard(()=>setModalVisible(false))}>
            <Segments items={[['resolved','Fixed'],['closed','Closed, no action']]} value={statusUpdate} onChange={value=>{setStatusUpdate(value);setSaveError('');}}/>
            {needsNote&&<>
            <Text style={{ fontWeight: '600', color: colors.text }}>{statusUpdate==='closed'?'Why is no action needed? *':'What was done? *'}</Text>
            <Input
              accessibilityLabel="Complaint resolution note"
              placeholder={statusUpdate==='closed'?'For example: duplicate of another complaint':'For example: replaced the fan regulator'}
              multiline
              value={resolution}
              onChangeText={setResolution}
              style={{ minHeight: 100, ...fieldStyle, padding: 14 }}
              textAlignVertical="top"
            />

            {missingNote&&<Text accessibilityRole="alert" style={{color:colors.danger}}>Enter a resolution note to save.</Text>}
            </>}
            {!!saveError&&<Text accessibilityRole="alert" style={{color:colors.danger}}>{saveError}</Text>}
            <Button permissionAction="edit"
              disabled={actionLoading||missingNote||!statusUpdate||statusUpdate===selectedComplaint?.status}
              loading={actionLoading}
              onPress={updateStatus}
            >
              {statusUpdate==="resolved"?"Resolve complaint":statusUpdate==="closed"?"Close complaint":"Save update"}
            </Button>

      </ReviewSheet>
    </Screen>
  );
};

export default withScreenPermission(ComplaintManagementScreen, 'complaint-management');
