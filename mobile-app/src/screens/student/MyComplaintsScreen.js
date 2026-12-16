import TouchableOpacity from '../../components/common/Touchable';
import { withScreenPermission } from '../../auth/PermissionContext';
import { NewRequestCard } from '../../components/student/RequestUI';
import ProgressiveRows from '../../components/common/ProgressiveRows';
import { Text } from '../../components/common/ReferenceDesign';
import Screen from '../../components/common/Screen';
import Button from '../../components/common/Button';
import Dropdown from '../../components/common/Dropdown';
import Input from '../../components/common/Input';
import Card from '../../components/common/Card';
import colors from '../../theme/colors';
import React, { useState, useEffect, useCallback } from 'react';
import { View, ScrollView, ActivityIndicator, Modal, StyleSheet, Image, Platform } from 'react-native';
import { AppAlert, showNotice } from '../../utils/appAlert';
import * as ImagePicker from 'expo-image-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_BASE_URL } from '../../api/api';
import { InlineError, ErrorState } from '../../components/common/States';
import useUnsavedChangesGuard from '../../hooks/useUnsavedChangesGuard';
import { useFocusEffect } from '@react-navigation/native';
import { useStudentVisible } from '../../components/student/StudentPresentation';
import { guestAPI, studentAPI } from '../../api/api';
import { openComplaintPhoto } from '../../utils/complaintPhotos';
import { MessageCircle, Calendar, CheckCircle, AlertTriangle, XCircle, Search, Image as ImageIcon, X } from 'lucide-react-native';
import moment from 'moment';
import Header from '../../components/student/StudentHeader';
import ReferenceHeader from '../../components/common/ReferenceHeader';
import StatusBadge from '../../components/common/StatusBadge';
import { Picker } from '../../components/common/Picker';

const CATEGORIES = [
  { value: 'room', label: 'Room Issues', description: 'Problems related to your room' },
  { value: 'mess', label: 'Mess Issues', description: 'Food quality or mess service problems' },
  { value: 'facility', label: 'Facility Issues', description: 'Problems with hostel facilities' },
  { value: 'maintenance', label: 'Maintenance', description: 'Repair or maintenance requests' },
  { value: 'discipline', label: 'Discipline Issues', description: 'Behavioral or rule-related issues' },
  { value: 'other', label: 'Other', description: 'Any other issues' },
];

const PRIORITIES = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
];

const COMPLAINT_STATUSES = [
  { value: 'submitted', label: 'Submitted' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'closed', label: 'Closed' },
];

const PRIORITY_TONES = {
  urgent: { bg: colors.dangerSoft, border: colors.dangerTint, text: colors.danger },
  high: { bg: colors.warningSoft, border: colors.warningTint, text: colors.warning },
  medium: { bg: colors.primarySoft, border: colors.primaryTint, text: colors.primary },
  low: { bg: colors.successSoft, border: colors.successTint, text: colors.success },
};

const CATEGORY_TONES = {
  room: { bg: colors.surface, border: colors.border, text: colors.mutedText },
  mess: { bg: colors.surface, border: colors.border, text: colors.mutedText },
  facility: { bg: colors.surface, border: colors.border, text: colors.mutedText },
  maintenance: { bg: colors.surface, border: colors.border, text: colors.mutedText },
  discipline: { bg: colors.surface, border: colors.border, text: colors.mutedText },
};

const ComplaintManagementScreen = ({ navigation, view = 'list', guest = false }) => {
  const isVisible = useStudentVisible();
  const complaintsAPI = guest ? guestAPI : studentAPI;
  const [formData, setFormData] = useState({
    subject: '',
    description: '',
    category: '',
    priority: 'medium',
  });

  const MAX_PHOTOS = 5;
  const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
  const [photos, setPhotos] = useState([]);
  const [complaints, setComplaints] = useState([]);
  const [filteredComplaints, setFilteredComplaints] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [showFilterModal, setShowFilterModal] = useState(false);
  const [tempFilters, setTempFilters] = useState({ status: 'all', category: 'all', priority: 'all', searchQuery: '' });
  const [appliedFilters, setAppliedFilters] = useState({ status: 'all', category: 'all', priority: 'all', searchQuery: '' });

  const [failed,setFailed]=useState('');
  const [validate,setValidate]=useState(false);
  const [token,setToken]=useState(null);
  const [created,setCreated]=useState(null);
  useEffect(()=>{AsyncStorage.getItem('token').then(setToken).catch(()=>{});},[]);
  const dirty=view==='form'&&!!(photos.length||formData.subject||formData.description||formData.category||formData.priority!=='medium');
  useUnsavedChangesGuard(dirty,()=>handleResetForm());
  useEffect(()=>{if(created&&!dirty)navigation.replace('ComplaintDetail',{id:created});},[created,dirty,navigation]);
  const fetchComplaints = useCallback(async () => {
    setLoading(true);
    try {
      const response = await complaintsAPI.getMyComplaints();
      setFailed('');setComplaints(response.data.data || []);
    } catch (error) {
      console.error('Error fetching complaints:', error);
      setFailed(error.message || 'Failed to fetch complaints.');
    } finally {
      setLoading(false);
    }
  }, [complaintsAPI]);

  useFocusEffect(useCallback(() => {
    if (isVisible) fetchComplaints();
  }, [fetchComplaints, isVisible]));

  useEffect(() => {
    let result = [...complaints];
    if (appliedFilters.status !== 'all') {
      result = result.filter(c => c.status === appliedFilters.status);
    }
    if (appliedFilters.category !== 'all') {
      result = result.filter(c => c.category === appliedFilters.category);
    }
    if (appliedFilters.priority !== 'all') {
      result = result.filter(c => c.priority === appliedFilters.priority);
    }
    if (appliedFilters.searchQuery) {
      const query = appliedFilters.searchQuery.toLowerCase();
      result = result.filter(c =>
        c.subject?.toLowerCase().includes(query) ||
        c.description?.toLowerCase().includes(query)
      );
    }
    result.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    setFilteredComplaints(result);
  }, [complaints, appliedFilters]);

  const pickPhotos = async camera => {
    try {
      const remaining = MAX_PHOTOS - photos.length;
      if (remaining <= 0) {
        AppAlert.alert('Photo limit reached', `You can attach up to ${MAX_PHOTOS} photos per complaint.`);
        return;
      }
      if(camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
        showNotice('Camera access required','Allow camera access or choose a photo from the gallery.');return;
      }
      const result = camera ? await ImagePicker.launchCameraAsync({mediaTypes:['images'],quality:0.85})
        : await ImagePicker.launchImageLibraryAsync({mediaTypes:['images'],allowsMultipleSelection:true,selectionLimit:remaining});
      if (result.canceled || !result.assets?.length) return;

      const next = [];
      let skippedMessage = '';
      for (const image of result.assets) {
        const asset={...image,name:image.fileName,size:image.fileSize};
        const mime = String(asset.mimeType || '').toLowerCase();
        const name = String(asset.name || '').toLowerCase();
        const isImage = mime ? mime.startsWith('image/') : /\.(png|jpe?g|webp|heic|heif)$/i.test(name);
        if (!isImage) {
          skippedMessage = skippedMessage || `${asset.name || 'Selected file'} is not an image.`;
          continue;
        }
        if (asset.size && asset.size > MAX_PHOTO_BYTES) {
          skippedMessage = skippedMessage || `${asset.name || 'Image'} exceeds the 5 MB limit.`;
          continue;
        }
        const duplicate = photos.some(p => p.uri === asset.uri) || next.some(p => p.uri === asset.uri);
        if (!duplicate) next.push(asset);
      }

      const accepted = next.slice(0, remaining);
      if (next.length > remaining) {
        skippedMessage = skippedMessage || `Up to ${MAX_PHOTOS} photos can be attached.`;
      }
      if (accepted.length > 0) {
        setPhotos(prev => [...prev, ...accepted]);
      }
      if (skippedMessage) {
        AppAlert.alert('Some files skipped', skippedMessage);
      }
    } catch (error) {
      AppAlert.alert('Cannot select photos', error.message || 'Unable to open photo picker.');
    }
  };

  const removePhoto = (uri) => {
    setPhotos(prev => prev.filter(item => item.uri !== uri));
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    try {
      if (!formData.subject.trim() || !formData.description.trim() || !formData.category) {
        setValidate(true);
        setSubmitting(false);
        return;
      }
      let payload = formData;
      if (photos.length > 0) {
        const data = new FormData();
        data.append('subject', formData.subject.trim());
        data.append('description', formData.description.trim());
        data.append('category', formData.category);
        data.append('priority', formData.priority);
        photos.forEach((photo, index) => {
          if (Platform.OS === 'web' && photo.file) {
            data.append('photos', photo.file);
          } else {
            data.append('photos', {
              uri: photo.uri,
              name: photo.name || `photo-${index + 1}.jpg`,
              type: photo.mimeType || 'image/jpeg',
            });
          }
        });
        payload = data;
      }
      const response=await complaintsAPI.createComplaint(payload);
      showNotice('Complaint submitted');
      setFormData({
        subject: '',
        description: '',
        category: '',
        priority: 'medium',
      });
      setPhotos([]);
      if (view === 'form') {
        setCreated(response.data.data.id);
      } else {
        fetchComplaints();
      }
    } catch (error) {
      console.error('Complaint creation error:', error);
      AppAlert.alert('Error', error.message || 'Failed to submit complaint');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetForm = () => {
    setFormData({
      subject: '',
      description: '',
      category: '',
      priority: 'medium',
    });
    setPhotos([]);
  };

  const handleApplyFilters = () => {
    setAppliedFilters(tempFilters);
    setShowFilterModal(false);
  };

  const handleResetFilters = () => {
    const empty = { status: 'all', category: 'all', priority: 'all', searchQuery: '' };
    setTempFilters(empty);
    setAppliedFilters(empty);
    setShowFilterModal(false);
  };

  const hasActiveFilters =
    appliedFilters.status !== 'all' ||
    appliedFilters.category !== 'all' ||
    appliedFilters.priority !== 'all' ||
    Boolean(appliedFilters.searchQuery);

  const stats = [
    { label: 'Total', count: complaints.length },
    { label: 'Submitted', count: complaints.filter(c => c.status === 'submitted').length },
    { label: 'In Progress', count: complaints.filter(c => c.status === 'in_progress').length },
    { label: 'Resolved', count: complaints.filter(c => c.status === 'resolved').length },
  ];

  const selectedCategoryInfo = CATEGORIES.find(cat => cat.value === formData.category);

  if (view === 'form') {
    return (
      <Screen style={styles.screen}>
        {guest ? <ReferenceHeader title="New Complaint" back notifications={false} settings={false} /> : <Header title="New Complaint" back />}
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          {/* Submit New Complaint card */}
          <Text style={styles.helperText}>Describe the problem and where it happened. Use Urgent for safety issues.</Text>
          <View style={styles.formCard}>
            <Text style={styles.label}>Category *</Text>
            <Dropdown
              accessibilityLabel="Complaint category"
              placeholder="Select a category"
              options={CATEGORIES}
              value={formData.category}
              onChange={category => setFormData(prev => ({ ...prev, category }))}
            />
            {selectedCategoryInfo&&<Text>{selectedCategoryInfo.description}</Text>}
            <InlineError message={validate&&!formData.category?'Choose a category.':''}/>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Subject *</Text>
            <InlineError message={validate&&!formData.subject.trim()?"Subject is required.":""}/>
            <Input
              value={formData.subject}
              onChangeText={text => setFormData(prev => ({ ...prev, subject: text }))}
              style={styles.input}
              placeholder="Brief summary of your complaint"
            />
          </View>



          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Priority *</Text>
            <View style={styles.priorityGrid}>
              {PRIORITIES.map(priority => {
                const selected = formData.priority === priority.value;
                return (
                  <TouchableOpacity
                    key={priority.value}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    activeOpacity={0.75}
                    onPress={() => setFormData(prev => ({ ...prev, priority: priority.value }))}
                    style={[styles.priorityCard, selected && styles.priorityCardSelected]}
                  >
                    <View style={styles.priorityHeader}>
                      <View style={[styles.radioCircle, selected && styles.radioCircleSelected]} />
                      <Text style={[styles.priorityLabel, selected && styles.priorityLabelSelected]}>
                        {priority.label}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Description *</Text>
            <InlineError message={validate&&!formData.description.trim()?"Description is required.":""}/>
            <Input
              value={formData.description}
              onChangeText={text => setFormData(prev => ({ ...prev, description: text }))}
              multiline
              numberOfLines={4}
              style={styles.textArea}
              placeholder="Provide detailed information about your complaint..."
              textAlignVertical="top"
            />
            <Text style={styles.helperText}>
              Be specific to help us address your concern effectively.
            </Text>
          </View>

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Photos (optional)</Text>
            <Text style={styles.helperText}>
              Attach one or more photos of the issue.
            </Text>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Add photos"
              disabled={submitting}
              activeOpacity={0.75}
              onPress={()=>AppAlert.alert('Add photos','Choose a source',[
                {text:'Take photo',onPress:()=>pickPhotos(true)},
                {text:'Choose from gallery',onPress:()=>pickPhotos(false)},
                {text:'Cancel',style:'cancel'}
              ])}
              style={[styles.photoUploadBox, submitting && styles.photoUploadDisabled]}
            >
              <Text style={styles.photoUploadText}>Add photos</Text>
            </TouchableOpacity>
            {photos.length > 0 && (
              <View style={styles.photoPreviewGrid}>
                {photos.map((photo, index) => (
                  <View key={`${photo.uri}-${index}`} style={styles.photoPreviewItem}>
                    <Image source={{ uri: photo.uri }} style={styles.photoThumb} resizeMode="cover" />
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={`Remove photo ${index + 1}`}
                      disabled={submitting}
                      onPress={() => removePhoto(photo.uri)}
                      hitSlop={11} style={styles.photoRemoveButton}
                    >
                      <X size={14} color={colors.card} />
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}
          </View>

          <View style={styles.actionRow}>

            <Button
              permissionAction="create"
              onPress={handleSubmit}
              loading={submitting}
              disabled={submitting}
              style={styles.submitButton}
            >
              Submit Complaint
            </Button>
          </View>
        </View>

        </ScrollView>
      </Screen>
    );
  }

  return (
    <Screen style={styles.screen}>
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <NewRequestCard
          icon={MessageCircle}
          title="Complaint request"
          description="Report room, mess, facility, or maintenance issues."
          button="New complaint"
          onPress={() => navigation.navigate('ComplaintRequest')}
        />

        {/* 4-column summary card */}
        <View style={styles.statsCard}>
          {stats.map((item, index) => (
            <TouchableOpacity key={item.label} accessibilityRole="button" accessibilityLabel={item.label+' '+item.count}
              onPress={()=>setAppliedFilters(prev=>({...prev,status:['all','submitted','in_progress','resolved'][index]}))}
              style={[styles.statCell,{minHeight:48},appliedFilters.status===['all','submitted','in_progress','resolved'][index]&&{backgroundColor:colors.primarySoft}, index > 0 && styles.statDivider]}>
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={styles.statLabel}>
                {item.label}
              </Text>
              <Text style={styles.statValue}>{item.count}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Complaint History */}
        <View style={styles.historyCard}>
          <View style={styles.historyHeader}>
            <View style={styles.historyTitleRow}>
              <MessageCircle color={colors.mutedText} size={18} />
              <Text accessibilityRole="header" style={styles.historyTitle}>Complaint History</Text>
            </View>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Filter complaints"
              onPress={() => {
                setTempFilters(appliedFilters);
                setShowFilterModal(true);
              }}
              style={styles.filterButton}
            >
              <Search size={18} color={hasActiveFilters ? colors.primary : colors.mutedText} />
            </TouchableOpacity>
          </View>

          <Input accessibilityLabel="Search complaints" placeholder="Search complaints" value={appliedFilters.searchQuery}
            onChangeText={searchQuery=>setAppliedFilters(prev=>({...prev,searchQuery}))}/>
          {failed?<ErrorState message={failed} onRetry={fetchComplaints}/>:loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="small" color={colors.primary} />
            </View>
          ) : filteredComplaints.length > 0 ? (
            <View>
              <ProgressiveRows
                data={filteredComplaints}
                resetKey={JSON.stringify(appliedFilters)}
                renderItem={(complaint, index) => {
                  const categoryTone = CATEGORY_TONES[complaint.category] || { bg: colors.surface, border: colors.border, text: colors.mutedText };
                  const priorityTone = PRIORITY_TONES[complaint.priority] || { bg: colors.surface, border: colors.border, text: colors.mutedText };
                  return (
                    <View key={complaint.id} style={[styles.historyItem, index > 0 && styles.historyDivider]}>
                      <View style={styles.historyItemTop}>
                        <View style={styles.historyItemMain}>
                          <TouchableOpacity accessibilityRole="button" style={{minHeight:44,justifyContent:'center'}} onPress={()=>navigation.navigate('ComplaintDetail',{id:complaint.id})}>
                            <Text style={styles.historySubject}>{complaint.subject} ›</Text>
                          </TouchableOpacity>
                          <Text>{complaint.category}</Text>
                        </View>
                        <StatusBadge status={complaint.status} type="complaint" />
                      </View>
                      <Text numberOfLines={2} style={styles.historyDescription}>{complaint.description}</Text>
                      {Array.isArray(complaint.photos) && complaint.photos.length > 0 && (
                        <View style={styles.historyPhotosRow}>
                          {complaint.photos.map((photo, photoIndex) => (
                            <TouchableOpacity
                              key={photo.key || photoIndex}
                              accessibilityRole="button"
                              accessibilityLabel={`Open photo ${photoIndex + 1}`}
                              onPress={() => openComplaintPhoto(guest ? 'guest' : 'student', complaint.id, photo)}
                              style={styles.historyPhotoChip}
                            >
                              {token?<Image style={{width:48,height:48,borderRadius:10}} source={{
                                uri:API_BASE_URL+'/'+(guest?'guest':'student')+'/complaints/'+complaint.id+'/photos/'+encodeURIComponent(photo.key),
                                headers:{Authorization:'Bearer '+token}
                              }}/>:<ImageIcon size={20} color={colors.primary}/>}
                            </TouchableOpacity>
                          ))}
                        </View>
                      )}
                      <View style={styles.historyMetaRow}>
                        <View style={styles.metaItem}>
                          <Calendar size={14} color={colors.mutedText} />
                          <Text style={styles.metaText}>
                            Submitted: {moment(complaint.createdAt).format('MMM DD, YYYY')}
                          </Text>
                        </View>
                        {!!complaint.resolved_date && (
                          <View style={styles.metaItem}>
                            <CheckCircle size={14} color={colors.success} />
                            <Text style={styles.metaText}>
                              Resolved: {moment(complaint.resolved_date).format('MMM DD, YYYY')}
                            </Text>
                          </View>
                        )}
                      </View>
                      {!!complaint.resolution && (
                        <View style={styles.resolutionBox}>
                          <Text style={styles.resolutionTitle}>Resolution</Text>
                          <Text style={styles.resolutionText}>{complaint.resolution}</Text>
                        </View>
                      )}
                    </View>
                  );
                }}
              />
            </View>
          ) : (
            <View style={styles.emptyBox}>
              <MessageCircle size={32} color={colors.mutedText} />
              <Text style={styles.emptyTitle}>No complaints found</Text>
              <Text style={styles.emptySubtitle}>
                {hasActiveFilters
                  ? 'Try changing your filters or search criteria.'
                  : 'Your submitted complaints will appear here.'}
              </Text>
              {hasActiveFilters && (
                <Button variant="ghost" onPress={handleResetFilters}>
                  Clear all filters
                </Button>
              )}
            </View>
          )}
        </View>

        {/* Filter Modal */}
        <Modal
          animationType="slide"
          transparent={true}
          visible={showFilterModal}
          onRequestClose={() => setShowFilterModal(false)}
        >
          <View style={styles.modalBackdrop}>
            <Card style={styles.modalCard}>
              <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalContent}>
                <View style={styles.modalHeader}>
                  <Text style={styles.modalTitle}>Filter Complaints</Text>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Close filters"
                    onPress={() => setShowFilterModal(false)}
                    style={styles.modalClose}
                  >
                    <XCircle size={26} color={colors.mutedText} />
                  </TouchableOpacity>
                </View>

                <View style={styles.modalFields}>
                  <View style={styles.fieldGroup}>
                    <Text style={styles.label}>Status</Text>
                    <Picker
                      accessibilityLabel="Filter by status"
                      selectedValue={tempFilters.status}
                      onValueChange={itemValue => setTempFilters(prev => ({ ...prev, status: itemValue }))}
                    >
                      <Picker.Item label="All Statuses" value="all" />
                      {COMPLAINT_STATUSES.map(s => <Picker.Item key={s.value} label={s.label} value={s.value} />)}
                    </Picker>
                  </View>

                  <View style={styles.fieldGroup}>
                    <Text style={styles.label}>Category</Text>
                    <Picker
                      accessibilityLabel="Filter by category"
                      selectedValue={tempFilters.category}
                      onValueChange={itemValue => setTempFilters(prev => ({ ...prev, category: itemValue }))}
                    >
                      <Picker.Item label="All Categories" value="all" />
                      {CATEGORIES.map(c => <Picker.Item key={c.value} label={c.label} value={c.value} />)}
                    </Picker>
                  </View>

                  <View style={styles.fieldGroup}>
                    <Text style={styles.label}>Priority</Text>
                    <Picker
                      accessibilityLabel="Filter by priority"
                      selectedValue={tempFilters.priority}
                      onValueChange={itemValue => setTempFilters(prev => ({ ...prev, priority: itemValue }))}
                    >
                      <Picker.Item label="All Priorities" value="all" />
                      {PRIORITIES.map(p => <Picker.Item key={p.value} label={p.label} value={p.value} />)}
                    </Picker>
                  </View>

                  <View style={styles.fieldGroup}>
                    <Text style={styles.label}>Search</Text>
                    <Input
                      value={tempFilters.searchQuery}
                      onChangeText={text => setTempFilters(prev => ({ ...prev, searchQuery: text }))}
                      style={styles.input}
                      placeholder="Search in subject or description..."
                    />
                  </View>
                </View>

                <View style={styles.modalActions}>
                  <Button variant="secondary" onPress={handleResetFilters} style={styles.resetButton}>
                    <Text style={styles.resetButtonText}>Reset</Text>
                  </Button>
                  <Button onPress={handleApplyFilters} style={styles.submitButton}>
                    Apply Filters
                  </Button>
                </View>
              </ScrollView>
            </Card>
          </View>
        </Modal>
      </ScrollView>
    </Screen>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  content: { padding: 16, paddingBottom: 32, gap: 16 },
  statsCard: {
    flexDirection: 'row',
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  statCell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    paddingHorizontal: 6,
    gap: 4,
  },
  statDivider: { borderLeftWidth: 1, borderLeftColor: colors.border },
  statLabel: { fontSize: 12, lineHeight: 16, fontWeight: '500', color: colors.mutedText, textAlign: 'center' },
  statValue: { fontSize: 22, lineHeight: 28, fontWeight: '700', color: colors.text, textAlign: 'center' },
  formCard: {
    backgroundColor: colors.card,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 18,
    gap: 16,
  },
  formTitle: { fontSize: 18, lineHeight: 24, fontWeight: '700', color: colors.text },
  fieldGroup: { gap: 6 },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.text },
  input: {
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 12,
    paddingHorizontal: 14,
    backgroundColor: colors.card,
    color: colors.text,
  },
  pickerWrap: {
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 12,
    backgroundColor: colors.card,
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 4,
    overflow: 'hidden',
  },
  picker: { width: '100%', color: colors.text },
  helperText: { fontSize: 12, lineHeight: 17, color: colors.mutedText },
  priorityGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  priorityCard: {
    flexBasis: '48%',
    flexGrow: 1,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 12,
    gap: 6,
  },
  priorityCardSelected: {
    backgroundColor: colors.primarySoft,
    borderColor: colors.primary,
  },
  priorityHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  radioCircle: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: colors.card,
  },
  radioCircleSelected: {
    borderColor: colors.primary,
    backgroundColor: colors.primary,
  },
  priorityLabel: { fontSize: 14, lineHeight: 19, fontWeight: '600', color: colors.text },
  priorityLabelSelected: { color: colors.primary },
  textArea: {
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 108,
    backgroundColor: colors.card,
    color: colors.text,
  },
  photoUploadBox: {
    marginTop: 4,
    minHeight: 54,
    borderRadius: 12,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.withOpacity(colors.primary, 0.55),
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  photoUploadDisabled: { opacity: 0.6 },
  photoUploadText: { fontSize: 14, fontWeight: '700', color: colors.primary },
  photoPreviewGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 6 },
  photoPreviewItem: {
    width: 72,
    height: 72,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    backgroundColor: colors.surface,
  },
  photoThumb: { width: '100%', height: '100%' },
  photoRemoveButton: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.withOpacity(colors.text, 0.72),
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyPhotosRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  historyPhotoChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryTint,
  },
  historyPhotoChipText: { fontSize: 12, fontWeight: '600', color: colors.primary },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 2 },
  resetButton: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 20,
    minWidth: 88,
  },
  resetButtonText: { fontSize: 14, fontWeight: '600', color: colors.text },
  submitButton: { flex: 1 },
  guidelinesCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 14,
    backgroundColor: colors.warningSoft,
    borderWidth: 1,
    borderColor: colors.warningTint,
    borderRadius: 14,
  },
  guidelinesIcon: { marginTop: 2 },
  guidelinesBody: { flex: 1, gap: 4 },
  guidelinesTitle: { fontSize: 13, fontWeight: '700', color: colors.warning },
  guidelinesText: { fontSize: 12, lineHeight: 18, color: colors.warning },
  historyCard: {
    backgroundColor: colors.card,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  historyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  historyTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  historyTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  filterButton: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerBox: { paddingVertical: 48, alignItems: 'center', justifyContent: 'center' },
  historyItem: { padding: 16, gap: 10 },
  historyDivider: { borderTopWidth: 1, borderTopColor: colors.border },
  historyItemTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  historyItemMain: { flex: 1, minWidth: 0, gap: 6 },
  historySubject: { fontSize: 15, lineHeight: 21, fontWeight: '700', color: colors.text },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1 },
  pillText: { fontSize: 11, fontWeight: '600' },
  historyDescription: { fontSize: 14, lineHeight: 20, color: colors.mutedText },
  historyMetaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 2 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  metaText: { fontSize: 12, color: colors.mutedText },
  resolutionBox: {
    marginTop: 4,
    padding: 12,
    backgroundColor: colors.successSoft,
    borderWidth: 1,
    borderColor: colors.successTint,
    borderRadius: 12,
    gap: 4,
  },
  resolutionTitle: { fontSize: 12, fontWeight: '700', color: colors.success },
  resolutionText: { fontSize: 13, lineHeight: 19, color: colors.success },
  emptyBox: { alignItems: 'center', justifyContent: 'center', paddingVertical: 36, paddingHorizontal: 24, gap: 8 },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: colors.text, textAlign: 'center' },
  emptySubtitle: { fontSize: 13, lineHeight: 19, color: colors.mutedText, textAlign: 'center' },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.withOpacity(colors.text, 0.45) },
  modalCard: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0, maxHeight: '85%', padding: 0 },
  modalContent: { padding: 18, paddingBottom: 32, gap: 16 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  modalTitle: { flex: 1, fontSize: 20, fontWeight: '700', color: colors.text },
  modalClose: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  modalFields: { gap: 12 },
  modalActions: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border },
});

export default withScreenPermission(ComplaintManagementScreen, 'my-complaints');
export const GuestComplaints = withScreenPermission(ComplaintManagementScreen, 'guest-complaints');
