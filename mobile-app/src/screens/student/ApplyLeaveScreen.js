import { withScreenPermission } from '../../auth/PermissionContext';
import React, { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { AppAlert } from '../../utils/appAlert';
import moment from 'moment';
import { FileText } from 'lucide-react-native';
import { studentAPI, workflowAPI } from '../../api/api';
import { isDocumentRequiredForLeave } from '../../../../shared/workflowSettings.js';
import { Text } from '../../components/common/ReferenceDesign';
import Input from '../../components/common/Input';
import Button from '../../components/common/Button';
import DateRangeField from '../../components/common/DateRangeField';
import { RequestPage, RequestField, RequestNote, RequestSelect, requestStyles } from '../../components/student/RequestUI';

const types = [['casual', 'Casual leave'], ['sick', 'Sick leave'], ['emergency', 'Emergency leave'], ['vacation', 'Vacation leave'], ['other', 'Other']];
function ApplyLeaveScreen({ navigation }) {
  const [formData, setFormData] = useState({ leave_type: '', from_date: '', to_date: '', reason: '' });
  const [loading, setLoading] = useState(false);
  const [leavePolicy, setLeavePolicy] = useState(null);
  const [policyUnavailable, setPolicyUnavailable] = useState(false);
  const [document, setDocument] = useState(null);
  const busy = useRef(false);
  useEffect(() => {
    let active = true;
    workflowAPI.getMyHostelSettings()
      .then(({ data }) => {
        if (!active) return;
        const policy = data?.data?.configuration?.leave;
        setLeavePolicy(policy || null);
        setPolicyUnavailable(!policy);
      })
      .catch(() => { if (active) setPolicyUnavailable(true); });
    return () => { active = false; };
  }, []);

  const days = formData.from_date && formData.to_date
    ? moment(formData.to_date).diff(moment(formData.from_date), 'days') + 1 : 0;
  const documentRequired = Boolean(leavePolicy && isDocumentRequiredForLeave(leavePolicy, formData.leave_type, days));
  const chooseDocument = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'image/png', 'image/jpeg'], copyToCacheDirectory: true, multiple: false,
      });
      if (result.canceled) return;
      const [file] = result.assets;
      if (file.size > 5 * 1024 * 1024) return AppAlert.alert('Document too large', 'Choose a file up to 5 MB.');
      setDocument(file);
    } catch (error) {
      AppAlert.alert('Cannot select document', error.message);
    }
  };
  const handleSubmit = async () => {
    if (busy.current) return;
    if (!formData.leave_type || !formData.from_date || !formData.to_date || !formData.reason.trim()) return AppAlert.alert('Check the request', 'All fields are required.');
    if (moment(formData.from_date).isAfter(moment(formData.to_date))) return AppAlert.alert('Check the dates', 'From date cannot be after to date.');
    if (documentRequired && !document) return AppAlert.alert('Document required', 'Attach your supporting document to submit this request.');
    busy.current = true; setLoading(true);
    try {
      const fields = { ...formData, reason: formData.reason.trim() };
      let payload = fields;
      if (document) {
        payload = new FormData();
        for (const [key, value] of Object.entries(fields)) payload.append(key, value);
        payload.append('document', Platform.OS === 'web' ? document.file : {
          uri: document.uri, name: document.name, type: document.mimeType || 'application/octet-stream',
        });
      }
      await studentAPI.applyLeave(payload);
      AppAlert.alert('Submitted', 'Leave application submitted successfully.');
      navigation.goBack();
    } catch (error) { AppAlert.alert('Unable to submit', error.message || 'Failed to submit leave application.'); }
    finally { busy.current = false; setLoading(false); }
  };
  return <RequestPage title="Leave request" description="Submit dates and a reason for warden review" navigation={navigation} busy={loading}>
    <RequestNote icon={FileText}>Your application will be sent to the warden for review.</RequestNote>
    <RequestField label="Leave type" required>
      <RequestSelect label="Leave type" placeholder="Select leave type" value={formData.leave_type} options={types} disabled={loading}
        onChange={leave_type => setFormData(v => ({ ...v, leave_type }))} />
    </RequestField>
    <DateRangeField compact label="Leave dates *" from={formData.from_date} to={formData.to_date} minimumDate={new Date()} disabled={loading}
      onChange={(from_date, to_date) => setFormData(v => ({ ...v, from_date, to_date }))} />
    <RequestField label="Reason" required>
      <Input accessibilityLabel="Reason for leave" value={formData.reason} editable={!loading} multiline placeholder="Explain why you need leave"
        onChangeText={reason => setFormData(v => ({ ...v, reason }))} style={[requestStyles.input, { minHeight: 120 }]} />
    </RequestField>
    <RequestField label="Supporting document" required={documentRequired}>
      <Text>{document?.name || 'PDF, PNG, or JPEG up to 5 MB.'}</Text>
      {policyUnavailable && <Text>The hostel’s document rule is currently unavailable.</Text>}
      <Button variant="secondary" disabled={loading} onPress={chooseDocument}>{document ? 'Replace document' : 'Choose document'}</Button>
      {document && <Button variant="ghost" disabled={loading} onPress={() => setDocument(null)}>Remove document</Button>}
    </RequestField>
    <View style={{ gap: 10 }}>
      <Button permissionAction="create" onPress={handleSubmit} loading={loading}>Submit leave request</Button>
      <Button variant="secondary" disabled={loading} onPress={() => navigation.goBack()} style={requestStyles.outline}>Cancel</Button>
    </View>
  </RequestPage>;
}

export default withScreenPermission(ApplyLeaveScreen, 'my-leaves');
