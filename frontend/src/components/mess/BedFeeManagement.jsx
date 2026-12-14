import MomentMonthSelector from '../common/MomentMonthSelector';
import { MessPageHeader } from './MessPageDesign';
import WorkspaceToolbar from '../common/WorkspaceToolbar';
import SelectionOptions from '../common/SelectionOptions';
import Alert from '../common/WorkspaceAlert';
import { PermissionPopconfirm as Popconfirm, PermissionButton as Button, PermissionModal as Modal } from '../common/PermissionControls';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Table, Form, Input, Select, Space, Typography, Checkbox, Row, Col, Skeleton, Divider, Tag, InputNumber } from 'antd';
import { message } from '../common/workspaceFeedback';
import { 
  Plus, Trash2, LayoutGrid, RefreshCw, FilePlus, ClipboardCheck, Search, Download
} from 'lucide-react';
import moment from 'moment';
import { messAPI } from '../../services/api';
import { downloadStudentBulkImportTemplate, getRequiredImportColumns } from '../../utils/bulkImportUtils';

const { Text } = Typography;
const { Option } = Select;

const BedFeeManagement = () => {
  const [loading, setLoading] = useState(true);
  const [modalLoading, setModalLoading] = useState(false);
  const [bedFees, setBedFees] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [studentsForSelection, setStudentsForSelection] = useState([]);
  
  // Modals & Forms
  const [isGenerateFeeModalVisible, setIsGenerateFeeModalVisible] = useState(false);
  const [isBulkModalVisible, setIsBulkModalVisible] = useState(false);
  const [generateFeeForm] = Form.useForm();
  const [bulkForm] = Form.useForm();
  const [addStudentForm] = Form.useForm();
  const [isAddStudentVisible, setIsAddStudentVisible] = useState(false);
  const [addStudentLoading, setAddStudentLoading] = useState(false);
  const [addingStudent, setAddingStudent] = useState(false);
  const [addStudentError, setAddStudentError] = useState('');
  const [availableStudents, setAvailableStudents] = useState([]);
  const [existingBedStudentIds, setExistingBedStudentIds] = useState([]);
  const [studentSearch, setStudentSearch] = useState('');
  const [studentSession, setStudentSession] = useState(undefined);
  const [studentCollege, setStudentCollege] = useState(undefined);
  const [studentToAdd, setStudentToAdd] = useState(null);

  // State for Filters
  const [selectedDate, setSelectedDate] = useState(moment());
  const [selectedSessionId, setSelectedSessionId] = useState(undefined);
  const [selectedStudentIds, setSelectedStudentIds] = useState([]);
  const [sessionForModalFilter, setSessionForModalFilter] = useState(undefined);
  const requiredImportColumns = getRequiredImportColumns();

  // --- 1. FETCH MAIN DATA (Existing Fees) ---
  const fetchInitialData = useCallback(async () => {
    setLoading(true);
    try {
      const [feesRes, sessionsRes] = await Promise.all([
        messAPI.getStudentFees({
          month: selectedDate.month() + 1,
          year: selectedDate.year(),
          session_id: selectedSessionId,
          fee_type: 'bed_charge'
        }),
        messAPI.getSessions()
      ]);
      setBedFees(feesRes.data.data || []);
      setSessions(sessionsRes.data.data || []);
    } catch (error) {
      message.error('Failed to sync bed fee records');
    } finally {
      setLoading(false);
    }
  }, [selectedDate, selectedSessionId]);

  useEffect(() => { fetchInitialData(); }, [fetchInitialData]);

  const filteredStudents = useMemo(() => {
    const query = studentSearch.trim().toLowerCase();
    return availableStudents.filter(student =>
      (!studentSession || String(student.session_id) === String(studentSession)) &&
      (!studentCollege || student.college?.toLowerCase() === studentCollege) &&
      [student.userName, student.name, student.username, student.roll_number, student.registerNumber]
        .some(value => String(value ?? '').toLowerCase().includes(query))
    );
  }, [availableStudents, studentSearch, studentSession, studentCollege]);

  const openAddStudent = async () => {
    setStudentSearch('');
    setStudentSession(selectedSessionId);
    setStudentCollege(undefined);
    setStudentToAdd(null);
    setAvailableStudents([]);
    setExistingBedStudentIds([]);
    setAddStudentError('');
    addStudentForm.resetFields();
    setIsAddStudentVisible(true);
    setAddStudentLoading(true);
    try {
      const [studentsRes, feesRes] = await Promise.all([
        messAPI.getStudents({ requires_bed: 'true' }),
        messAPI.getStudentFees({ month: selectedDate.month() + 1, year: selectedDate.year(), fee_type: 'bed_charge' })
      ]);
      setAvailableStudents(studentsRes.data.data || []);
      setExistingBedStudentIds((feesRes.data.data || []).map(fee => String(fee.student_id)));
    } catch (error) {
      setAddStudentError('Unable to load students and existing fees. Close this window and try again.');
      message.error('Failed to load students for bed fees');
    } finally {
      setAddStudentLoading(false);
    }
  };

  const handleAddStudent = async values => {
    if (!studentToAdd) return message.warning('Select a student from the list');
    setAddingStudent(true);
    try {
      await messAPI.createBedFee({
        student_id: studentToAdd.id,
        ...(studentToAdd.hostel_id ? { hostel_id: studentToAdd.hostel_id } : {}),
        amount: values.amount,
        month: selectedDate.month() + 1,
        year: selectedDate.year(),
        description: values.description || `Bed fee for ${selectedDate.format('MMMM YYYY')}`
      });
      message.success('Student added to bed fees');
      setIsAddStudentVisible(false);
      if (selectedSessionId !== undefined) setSelectedSessionId(undefined);
      else await fetchInitialData();
    } catch (error) {
      message.error(error.response?.data?.message || error.message || 'Failed to add bed fee');
    } finally {
      setAddingStudent(false);
    }
  };

  // --- 2. FETCH ELIGIBLE STUDENTS (Requires Bed = 1) ---
  // This is triggered when the Generate Modal opens or the Session dropdown inside it changes
  const fetchStudentsForModalSelection = async (sessionId) => {
    if (!sessionId) return;
    setModalLoading(true);
    try {
      // Fetch students from backend where Enrollment.requires_bed = 1
      const response = await messAPI.getStudents({ 
        requires_bed: 'true',
        session_id: sessionId 
      });
      const data = response.data?.data || [];
      setStudentsForSelection(data);
      setSelectedStudentIds(data.map(s => s.id)); // Pre-select all eligible students
    } catch (error) {
      console.error('Fetch Students for Bed Fee Error:', error);
      message.error('Failed to load students who require beds');
    } finally {
      setModalLoading(false);
    }
  };

  useEffect(() => {
    if (isGenerateFeeModalVisible && sessionForModalFilter) {
      fetchStudentsForModalSelection(sessionForModalFilter);
    }
  }, [isGenerateFeeModalVisible, sessionForModalFilter]);

  // --- 3. SUBMIT SELECTIVE GENERATION ---
  const handleGenerateBedFees = async (values) => {
    if (selectedStudentIds.length === 0) return message.warning('Select at least one student');
    try {
      setLoading(true);
      await messAPI.createBulkStudentFee({
        ...values,
        fee_type: 'bed_charge',
        student_ids: selectedStudentIds, // Specifically selected student IDs
        month: selectedDate.month() + 1,
        year: selectedDate.year(),
        description: values.description || `Bed fee for ${selectedDate.format('MMMM YYYY')}`
      });
      message.success(`Generated fees for ${selectedStudentIds.length} students`);
      setIsGenerateFeeModalVisible(false);
      generateFeeForm.resetFields();
      fetchInitialData();
    } catch (err) {
        message.error(err.message);
    } finally { setLoading(false); }
  };

  // --- 4. SUBMIT SESSION BULK GENERATION ---
  const handleBulkSessionGenerate = async (values) => {
    try {
      setLoading(true);
      await messAPI.createBulkStudentFee({
        ...values,
        fee_type: 'bed_charge',
        requires_bed: true, // Tells backend to filter tbl_enrollment by requires_bed = 1
        month: selectedDate.month() + 1,
        year: selectedDate.year()
      });
      message.success('Bulk bed fees generated for the batch');
      setIsBulkModalVisible(false);
      bulkForm.resetFields();
      fetchInitialData();
    } catch (err) {
        message.error(err.message);
    } finally { setLoading(false); }
  };

  // --- TABLE COLUMNS ---
  const columns = [
    {
      title: 'Student Details',
      key: 'student',
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text strong>{r.Student?.userName || r.userName || r.name || `Student #${r.student_id}`}</Text>
          <Text type="secondary">{r.Student?.roll_number || r.roll_number || r.registerNumber || `#${r.student_id}`}</Text>
        </Space>
      )
    },
    {
      title: 'Amount',
      dataIndex: 'amount',
      align: 'right',
      render: (val) => <span className="mess-billing-amount">₹{parseFloat(val).toFixed(2)}</span>
    },
    {
      title: 'Period',
      key: 'period',
      render: (_, r) => <Tag variant="filled">{moment().month(r.month - 1).format('MMMM')} {r.year}</Tag>
    },
    {
      title: 'Action',
      align: 'right',
      render: (_, r) => (
        <Popconfirm permissionAction="delete" title="Remove this record?" onConfirm={() => messAPI.deleteStudentFee(r.id).then(fetchInitialData)}>
          <Button type="text" danger aria-label={`Remove bed fee for ${r.Student?.userName || r.userName || r.name || `student ${r.student_id}`}`} icon={<Trash2 size={16} />} />
        </Popconfirm>
      )
    }
  ];

  return (
    <section className="mess-design mess-page-stack">
        <MessPageHeader title="Bed Fee Management" description="Manage bed charges by billing month." hideScope />

        <div className="workspace-data-panel inventory-table mess-billing-log">
          <WorkspaceToolbar className="workspace-data-toolbar border-b border-slate-200">
            <MomentMonthSelector aria-label="Billing month" value={selectedDate} onChange={setSelectedDate} />
            <div className="workspace-toolbar-actions">
              <Button permissionAction="create" icon={<Plus size={16} />} onClick={openAddStudent}>Add Student</Button>
              <Button permissionAction="create" icon={<LayoutGrid size={16} />} onClick={() => setIsBulkModalVisible(true)}>Batch Bulk</Button>
              <Button icon={<Download size={16} />} onClick={() => downloadStudentBulkImportTemplate()}>Excel Template</Button>
              <Button permissionAction="create" type="primary" icon={<FilePlus size={16} />} onClick={() => setIsGenerateFeeModalVisible(true)}>Generate New Fees</Button>
            </div>
          </WorkspaceToolbar>

          <WorkspaceToolbar className="workspace-data-toolbar">
            <Select
              aria-label="Filter bed fees by batch"
              placeholder="Filter List by Batch"
              className="mess-bed-fee-batch"
              allowClear
              value={selectedSessionId}
              onChange={setSelectedSessionId}
            >
              {sessions.map(s => <Option key={s.id} value={s.id}>{s.name}</Option>)}
            </Select>
            <Button icon={<RefreshCw size={16} />} onClick={fetchInitialData} loading={loading}>Refresh</Button>
          </WorkspaceToolbar>
          {requiredImportColumns.length > 0 && <div className="mess-bed-fee-template-note">
            <span>Required Excel columns</span>
            {requiredImportColumns.map(column => <Tag key={column.key} variant="filled">{column.label}</Tag>)}
          </div>}
          {loading ? <div className="mess-form-panel"><Skeleton active paragraph={{ rows: 4 }} /></div> : (
            <Table 
              columns={columns} 
              dataSource={bedFees} 
              rowKey="id" 
              pagination={{ pageSize: 15 }}
              scroll={{ x: 520 }}
              summary={(pageData) => {
                const total = pageData.reduce((acc, curr) => acc + parseFloat(curr.amount || 0), 0);
                return (
                  <Table.Summary.Row className="mess-billing-total">
                    <Table.Summary.Cell index={0} align="right">Bed fees on this page</Table.Summary.Cell>
                    <Table.Summary.Cell index={1} align="right"><span className="mess-billing-amount">₹{total.toFixed(2)}</span></Table.Summary.Cell>
                    <Table.Summary.Cell index={2} colSpan={2} />
                  </Table.Summary.Row>
                );
              }}
            />
          )}
        </div>

        <Modal permissionAction="create"
          className="mess-design"
          title={`Add Student to Bed Fees — ${selectedDate.format('MMMM YYYY')}`}
          open={isAddStudentVisible}
          width={850}
          onCancel={() => { if (!addingStudent) setIsAddStudentVisible(false); }}
          onOk={() => addStudentForm.submit()}
          okText="Add Bed Fee"
          confirmLoading={addingStudent}
          okButtonProps={{ disabled: addStudentLoading || Boolean(addStudentError) || !studentToAdd }}
          cancelButtonProps={{ disabled: addingStudent }}
          closable={!addingStudent}
          mask={{ closable: !addingStudent }}
        >
          <Text type="secondary">Choose an active student who requires a bed, then enter their fee for this month.</Text>
          <Space wrap className="mt-4 mb-4">
            <Input
              aria-label="Search bed fee students"
              placeholder="Search name or roll number"
              prefix={<Search size={16} />}
              allowClear
              value={studentSearch}
              onChange={event => { setStudentSearch(event.target.value); setStudentToAdd(null); }}
              style={{ width: 260 }}
              disabled={addingStudent}
            />
            <Select
              aria-label="Filter students by batch"
              placeholder="All batches"
              allowClear
              value={studentSession}
              onChange={value => { setStudentSession(value); setStudentToAdd(null); }}
              style={{ width: 180 }}
              disabled={addingStudent}
              options={sessions.map(session => ({ value: session.id, label: session.name }))}
            />
            <SelectionOptions
              aria-label="Filter students by college"
              value={studentCollege ?? 'all'}
              onChange={value => { setStudentCollege(value === 'all' ? undefined : value); setStudentToAdd(null); }}
              disabled={addingStudent}
              options={[{ value: 'all', label: 'All' }, { value: 'nec', label: 'NEC' }, { value: 'lapc', label: 'LAPC' }]}
            />
          </Space>
          {addStudentError && <Alert type="error" title={addStudentError} />}
          <Table
            size="small"
            loading={addStudentLoading}
            rowKey="id"
            dataSource={filteredStudents}
            scroll={{ x: 650, y: 260 }}
            pagination={{ pageSize: 8, showSizeChanger: false, showTotal: total => `${total} students` }}
            rowSelection={{
              type: 'radio',
              selectedRowKeys: studentToAdd ? [studentToAdd.id] : [],
              onChange: (keys, rows) => setStudentToAdd(rows[0] || null),
              getCheckboxProps: student => ({ disabled: addingStudent || existingBedStudentIds.includes(String(student.id)) })
            }}
            columns={[
              { title: 'Student', key: 'name', render: (_, student) => student.userName || student.name || student.username },
              { title: 'Roll Number', key: 'roll', render: (_, student) => student.roll_number || student.registerNumber },
              { title: 'College', dataIndex: 'college', render: value => value?.toUpperCase() },
              { title: 'Batch', dataIndex: 'session_name' },
              { title: 'Bed Fee', key: 'status', render: (_, student) => existingBedStudentIds.includes(String(student.id)) ? <Tag>Already added</Tag> : <Tag color="green">Available</Tag> }
            ]}
            locale={{ emptyText: addStudentError || 'No eligible students match these filters' }}
          />
          <Form form={addStudentForm} layout="vertical" onFinish={handleAddStudent} disabled={addingStudent} className="mt-4">
            {studentToAdd && <Text strong>Selected: {studentToAdd.userName || studentToAdd.name} ({studentToAdd.roll_number || studentToAdd.registerNumber})</Text>}
            <Form.Item name="amount" label="Bed Fee Amount (₹)" rules={[{ required: true, message: 'Enter the bed fee amount' }, { type: 'number', min: 0.01, message: 'Amount must be greater than zero' }]}>
              <InputNumber prefix="₹" min={0.01} precision={2} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="description" label="Description">
              <Input placeholder="Optional remark" />
            </Form.Item>
          </Form>
        </Modal>

        {/* Modal: Selective Generation */}
        <Modal permissionAction="create"
          className="mess-design"
          title={<div className="flex items-center gap-2"><ClipboardCheck size={18}/> Selective Bed Fee Generation</div>}
          open={isGenerateFeeModalVisible}
          onCancel={() => { setIsGenerateFeeModalVisible(false); generateFeeForm.resetFields(); setStudentsForSelection([]); }}
          onOk={() => generateFeeForm.submit()}
          width={650}
          okText="Generate Fees"
          confirmLoading={loading}
        >
          <Form form={generateFeeForm} layout="vertical" onFinish={handleGenerateBedFees} className="mt-4">
            <Row gutter={16}>
              <Col span={12}>
                <Form.Item name="session_id_for_modal" label="Filter Students by Batch" rules={[{ required: true, message: 'Select batch to see students' }]}>
                  <Select placeholder="Select Batch" onChange={setSessionForModalFilter}>
                    {sessions.map(s => <Option key={s.id} value={s.id}>{s.name}</Option>)}
                  </Select>
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item name="amount" label="Amount (₹)" rules={[{ required: true }]}>
                  <InputNumber className="w-full" prefix="₹" precision={2} />
                </Form.Item>
              </Col>
            </Row>

            <Divider titlePlacement="left">Eligible students</Divider>
            
            <div className="bg-slate-50 p-4 rounded-surface border">
               {modalLoading ? <Skeleton active paragraph={{ rows: 2 }} /> : (
                 <>
                  <Checkbox
                    indeterminate={selectedStudentIds.length > 0 && selectedStudentIds.length < studentsForSelection.length}
                    onChange={(e) => setSelectedStudentIds(e.target.checked ? studentsForSelection.map(s => s.id) : [])}
                    checked={selectedStudentIds.length === studentsForSelection.length && studentsForSelection.length > 0}
                    disabled={studentsForSelection.length === 0}
                  >
                    Select All Eligible ({studentsForSelection.length})
                  </Checkbox>
                  <div className="max-h-48 overflow-y-auto mt-4 pr-2">
                    {studentsForSelection.length === 0 && <Text type="secondary" className="block text-center py-4">No students found in this batch with 'Requires Bed' status.</Text>}
                    <Checkbox.Group className="w-full" value={selectedStudentIds} onChange={setSelectedStudentIds}>
                      <Row gutter={[0, 8]}>
                        {studentsForSelection.map(s => (
                          <Col span={12} key={s.id}>
                            <Checkbox value={s.id}>
                              <span className="font-semibold">{s.userName || s.name || s.username || `Student #${s.id}`}</span>
                              <span className="text-xs text-slate-400 ml-1">({s.roll_number || s.registerNumber || `#${s.id}`})</span>
                            </Checkbox>
                          </Col>
                        ))}
                      </Row>
                    </Checkbox.Group>
                  </div>
                 </>
               )}
            </div>
            
            <Form.Item name="description" label="Description" className="mt-4">
              <Input placeholder="Optional remark" />
            </Form.Item>
          </Form>
        </Modal>

        {/* Modal: Bulk Session Create */}
        <Modal permissionAction="create"
          className="mess-design"
          title="Batch Bulk Creation"
          open={isBulkModalVisible}
          onCancel={() => setIsBulkModalVisible(false)}
          onOk={() => bulkForm.submit()}
          confirmLoading={loading}
          okText="Generate All"
        >
           <Form form={bulkForm} layout="vertical" onFinish={handleBulkSessionGenerate} className="mess-billing-form">
              <Alert persistent type="info" showIcon title="This applies the fee to every active student in the selected batch who requires a bed." />
              <Form.Item name="session_id" label="Target Batch" rules={[{ required: true }]}>
                <Select placeholder="Select Batch">
                  {sessions.map(s => <Option key={s.id} value={s.id}>{s.name}</Option>)}
                </Select>
              </Form.Item>
              <Form.Item name="amount" label="Monthly Amount (₹)" rules={[{ required: true }]}>
                <InputNumber className="w-full" prefix="₹" />
              </Form.Item>
           </Form>
        </Modal>

    </section>
  );
};

export default BedFeeManagement;
