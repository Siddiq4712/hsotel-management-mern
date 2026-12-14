import { cornerRadius } from '../../theme/cornerRadius';
import React, { useState, useEffect, useCallback } from 'react';
import { 
  Avatar, Card, Typography, Row, Col, Button, Space, Divider, Modal, Badge,
  Input, Form, Skeleton, ConfigProvider
} from 'antd';
import Alert from '../common/WorkspaceAlert';
import { message } from '../common/workspaceFeedback';
import { 
  User, Lock, Key, Users, Home, ShieldCheck, CheckCircle2, Bed
} from 'lucide-react';
import moment from 'moment';
import { studentAPI, authAPI } from '../../services/api';
import { imsProfileSections } from '../../../../shared/imsProfile.js';

const { Title, Text } = Typography;
const feeFormat = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const hasValue = value => value != null && String(value).trim() !== '';
const profileDate = value => value && moment(value).isValid() ? moment(value).format('DD MMM YYYY') : null;
const profileImage = person => person?.profileImage || (
  person?.profile_picture !== '/uploads/default.jpg' ? person?.profile_picture : undefined
) || person?.ims?.photo;

function ProfileFields({ entries }) {
  const available = entries.filter(([, value]) => hasValue(value));
  if (!available.length) return <Text type="secondary">No details are recorded.</Text>;
  return (
    <dl className="student-profile-fields">
      {available.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}

// --- 1. High-Fidelity Skeleton for Profile ---
const ProfileSkeleton = () => (
  <div className="module-page p-8 space-y-6 bg-slate-50 min-h-screen">
    <div className="flex gap-6 items-center">
      <Skeleton.Avatar active size={100} shape="circle" />
      <div className="flex-1">
        <Skeleton active title={{ width: 200 }} paragraph={{ rows: 2 }} />
      </div>
    </div>
    <Row gutter={24}>
      <Col span={12}><Skeleton.Button active block style={{ height: 200, borderRadius: cornerRadius.surface }} /></Col>
      <Col span={12}><Skeleton.Button active block style={{ height: 200, borderRadius: cornerRadius.surface }} /></Col>
    </Row>
  </div>
);

const StudentProfile = () => {
  const [profile, setProfile] = useState(null);
  const [roomMates, setRoomMates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [profileError, setProfileError] = useState('');
  const [roommatesError, setRoommatesError] = useState(false);
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [passwordForm] = Form.useForm();
  const [submittingPassword, setSubmittingPassword] = useState(false);

  const fetchProfileData = useCallback(async () => {
    setLoading(true);
    setProfileError('');
    setRoommatesError(false);
    setRoomMates([]);
    try {
      const response = await studentAPI.getProfile({ include: 'ims' });
      const profileData = response.data.data;
      setProfile(profileData);
      if (!profileData) {
        setProfileError('Your profile could not be found.');
        return;
      }

      if (profileData.tbl_RoomAllotments?.some(allotment => allotment.HostelRoom)) {
        try {
          const mateRes = await studentAPI.getRoommates();
          setRoomMates((mateRes.data.data || []).filter(mate =>
            mate && (profileData.userId == null || String(mate.userId ?? mate.id) !== String(profileData.userId))));
        } catch {
          setRoommatesError(true);
        }
      }
    } catch (error) {
      setProfileError(error.message || 'Could not load your profile.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchProfileData(); }, [fetchProfileData]);

  const onPasswordFinish = async (values) => {
    setSubmittingPassword(true);
    try {
      await authAPI.changePassword({
        oldPassword: values.currentPassword,
        newPassword: values.newPassword,
        confirmPassword: values.confirmNewPassword
      });
      message.success('Security credentials updated successfully');
      setIsChangingPassword(false);
      passwordForm.resetFields();
    } catch (error) {
      message.error(error.response?.data?.message || error.message || 'Password update failed');
    } finally {
      setSubmittingPassword(false);
    }
  };

  if (loading) return <ProfileSkeleton />;
  if (profileError) return <Alert type="error" showIcon title="Could not load your profile" description={profileError}
    action={<Button onClick={fetchProfileData}>Retry</Button>} />;

  const allotment = profile?.tbl_RoomAllotments?.find(row => row.HostelRoom);
  const roomInfo = allotment?.HostelRoom;
  const roomType = roomInfo?.RoomType || roomInfo?.tbl_RoomType;
  const hostel = profile?.Hostel;
  const name = profile?.userName || profile?.username;
  const active = profile?.status ?? profile?.is_active;
  const reminder = hostel?.show_fee_reminder;
  const annualFee = hostel?.annual_fee_amount;
  const residentType = { staff: 'Staff resident', student: 'Student resident' }[profile?.resident_type];
  const accountFields = [
    ['Email', profile?.userMail || profile?.email],
    ['Roll number', profile?.roll_number],
    ['Resident type', residentType],
    ['Gender', profile?.gender],
    ['Account created', profileDate(profile?.createdAt)],
    ['Account status', [true, 1, '1'].includes(active) ? 'Active' : [false, 0, '0'].includes(active) ? 'Inactive' : null],
  ];
  const hostelFields = [
    ['Hostel', hostel?.name],
    ['Address', hostel?.address],
    ['Contact number', hostel?.contact_number],
    ['Hostel annual fee', hasValue(annualFee) && Number.isFinite(Number(annualFee)) ? feeFormat.format(Number(annualFee)) : null],
    ['Annual fee reminder', [true, 1, '1'].includes(reminder) ? 'Enabled' : [false, 0, '0'].includes(reminder) ? 'Disabled' : null],
  ];
  const roomFields = [
    ['Room number', roomInfo?.room_number],
    ['Room type', roomType?.name],
    ['Floor', roomInfo?.floor],
    ['Allotted on', profileDate(allotment?.allotment_date)],
    ['Bed capacity', roomType?.capacity],
    ['Current occupants', roomInfo?.occupancy_count],
    ['Room type description', roomType?.description],
  ];

  return (
    <ConfigProvider>
      <div className="module-page p-8 bg-slate-50 min-h-screen space-y-6">
        
        <header className="module-page-header">
          <div className="flex min-w-0 items-center gap-4">
            <Avatar size={64} src={profileImage(profile)} icon={<User size={25} />} />
            <div className="min-w-0">
              <Title level={2}>{name || 'My Profile'}</Title>
              {name && <Text type="secondary">My Profile</Text>}
            </div>
          </div>
          <Button icon={<Key size={16} />} onClick={() => setIsChangingPassword(true)}>Password Settings</Button>
        </header>

        <Row gutter={[18, 18]}>
          <Col xs={24} md={12} xl={8}>
            <Card className="h-full" title={<span className="inline-flex items-center gap-2"><User size={17} aria-hidden="true" /> Account information</span>}>
              <ProfileFields entries={accountFields} />
            </Card>
          </Col>
          {hostel && (
            <Col xs={24} md={12} xl={8}>
              <Card className="h-full" title={<span className="inline-flex items-center gap-2"><Home size={17} aria-hidden="true" /> Hostel information</span>}>
                <ProfileFields entries={hostelFields} />
              </Card>
            </Col>
          )}
          <Col xs={24} md={12} xl={8}>
            <Card className="h-full" title={<span className="inline-flex items-center gap-2"><Bed size={17} aria-hidden="true" /> Room allocation</span>}>
              {roomInfo ? <ProfileFields entries={roomFields} /> : <Text type="secondary">No room currently allotted.</Text>}
            </Card>
          </Col>
        </Row>

        {profile?.ims && <Row gutter={[18, 18]}>
          {imsProfileSections(profile.ims, profileDate).map(([title, entries]) => (
            <Col key={title} xs={24} md={12} xl={8}>
              <Card className="h-full" title={title}><ProfileFields entries={entries} /></Card>
            </Col>
          ))}
          {Boolean(profile.ims.relatives?.length) && <Col xs={24} md={12} xl={8}>
            <Card className="h-full" title="Family contacts">
              <ul className="space-y-3">
                {profile.ims.relatives.map(relative => <li key={relative.id}>
                  <Text strong>{[relative.name, relative.relationship].filter(Boolean).join(' · ')}</Text>
                  <ProfileFields entries={[
                    ['Phone', relative.phone], ['Email', relative.email],
                    ['Verification', relative.approved ? 'Approved by tutor' : 'Unverified']
                  ]} />
                </li>)}
              </ul>
            </Card>
          </Col>}
        </Row>}

        {/* Roommates Grid */}
        {roomInfo && (
          <Card className="border-none shadow-sm rounded-surface overflow-hidden" bodyStyle={{ padding: '24px' }} title={
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2"><Users size={18} className="text-emerald-600" /><Text strong>Shared Occupants</Text></div>
              {!roommatesError && <Badge count={roomMates.length} color="#10b981" />}
            </div>
          }>
            <Row gutter={[20, 20]}>
              {roommatesError ? <Col span={24}><Text type="secondary">Could not load roommates.</Text></Col> : roomMates.length > 0 ? roomMates.map((mate) => (
                <Col lg={8} md={12} xs={24} key={mate.userId ?? mate.id}>
                  <div className="p-5 rounded-surface bg-white border border-slate-100 shadow-sm hover:border-blue-200 transition-all group flex items-center gap-4">
                    <Avatar size={44} src={profileImage(mate)} icon={<User size={18} />} />
                    <div className="flex-1 min-w-0">
                      <Text strong className="block truncate text-slate-700">{mate.userName}</Text>
                      {mate.roll_number && <Text type="secondary">{mate.roll_number}</Text>}
                    </div>
                  </div>
                </Col>
              )) : (
                <Col span={24} className="text-center py-10">
                   <Text className="text-slate-400 italic">You are currently the sole occupant of this room</Text>
                </Col>
              )}
            </Row>
          </Card>
        )}

        {/* Change Password Modal */}
        <Modal
          title={<div className="flex items-center gap-2 text-blue-600"><ShieldCheck size={20}/> Account Security</div>}
          open={isChangingPassword}
          onCancel={() => { setIsChangingPassword(false); passwordForm.resetFields(); }}
          footer={null}
          width={480}
          className="rounded-surface"
        >
          <Form form={passwordForm} layout="vertical" onFinish={onPasswordFinish} className="mt-6">
            <Form.Item name="currentPassword" label="Existing Password" rules={[{ required: true }]}>
              <Input.Password prefix={<Lock size={14} className="mr-2 text-slate-300"/>} placeholder="••••••••" className="h-12 rounded-control" />
            </Form.Item>
            
            <Divider className="my-6 border-slate-100" />
            
            <Form.Item name="newPassword" label="New Secure Password" rules={[{ required: true, min: 8 }]}>
              <Input.Password prefix={<ShieldCheck size={14} className="mr-2 text-slate-300"/>} placeholder="Min. 8 characters" className="h-12 rounded-control" />
            </Form.Item>

            <Form.Item name="confirmNewPassword" label="Confirm Password" dependencies={['newPassword']} rules={[{ required: true }, ({ getFieldValue }) => ({
              validator(_, value) {
                if (!value || getFieldValue('newPassword') === value) return Promise.resolve();
                return Promise.reject(new Error('Passwords do not match!'));
              },
            })]}>
              <Input.Password prefix={<CheckCircle2 size={14} className="mr-2 text-slate-300"/>} placeholder="Repeat new password" className="h-12 rounded-control" />
            </Form.Item>

            <Button type="primary" htmlType="submit" block size="large" loading={submittingPassword} className="h-14 rounded-control shadow-lg shadow-blue-100 font-bold mt-4">
              Update Security Credentials
            </Button>
          </Form>
        </Modal>
      </div>
    </ConfigProvider>
  );
};

export default StudentProfile;
