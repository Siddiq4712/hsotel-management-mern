import WorkspaceToolbar from '../common/WorkspaceToolbar';
import WorkspaceContextHeader from '../common/WorkspaceContextHeader';
import StudentProfileContent from './StudentProfileContent';
import { useWardenHostelName, wardenListPagination } from './WardenWorkspace';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { 
  Table, Input, Button, Tag, Space, Typography,
  Modal, Empty, ConfigProvider, Checkbox, Descriptions, Select, Tabs
} from 'antd';
import { message } from '../common/workspaceFeedback';
import Alert from '../common/WorkspaceAlert';
import { 
  Search, RefreshCw, UserCircle, ArrowRightLeft, Download, Database
} from 'lucide-react';
import { wardenAPI } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import {
  DEPARTMENT_RULE_OPTIONS,
  STUDENT_ORDER_OPTIONS,
  DEPARTMENT_ORDER_OPTIONS,
  FILL_STRATEGY_OPTIONS,
  RULE_ENFORCEMENT_OPTIONS,
  residentKind,
} from '../../../../shared/roomAllocationRules';
import moment from 'moment';

const { Text } = Typography;
const hasImsUpdate = student => Boolean(student.existing && student.changes?.length);
const waitingForTutor = student => student.blocked === 'Waiting for tutor approval';

function ImsStudentDetails({ student, overrideIds, canSelectOverride, onSelectOverride }) {
  const profile = [
    ['Course', student.course],
    ['Department', student.department],
    ['Gender', student.gender],
    ['Email', student.email],
    ...(student.changes?.includes('Name') ? [['Saved name', student.oldName]] : []),
  ].filter(([, value]) => value);

  return (
    <div className="warden-ims-details">
      {profile.length > 0 && <dl className="warden-ims-profile">
        {profile.map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>}
      <div className="warden-ims-family">
        <h3>Family contacts</h3>
        {student.relatives?.length ? (
          <ul className="warden-ims-contacts">
            {student.relatives.map(relative => (
              <li key={relative.id}>
                <div>
                  <Text strong>{relative.name}</Text>
                  {relative.relationship && <span className="warden-record-meta">{relative.relationship}</span>}
                </div>
                {(relative.phone || relative.email) && <div className="warden-ims-contact-methods">
                  {relative.phone && <span>{relative.phone}</span>}
                  {relative.email && <span>{relative.email}</span>}
                </div>}
                <div>
                  <Tag color={relative.approved || relative.loginOverride ? 'green' : 'gold'}>
                    {relative.approved ? 'Approved by tutor' : relative.loginOverride ? 'Parent sign-in override active' : 'Waiting for tutor approval'}
                  </Tag>
                  {relative.canOverrideLogin && !relative.loginOverride && !relative.approved && <Checkbox
                    aria-label={`Override for parent sign-in for ${relative.name || relative.relationship}`}
                    disabled={!canSelectOverride}
                    checked={overrideIds.includes(String(relative.id))}
                    onChange={event => onSelectOverride(student, relative.id, event.target.checked)}
                  >Override for parent sign-in</Checkbox>}
                </div>
              </li>
            ))}
          </ul>
        ) : <Text type="secondary">No family contacts in IMS.</Text>}
      </div>
    </div>
  );
}

const ManageStudents = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const hostelName = useWardenHostelName();
  const [students, setStudents] = useState([]);
  const [residentType, setResidentType] = useState('student');
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [viewModalVisible, setViewModalVisible] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  
  const [academicsModalVisible, setAcademicsModalVisible] = useState(false);
  const [academicsStudents, setAcademicsStudents] = useState([]);
  const [academicsLoading, setAcademicsLoading] = useState(false);
  const [academicsError, setAcademicsError] = useState('');
  const [academicsFetchedAt, setAcademicsFetchedAt] = useState(null);
  const [academicsSelected, setAcademicsSelected] = useState([]);
  const [guardianOverrides, setGuardianOverrides] = useState({});
  const [academicsImporting, setAcademicsImporting] = useState(false);
  const [academicsImportResult, setAcademicsImportResult] = useState(null);
  const [academicsSearch, setAcademicsSearch] = useState('');
  const [academicsStatus, setAcademicsStatus] = useState('all');
  const [academicsPage, setAcademicsPage] = useState(1);
  const [academicsPageSize, setAcademicsPageSize] = useState(5);
  const [academicsRequiresBed, setAcademicsRequiresBed] = useState(false);
  const [academicsAutoAllocate, setAcademicsAutoAllocate] = useState(false);
  const [academicsStudentOrder, setAcademicsStudentOrder] = useState('default');
  const [academicsDepartmentOrder, setAcademicsDepartmentOrder] = useState('none');
  const [academicsDepartmentRule, setAcademicsDepartmentRule] = useState('any');
  const [academicsFillStrategy, setAcademicsFillStrategy] = useState('fill_first');
  const [academicsRuleEnforcement, setAcademicsRuleEnforcement] = useState('prefer');
  const [overrideTutorApproval, setOverrideTutorApproval] = useState(false);

  // Student Transfer Modal state
  const [transferStudent, setTransferStudent] = useState(null);
  const [transferTab, setTransferTab] = useState('room');
  const [transferRooms, setTransferRooms] = useState([]);
  const [transferHostels, setTransferHostels] = useState([]);
  const [transferRoomMode, setTransferRoomMode] = useState('auto');
  const [transferTargetRoomId, setTransferTargetRoomId] = useState(null);
  const [transferTargetHostelId, setTransferTargetHostelId] = useState(null);
  const [transferAutoAllocateHostel, setTransferAutoAllocateHostel] = useState(true);
  const [transferDepartmentRule, setTransferDepartmentRule] = useState('any');
  const [transferFillStrategy, setTransferFillStrategy] = useState('fill_first');
  const [transferRuleEnforcement, setTransferRuleEnforcement] = useState('prefer');
  const [transferSubmitting, setTransferSubmitting] = useState(false);
  const [transferRoomsLoading, setTransferRoomsLoading] = useState(false);
  const [transferRoomsError, setTransferRoomsError] = useState('');
  const transferLookup = useRef(0);
  const staffMode = residentType === 'staff';
  const viewingStaff = residentKind(selectedStudent) === 'staff';
  const transferringStaff = residentKind(transferStudent) === 'staff';
  const residentLabel = staffMode ? 'staff' : 'students';

  const fetchStudents = useCallback(async ({ background = false } = {}) => {
    if (!background) setLoading(true);
    try {
      // Staff residents have no enrollment; include them so they can be transferred too.
      const response = await wardenAPI.getStudents({ include: 'staff' });
      const roster = response.data.data || [];
      setStudents(roster);
      return roster;
    } catch (error) {
      console.error('Directory Sync Error:', error);
    } finally {
      if (!background) setTimeout(() => setLoading(false), 800);
    }
  }, []);

  useEffect(() => { fetchStudents(); }, [fetchStudents]);

  const fetchAcademicsStudents = async () => {
    setAcademicsLoading(true);
    setAcademicsError('');
    setAcademicsStudents([]);
    setAcademicsSelected([]);
    setGuardianOverrides({});
    setAcademicsFetchedAt(null);
    setAcademicsImportResult(null);
    setAcademicsPage(1);
    setAcademicsSearch('');
    setAcademicsStatus('all');
    try {
      const { data } = await wardenAPI.getStudents({ source: 'ims' });
      if (!Array.isArray(data?.data)) throw new Error('IMS did not return a student list.');
      setAcademicsStudents(data.data.map(student => ({ ...student, importKey: student.id ?? student.roll_number })));
      setAcademicsFetchedAt(new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Calcutta' }));
    } catch (error) {
      setAcademicsError(error.code === 'ECONNABORTED' ? 'The IMS request timed out. Try again.' : error.response?.data?.message || error.message || 'Failed to fetch students.');
    } finally {
      setAcademicsLoading(false);
    }
  };

  const isStudentEligible = useCallback((student) => {
    if (student.existing && guardianOverrides[student.importKey]?.length && (!student.blocked || waitingForTutor(student))) return true;
    if (student.existing && !hasImsUpdate(student)) return false;
    if (!student.blocked) return true;
    return isAdmin && overrideTutorApproval && waitingForTutor(student);
  }, [guardianOverrides, isAdmin, overrideTutorApproval]);
  const getImsStatus = student => {
    if (isStudentEligible(student)) return student.existing ? 'update' : 'ready';
    if (student.existing && !hasImsUpdate(student) && (!student.blocked || waitingForTutor(student))) return 'existing';
    return 'review';
  };
  const canSelectGuardianOverride = student => !academicsImporting &&
    (!student.blocked || (waitingForTutor(student) && (student.existing || (isAdmin && overrideTutorApproval))));
  const isGuardianOnlyUpdate = student => Boolean(guardianOverrides[student.importKey]?.length && student.existing &&
    (!hasImsUpdate(student) || (waitingForTutor(student) && !(isAdmin && overrideTutorApproval))));
  const selectGuardianOverride = (student, relativeId, checked) => {
    const { importKey } = student;
    const id = String(relativeId);
    setGuardianOverrides(current => {
      const ids = current[importKey] ?? [];
      return { ...current, [importKey]: checked ? [...ids, id] : ids.filter(value => value !== id) };
    });
    if (checked) setAcademicsSelected(current => current.includes(importKey) ? current : [...current, importKey]);
  };
  const newCount = academicsStudents.filter(student => getImsStatus(student) === 'ready').length;
  const updateCount = academicsStudents.filter(student => getImsStatus(student) === 'update').length;
  const existingCount = academicsStudents.filter(student => getImsStatus(student) === 'existing').length;
  const readyCount = newCount + updateCount;
  const reviewCount = academicsStudents.length - existingCount - readyCount;
  const allUnchanged = existingCount > 0 && existingCount === academicsStudents.length;
  const canOverride = isAdmin && academicsStudents.some(student => (!student.existing || hasImsUpdate(student)) && student.blocked === 'Waiting for tutor approval');
  const hasGuardianOptions = academicsStudents.some(student => student.relatives?.some(relative =>
    relative.canOverrideLogin && !relative.loginOverride && !relative.approved));
  const filteredAcademics = academicsStudents.filter(student => {
    const status = getImsStatus(student);
    return (academicsStatus === 'all' || academicsStatus === status)
      && [student.username, student.registerNumber, student.batch, student.erp_batch_year]
        .filter(Boolean).join(' ').toLowerCase().includes(academicsSearch.trim().toLowerCase());
  });
  const academicsEligibleKeys = filteredAcademics.filter(isStudentEligible).map(student => student.importKey);
  const selectedAcademicsStudents = academicsStudents.filter(student => academicsSelected.includes(student.importKey) && isStudentEligible(student));
  const onlyUpdatesSelected = selectedAcademicsStudents.length
    ? selectedAcademicsStudents.every(student => student.existing) : !newCount;
  const importAcademicsStudents = async () => {
    if (!selectedAcademicsStudents.length || academicsImporting) return;
    setAcademicsImporting(true); setAcademicsError(''); setAcademicsImportResult(null);
    const submissions = selectedAcademicsStudents.map(student => {
      const selectedIds = guardianOverrides[student.importKey] ?? [];
      const overrides = student.relatives?.filter(relative => selectedIds.includes(String(relative.id))) ?? [];
      return { student, guardianOnly: isGuardianOnlyUpdate(student), overrides };
    });
    try {
      const response = await wardenAPI.bulkEnrollStudents({
        import_source: 'ims',
        override_tutor_approval: isAdmin && overrideTutorApproval,
        ...(academicsAutoAllocate ? {
          auto_allocate_room: true,
          ...(academicsStudentOrder !== 'default' ? { student_order: academicsStudentOrder } : {}),
          ...(academicsDepartmentOrder !== 'none' ? { department_order: academicsDepartmentOrder } : {}),
          department_rule: academicsDepartmentRule,
          fill_strategy: academicsFillStrategy,
          rule_enforcement: academicsRuleEnforcement,
        } : {}),
        students: submissions.map(({ student, guardianOnly, overrides }) => ({
          roll_number: student.roll_number,
          session_id: student.session_id,
          hostel_id: student.hostel_id,
          requires_bed: academicsRequiresBed || academicsAutoAllocate,
          ...(overrides.length > 0 && {
            guardian_login_overrides: overrides.map(relative => ({ relation_id: String(relative.id), phone: relative.phone })),
            ...(guardianOnly && { guardian_overrides_only: true }),
          }),
        }))
      });
      if (response.data?.success === false) throw new Error(response.data.message || 'Import failed.');
      const result = response.data.data || { successful: 0, skipped: 0, errors: [] };
      setAcademicsImportResult(result);
      setAcademicsSelected([]);
      const failedRolls = new Set(result.errors?.map(failure => failure.name));
      const saved = submissions.filter(({ student }) => !failedRolls.has(student.roll_number));
      if (saved.length === result.successful && saved.length) {
        const savedByKey = new Map(saved.map(entry => [entry.student.importKey, entry]));
        const appliedByRoll = new Map(result.guardianOverrides?.map(entry => [entry.roll_number, entry.relation_ids]));
        setAcademicsStudents(prev => prev.map(student => {
          const entry = savedByKey.get(student.importKey);
          if (!entry) return student;
          const applied = appliedByRoll.get(student.roll_number) ?? [];
          const relatives = student.relatives?.map(relative => {
            if (!entry.overrides.some(selected => selected.id === relative.id)) return relative;
            return applied.includes(String(relative.id)) ? { ...relative, loginOverride: true } : { ...relative, approved: true };
          });
          return { ...student, relatives, ...(!entry.guardianOnly && {
            existing: true, changes: [], oldName: student.username, blocked: null,
          }) };
        }));
        setGuardianOverrides(current => Object.fromEntries(Object.entries(current).filter(([key]) => !saved.some(
          ({ student }) => String(student.importKey) === key
        ))));
      }
      await fetchStudents({ background: true });
    } catch (error) { setAcademicsError(error.response?.data?.message || error.message || 'Unable to import students.'); }
    finally { setAcademicsImporting(false); }
  };

  const filteredResidents = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return students.filter(s => {
      if (residentKind(s) !== residentType) return false;
      const name = (s.userName || s.username || '').toLowerCase();
      const roll = (s.roll_number || s.registerNumber || '').toLowerCase();
      const details = (staffMode ? [s.department, s.department_name] : [s.course, s.session, s.session_name])
        .filter(Boolean).join(' ').toLowerCase();
      return name.includes(query) || roll.includes(query) || details.includes(query);
    });
  }, [students, searchTerm, residentType, staffMode]);

  const changeResidentType = type => {
    setResidentType(type);
    setSearchTerm('');
    setCurrentPage(1);
  };

  const handleViewDetails = (student) => {
    setSelectedStudent(student);
    setViewModalVisible(true);
  };

  const openTransferModal = async (student) => {
    const lookup = ++transferLookup.current;
    setTransferStudent(student);
    const type = residentKind(student);
    setTransferTab('room');
    setTransferRoomMode('auto');
    setTransferTargetRoomId(null);
    setTransferTargetHostelId(null);
    setTransferAutoAllocateHostel(true);
    setTransferRooms([]);
    setTransferHostels([]);
    setTransferRoomsError('');
    setTransferRoomsLoading(true);
    const [roomsRes, hostelsRes] = await Promise.allSettled([
      wardenAPI.getAvailableRooms?.(),
      type === 'student' ? wardenAPI.getHostels?.() : null,
    ]);
    if (lookup !== transferLookup.current) return;
    if (roomsRes.status === 'fulfilled') {
      setTransferRooms((roomsRes.value?.data?.data || []).map(room => ({
        ...room,
        spacesLeft: room.occupancy?.openSlotsByResident?.[type] ?? 0,
      })).filter(room => room.spacesLeft > 0));
    } else {
      setTransferRoomsError(roomsRes.reason?.response?.data?.message || 'Unable to load available rooms.');
    }
    if (hostelsRes.status === 'fulfilled') {
      const currentHostelId = Number(student.hostel_id || user?.hostel_id || user?.hostelId);
      setTransferHostels((hostelsRes.value?.data?.data || []).filter(hostel => Number(hostel.id) !== currentHostelId));
    }
    setTransferRoomsLoading(false);
  };

  const submitStudentTransfer = async () => {
    if (!transferStudent) return;
    const studentId = transferStudent.userId ?? transferStudent.id;
    setTransferSubmitting(true);
    try {
      if (transferTab === 'room') {
        const res = await wardenAPI.transferStudentRoom(studentId, {
          ...(transferRoomMode === 'manual' ? { target_room_id: transferTargetRoomId } : { auto_allocate: true }),
          department_rule: transferDepartmentRule,
          fill_strategy: transferFillStrategy,
          rule_enforcement: transferRuleEnforcement,
        });
        message.success(res.data?.message || 'Room transfer completed.');
      } else {
        if (!transferTargetHostelId) {
          message.warning('Select a destination hostel.');
          setTransferSubmitting(false);
          return;
        }
        const res = await wardenAPI.transferStudentHostel(studentId, {
          target_hostel_id: transferTargetHostelId,
          auto_allocate_room: transferAutoAllocateHostel,
          department_rule: transferDepartmentRule,
          fill_strategy: transferFillStrategy,
          rule_enforcement: transferRuleEnforcement,
        });
        message.success(res.data?.message || 'Student transferred to destination hostel.');
      }
      setTransferStudent(null);
      await fetchStudents({ background: true });
    } catch (error) {
      message.error(error.response?.data?.message || 'Unable to complete transfer.');
    } finally {
      setTransferSubmitting(false);
    }
  };

  const removeFetchedStudent = (importKey) => {
    setAcademicsStudents(prev => prev.filter(student => student.importKey !== importKey));
    setAcademicsSelected(prev => prev.filter(key => key !== importKey));
    setGuardianOverrides(current => {
      const next = { ...current };
      delete next[importKey];
      return next;
    });
  };

  const columns = [
    {
      title: staffMode ? 'Staff Name' : 'Student Name',
      key: 'identity',
      width: 240,
      render: (_, r) => {
        const displayName = r.userName || r.username || 'Unnamed';
        const displayRoll = r.roll_number || r.registerNumber || 'Not Set';
        return (
          <div>
            <div><Text strong>{displayName}</Text></div>
            <span className="warden-record-meta">
              {r.resident_type === 'staff' ? 'Staff code' : 'Roll'}: {displayRoll}
            </span>
          </div>
        );
      }
    },
    ...(!staffMode ? [{
      title: 'Course / Batch',
      key: 'course',
      width: 160,
      ellipsis: true,
      render: (_, r) => r.course || r.session_name || r.session || '—'
    }] : []),
    {
      title: 'Department',
      key: 'department',
      width: 130,
      ellipsis: true,
      render: (_, r) => r.department || r.department_name || '—'
    },
    ...(!hostelName ? [{
      title: 'Hostel',
      key: 'hostel',
      width: 180,
      ellipsis: true,
      render: (_, r) => r.hostel_name || r.Hostel?.name || '—'
    }] : []),
    {
      title: 'Room Status',
      key: 'room',
      width: 135,
      render: (_, r) => {
        const allotment = r.tbl_RoomAllotments?.find(a => a.is_active);
        const room = allotment?.HostelRoom || allotment?.tbl_HostelRoom;
        const roomNumber = room?.room_number || r.room_number;
        return roomNumber ? (
          <Tag color="success" variant="filled">
            Room {roomNumber}
          </Tag>
        ) : (
          <Tag color="warning" variant="filled">
            Unassigned
          </Tag>
        );
      }
    },
    {
      title: 'Gender',
      key: 'gender',
      width: 100,
      render: (_, r) => {
        const gender = (r.gender || r.Gender || r.sex || '').toUpperCase();
        return gender === 'M' ? 'Male' : gender === 'F' ? 'Female' : gender || '—';
      }
    },
    {
      title: 'Actions',
      key: 'action',
      align: 'right',
      fixed: 'right',
      width: 215,
      render: (_, r) => (
        <Space size="small">
          {typeof wardenAPI.transferStudentRoom === 'function' && (
            <Button size="small" icon={<ArrowRightLeft size={14} />} onClick={() => openTransferModal(r)}>
              Transfer
            </Button>
          )}
          <Button size="small" onClick={() => handleViewDetails(r)}>
            View Profile
          </Button>
        </Space>
      )
    }
  ];

  const emptyRoster = searchTerm.trim()
    ? `No ${residentLabel} match your search.`
    : staffMode ? 'No staff residents in this hostel.' : 'No students are enrolled in this roster.';
  const directory = (
    <section className="workspace-data-panel warden-table-panel" aria-label={staffMode ? 'Staff register' : 'Student register'}>
      <WorkspaceToolbar className="workspace-data-toolbar">
        <Input aria-label={`Search ${residentLabel}`} className="workspace-search" prefix={<Search size={16} aria-hidden="true" />}
          placeholder={staffMode ? 'Search name, staff code or department' : 'Search name, roll number or batch'}
          value={searchTerm} onChange={event => { setSearchTerm(event.target.value); setCurrentPage(1); }} allowClear />
        <div className="workspace-toolbar-actions">
          <Button icon={<RefreshCw size={16} />} onClick={fetchStudents} loading={loading}>Refresh</Button>
          {!staffMode && <Button type="primary" onClick={() => setAcademicsModalVisible(true)}>Fetch from IMS</Button>}
        </div>
      </WorkspaceToolbar>
      <Table
        scroll={{ x: hostelName ? 765 : 945 }} dataSource={filteredResidents} loading={loading}
        columns={columns} rowKey="id"
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyRoster} /> }}
        pagination={{ ...wardenListPagination(7, residentLabel), current: currentPage, onChange: setCurrentPage }}
      />
    </section>
  );

  return (
    <ConfigProvider>
      <div className="module-page warden-page">
        <WorkspaceContextHeader title="Manage Residents" headingAs="h1" scope={hostelName} />

        <Tabs activeKey={residentType} onChange={changeResidentType} items={[
          { key: 'student', label: 'Students', children: !staffMode ? directory : null },
          { key: 'staff', label: 'Staff', children: staffMode ? directory : null },
        ]} />

        {/* Student Profile Modal */}
        <Modal
          title={<div className="flex items-center gap-2 text-blue-600"><UserCircle size={20}/> {viewingStaff ? 'Staff Profile' : 'Student Profile'}</div>}
          open={viewModalVisible}
          onCancel={() => setViewModalVisible(false)}
          footer={
            <Button 
              type="primary" 
              onClick={() => setViewModalVisible(false)} 
              className="rounded-control h-11 px-8"
            >
              Close Profile
            </Button>
          }
          width={viewingStaff ? 620 : 'min(1160px, 92vw)'}
          className="warden-student-profile-modal rounded-surface"
          centered
        >
          {viewModalVisible && selectedStudent && (viewingStaff ? (
            <Descriptions bordered size="small" column={1} items={[
              { key: 'name', label: 'Name', children: selectedStudent.userName || selectedStudent.username },
              { key: 'code', label: 'Staff code', children: selectedStudent.roll_number || selectedStudent.registerNumber },
              { key: 'department', label: 'Department', children: selectedStudent.department || selectedStudent.department_name },
              { key: 'email', label: 'Email', children: selectedStudent.userMail || selectedStudent.email },
              { key: 'hostel', label: 'Hostel', children: selectedStudent.hostel_name || selectedStudent.Hostel?.name || hostelName },
              { key: 'room', label: 'Room', children: selectedStudent.room_number || 'Unassigned' },
            ].filter(item => item.children)} />
          ) : <StudentProfileContent key={selectedStudent.userId ?? selectedStudent.id}
            student={selectedStudent} hostelName={hostelName} />)}
        </Modal>

        <Modal
          title="IMS student import"
          className="warden-ims-modal"
          open={academicsModalVisible}
          onCancel={() => { if (!academicsLoading && !academicsImporting) setAcademicsModalVisible(false); }}
          footer={[
            <Button key="close" disabled={academicsLoading || academicsImporting} onClick={() => setAcademicsModalVisible(false)} className="rounded-control">
              Close
            </Button>,
            <Button 
              key="fetch" 
              type={readyCount ? 'default' : 'primary'}
              icon={<Download size={15} />}
              loading={academicsLoading} 
              disabled={academicsImporting}
              onClick={fetchAcademicsStudents} 
            >
              {academicsFetchedAt ? 'Fetch Again' : 'Fetch Students'}
            </Button>,
            readyCount > 0 && <Button key="import" type="primary" loading={academicsImporting} disabled={academicsLoading || !selectedAcademicsStudents.length} onClick={() => Modal.confirm({
              title: onlyUpdatesSelected ? 'Import the selected updates?' : 'Import the selected students?',
              content: <>
                <div>{onlyUpdatesSelected
                  ? 'Apply the selected changes to the hostel records.'
                  : 'New students will be enrolled in their assigned hostel. Any selected updates will be applied to the existing records.'}</div>
                {selectedAcademicsStudents.some(student => guardianOverrides[student.importKey]?.length) &&
                  <div>Selected guardians will be allowed to sign in with their registered mobile number and the student’s date of birth.</div>}
              </>,
              okText: onlyUpdatesSelected ? 'Import Updates' : 'Import Students', onOk: importAcademicsStudents
            })}>{onlyUpdatesSelected ? 'Import Selected Updates' : 'Import Selected Students'} ({selectedAcademicsStudents.length})</Button>
          ]}
          width="min(1100px, 94vw)"
          closable={!academicsLoading && !academicsImporting}
          mask={{ closable: !academicsLoading && !academicsImporting }}
        >
          <div className="warden-ims-body">
            {!academicsFetchedAt && !academicsLoading && !academicsError && (
              <div className="warden-empty warden-ims-empty">
                <Database size={28} aria-hidden="true" />
                <p>Fetch the IMS roster to see new students and their assigned hostels.</p>
              </div>
            )}
            {academicsError && (
              <Alert 
                title="Student fetch or import needs attention"
                description={academicsError} 
                type="error" 
                showIcon 
                closable
              />
            )}

            {academicsLoading && <Alert persistent type="info" showIcon closable={false} title="Fetching students from IMS…" />}
            {academicsFetchedAt && !academicsStudents.length && (
              <Alert persistent type="info" showIcon closable={false} title="No IMS students to show." />
            )}
            {allUnchanged && (
              <Alert type="success" showIcon title="All fetched students are up to date."
                description="No new students or updates to import." />
            )}
            {reviewCount > 0 && !readyCount && (
              <Alert type="warning" showIcon title="No students are ready to import."
                description="Check the status column for items that need review." />
            )}
            {academicsImportResult && (
              <Alert showIcon type={academicsImportResult.errors?.length ? 'warning' : 'success'}
                title={`Imported ${academicsImportResult.successful || 0} · Skipped ${academicsImportResult.skipped || 0} · Failed ${academicsImportResult.errors?.length || 0}`}
                description={<>
                  {academicsImportResult.roomsAllocated > 0 && <div>Rooms allotted: {academicsImportResult.roomsAllocated}</div>}
                  {academicsImportResult.errors?.map((failure, index) => <div key={index}>{failure.name}: {failure.error}</div>)}
                </>} />
            )}

            {academicsStudents.length > 0 && (
              <>
                <dl className="warden-ims-summary" aria-label={`IMS results fetched at ${academicsFetchedAt}`}>
                  {[
                    ['Fetched', academicsStudents.length],
                    ['New students', newCount],
                    ['Updates available', updateCount],
                    ['Up to date', existingCount],
                    ['Needs review', reviewCount],
                  ].map(([label, count]) => (
                    <div key={label}><dt>{label}</dt><dd>{count}</dd></div>
                  ))}
                </dl>
                {(newCount > 0 || canOverride || hasGuardianOptions) && (
                  <div className="warden-ims-options">
                    <strong>Import options</strong>
                    <Space wrap>
                      {newCount > 0 && <>
                        <Checkbox checked={academicsRequiresBed} disabled={academicsImporting} onChange={event => setAcademicsRequiresBed(event.target.checked)}>New students require a bed</Checkbox>
                        <Checkbox checked={academicsAutoAllocate} disabled={academicsImporting} onChange={event => setAcademicsAutoAllocate(event.target.checked)}>Auto-allocate rooms</Checkbox>
                      </>}
                      {canOverride && (
                        <Checkbox
                          checked={overrideTutorApproval}
                          disabled={academicsImporting}
                          onChange={event => {
                            const checked = event.target.checked;
                            setOverrideTutorApproval(checked);
                            if (!checked) {
                              setAcademicsSelected(prev => prev.filter(key => {
                                const match = academicsStudents.find(s => s.importKey === key);
                                return match && (!match.blocked || (match.existing && guardianOverrides[key]?.length));
                              }));
                            }
                          }}
                        >
                          Override teacher approval
                        </Checkbox>
                      )}
                    </Space>
                    {hasGuardianOptions && <Text type="secondary">Expand a student row to select a guardian sign-in override.</Text>}
                    {newCount > 0 && academicsAutoAllocate && (
                      <div className="warden-transfer-rules">
                        <div className="warden-transfer-field"><Text>Student allocation order</Text><Select aria-label="Student allocation order" value={academicsStudentOrder} onChange={setAcademicsStudentOrder} options={STUDENT_ORDER_OPTIONS} disabled={academicsImporting} /></div>
                        <div className="warden-transfer-field">
                          <Text>Department order</Text>
                          <Select aria-label="Department order" value={academicsDepartmentOrder} onChange={setAcademicsDepartmentOrder}
                            options={DEPARTMENT_ORDER_OPTIONS} disabled={academicsImporting} />
                        </div>
                        <div className="warden-transfer-field"><Text>Department rule</Text><Select aria-label="Department rule" value={academicsDepartmentRule} onChange={setAcademicsDepartmentRule} options={DEPARTMENT_RULE_OPTIONS} disabled={academicsImporting} /></div>
                        <div className="warden-transfer-field"><Text>Fill strategy</Text><Select aria-label="Fill strategy" value={academicsFillStrategy} onChange={setAcademicsFillStrategy} options={FILL_STRATEGY_OPTIONS} disabled={academicsImporting} /></div>
                        <div className="warden-transfer-field"><Text>Rule enforcement</Text><Select aria-label="Rule enforcement" value={academicsRuleEnforcement} onChange={setAcademicsRuleEnforcement} options={RULE_ENFORCEMENT_OPTIONS} disabled={academicsImporting} /></div>
                      </div>
                    )}
                  </div>
                )}
                <section className="workspace-data-panel warden-table-panel warden-ims-results" aria-label="IMS student results">
                  <div className="workspace-data-toolbar warden-ims-toolbar">
                    <Input aria-label="Search IMS students" className="workspace-search" prefix={<Search size={16} aria-hidden="true" />} allowClear placeholder="Search name, roll number or batch" value={academicsSearch} disabled={academicsImporting} onChange={event => { setAcademicsSearch(event.target.value); setAcademicsPage(1); }} />
                    <Select aria-label="Filter IMS students by status" className="warden-ims-status-filter"
                      value={academicsStatus} popupMatchSelectWidth={208}
                      disabled={academicsImporting}
                      onChange={value => { setAcademicsStatus(value); setAcademicsPage(1); }}
                      options={[
                        { value: 'all', label: 'All statuses' }, { value: 'ready', label: 'New students' },
                        { value: 'update', label: 'Updates available' }, { value: 'existing', label: 'Up to date' },
                        { value: 'review', label: 'Needs review' },
                      ]}
                    />
                  </div>
                  {(readyCount > 0 || canOverride || selectedAcademicsStudents.length > 0) && (
                    <div className="workspace-data-toolbar warden-ims-selection">
                      {(readyCount > 0 || canOverride) && <Button disabled={academicsImporting || !academicsEligibleKeys.length} onClick={() => setAcademicsSelected(academicsEligibleKeys)}>Select all matching eligible students ({academicsEligibleKeys.length})</Button>}
                      {selectedAcademicsStudents.length > 0 && <Button disabled={academicsImporting} onClick={() => {
                        setAcademicsSelected([]);
                        setGuardianOverrides({});
                      }}>Clear selection</Button>}
                    </div>
                  )}
                  <Table
                    dataSource={filteredAcademics}
                    rowKey="importKey"
                    size="small"
                    loading={academicsLoading || academicsImporting}
                    tableLayout="fixed"
                    scroll={{ x: 800 }}
                    locale={{ emptyText: 'No students match your filters.' }}
                    expandable={{ columnWidth: 42, expandedRowRender: student => <ImsStudentDetails
                      student={student} overrideIds={guardianOverrides[student.importKey] ?? []}
                      canSelectOverride={canSelectGuardianOverride(student)} onSelectOverride={selectGuardianOverride} /> }}
                    pagination={{ current: Math.min(academicsPage, Math.max(1, Math.ceil(filteredAcademics.length / academicsPageSize))), pageSize: academicsPageSize, showSizeChanger: true, pageSizeOptions: [5, 10, 20, 50, 100], onChange: (page, size) => { setAcademicsPage(size === academicsPageSize ? page : 1); setAcademicsPageSize(size); }, showTotal: total => `${total} students` }}
                    rowSelection={readyCount > 0 ? { columnWidth: 40, selectedRowKeys: academicsSelected, onChange: setAcademicsSelected, preserveSelectedRowKeys: true, hideSelectAll: true,
                      getCheckboxProps: student => ({ disabled: academicsLoading || academicsImporting || !isStudentEligible(student), 'aria-label': `Select ${student.username}` }) } : undefined}
                    columns={[
                      {
                        title: 'Student',
                        key: 'student',
                        render: (_, student) => <><Text strong>{student.username}</Text><span className="warden-record-meta">{student.registerNumber}</span></>,
                      },
                      {
                        title: 'Batch',
                        key: 'batch',
                        width: 110,
                        render: (_, student) => <>{student.batch || 'Unconfigured'}{student.erp_batch_year && <span className="warden-record-meta">{student.erp_batch_year}</span>}</>,
                      },
                      {
                        title: 'Assigned Hostel',
                        key: 'hostel',
                        width: 155,
                        render: (_, student) => student.assigned_hostel || 'Unassigned'
                      },
                      {
                        title: 'Import Status',
                        key: 'importStatus',
                        width: 184,
                        render: (_, student) => {
                          const status = getImsStatus(student);
                          if (status === 'existing') return <Tag>Up to date</Tag>;
                          if (status === 'review') return <Tag color="orange">{student.blocked}</Tag>;
                          if (isGuardianOnlyUpdate(student)) return <Tag color="blue">Parent sign-in update</Tag>;
                          const label = status === 'update' ? 'Update available' : 'Ready to import';
                          return <>
                            <Tag color={status === 'update' ? 'blue' : 'green'}>{label}{student.blocked && ' (override)'}</Tag>
                            {student.changes?.length > 0 && <span className="warden-record-meta">{student.changes.join(' · ')}</span>}
                            {Boolean(guardianOverrides[student.importKey]?.length) && <span className="warden-record-meta">Parent sign-in override selected</span>}
                          </>;
                        }
                      },
                      {
                        title: 'Action',
                        key: 'action',
                        align: 'right',
                        width: 85,
                        render: (_, student) => (
                          <Button
                            type="text"
                            size="small"
                            disabled={academicsLoading || academicsImporting}
                            onClick={() => removeFetchedStudent(student.importKey)}
                          >
                            Remove
                          </Button>
                        )
                      }
                    ]}
                  />

                </section>
              </>
            )}
          </div>
        </Modal>

        <Modal
          title={`Transfer ${transferringStaff ? 'Staff Member' : 'Student'} · ${transferStudent?.userName || transferStudent?.username || ''}`}
          open={Boolean(transferStudent)}
          onCancel={() => !transferSubmitting && setTransferStudent(null)}
          onOk={submitStudentTransfer}
          okText="Confirm Transfer"
          confirmLoading={transferSubmitting}
          okButtonProps={{
            disabled: transferTab === 'room'
              ? (transferRoomMode === 'manual' && !transferTargetRoomId)
              : !transferTargetHostelId
          }}
        >
          <Tabs
            activeKey={transferTab}
            onChange={setTransferTab}
            items={[
              {
                key: 'room',
                label: 'Change Room (Same Hostel)',
                children: (
                  <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    <Text type="secondary">
                      Current room: <strong>{transferStudent?.room_number ? `Room ${transferStudent.room_number}` : 'Unassigned'}</strong>
                      {transferStudent?.department ? ` · Dept: ${transferStudent.department}` : ''}
                    </Text>
                    <Select
                      aria-label="Room selection mode"
                      style={{ width: '100%' }}
                      value={transferRoomMode}
                      onChange={setTransferRoomMode}
                      options={[
                        { value: 'auto', label: 'Automatically select best available room (by rules)' },
                        { value: 'manual', label: 'Select specific target room manually' },
                      ]}
                    />
                    {transferRoomMode === 'manual' ? (
                      <Select
                        aria-label="Select target room"
                        style={{ width: '100%' }}
                        placeholder="Select target room"
                        value={transferTargetRoomId}
                        onChange={setTransferTargetRoomId}
                        loading={transferRoomsLoading}
                        disabled={transferRoomsLoading || Boolean(transferRoomsError)}
                        notFoundContent="No eligible rooms with free beds"
                        options={transferRooms.map(r => ({
                          value: r.id,
                          label: `Room ${r.room_number} (${r.RoomType?.name || 'Room'} · ${r.spacesLeft} bed(s) left)`,
                        }))}
                      />
                    ) : (
                      <Space direction="vertical" size={8} style={{ width: '100%' }}>
                        <Select style={{ width: '100%' }} value={transferDepartmentRule} onChange={setTransferDepartmentRule} options={DEPARTMENT_RULE_OPTIONS} />
                        <Select style={{ width: '100%' }} value={transferFillStrategy} onChange={setTransferFillStrategy} options={FILL_STRATEGY_OPTIONS} />
                        <Select style={{ width: '100%' }} value={transferRuleEnforcement} onChange={setTransferRuleEnforcement} options={RULE_ENFORCEMENT_OPTIONS} />
                      </Space>
                    )}
                    {transferRoomMode === 'manual' && transferRoomsError && <Alert type="error" showIcon title={transferRoomsError} />}
                  </Space>
                )
              },
              ...(transferringStaff ? [] : [{
                key: 'hostel',
                label: 'Transfer Hostel',
                children: (
                  <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    <Select
                      style={{ width: '100%' }}
                      placeholder="Choose destination hostel"
                      value={transferTargetHostelId}
                      onChange={setTransferTargetHostelId}
                      options={transferHostels.map(h => ({ value: h.id, label: h.name }))}
                    />
                    <Checkbox checked={transferAutoAllocateHostel} onChange={e => setTransferAutoAllocateHostel(e.target.checked)}>
                      Automatically assign a room in destination hostel
                    </Checkbox>
                    {transferAutoAllocateHostel && (
                      <Space direction="vertical" size={8} style={{ width: '100%' }}>
                        <Select style={{ width: '100%' }} value={transferDepartmentRule} onChange={setTransferDepartmentRule} options={DEPARTMENT_RULE_OPTIONS} />
                        <Select style={{ width: '100%' }} value={transferFillStrategy} onChange={setTransferFillStrategy} options={FILL_STRATEGY_OPTIONS} />
                        <Select style={{ width: '100%' }} value={transferRuleEnforcement} onChange={setTransferRuleEnforcement} options={RULE_ENFORCEMENT_OPTIONS} />
                      </Space>
                    )}
                  </Space>
                )
              }])
            ]}
          />
        </Modal>
      </div>
    </ConfigProvider>
  );
};

export default ManageStudents;
