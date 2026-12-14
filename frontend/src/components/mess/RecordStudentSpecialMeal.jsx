import { useWorkspaceFeedback } from '../common/workspaceFeedback';
import { MessPageHeader } from './MessPageDesign';
import { useStaffWorkspace } from '../../context/StaffWorkspaceContext';
import { PermissionButton as Button } from '../common/PermissionControls';
import { DatePicker } from '../common/MomentPickers';
import React, { useState, useEffect, useRef } from 'react';
import { Form, Select, InputNumber, Input, Skeleton } from 'antd';
import { Plus, Trash2, Info } from 'lucide-react';
import { messAPI, adminAPI } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import StudentMealSelection from './StudentMealSelection';
import moment from 'moment';

function ChargeTotal({ label, description, amount }) {
  return (
    <div className="ssm-total-banner">
      <div><strong>{label}</strong><p>{description}</p></div>
      <strong className="ssm-total-value">₹{amount.toFixed(2)}</strong>
    </div>
  );
}
const RecordStudentSpecialMeal = ({ onSuccess }) => {
  const { message } = useWorkspaceFeedback();
  const { user } = useAuth();
  const staff = useStaffWorkspace();
  const isAdmin = user?.role === 'admin';
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [students, setStudents] = useState([]);
  const [specialFoodItems, setSpecialFoodItems] = useState([]);
  const [watchItems, setWatchItems] = useState([{ quantity: 1 }]);
  const [hostels, setHostels] = useState([]);
  const [hostelId, setHostelId] = useState(staff?.hostel?.id ?? (isAdmin || user?.role === 'mess' ? undefined : user?.hostel_id));
  const canLoadStudents = Boolean(hostelId || staff?.inventory || user?.role === 'mess');
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const saving = useRef(false);

  const foodMap = Object.fromEntries(specialFoodItems.map(i => [i.id, i.price]));
  const amountPerStudent = watchItems.reduce((sum, item) => sum + (Number(foodMap[item?.food_item_id]) || 0) * (Number(item?.quantity) || 0), 0);

  useEffect(() => { fetchInitialData(); }, []);
  useEffect(() => {
    let active = true;
    setStudents([]); setSelectedIds([]);
    if (!canLoadStudents) { setStudentsLoading(false); return () => { active = false; }; }
    setStudentsLoading(true);
    messAPI.getStudents({ hostel_id: hostelId }).then(response => {
      if (active) setStudents((response.data.data || []).map(s => ({ ...s, id: Number(s.userId ?? s.id), userName: s.userName || s.username })));
    }).catch(error => { if (active) message.error(error.message || 'Failed to load students'); })
      .finally(() => { if (active) setStudentsLoading(false); });
    return () => { active = false; };
  }, [hostelId, canLoadStudents]);

  const fetchInitialData = async () => {
    setLoading(true);
    try {
      const [hostelsRes, foodRes] = await Promise.all([
        isAdmin && !staff?.inventory ? adminAPI.getHostels() : Promise.resolve(null),
        messAPI.getSpecialFoodItems({ is_available: true })
      ]);
      if (hostelsRes) setHostels((hostelsRes.data.data || []).filter(h => h.is_active));
      setSpecialFoodItems(foodRes.data.data || []);
    } catch {
      message.error('Failed to load required data');
    } finally {
      setLoading(false);
    }
  };

  const handleValuesChange = (_, all) => setWatchItems(all.foodItems || []);

  const handleSubmit = async (values) => {
    if (saving.current) return;
    const items = (values.foodItems || [])
      .filter(i => i?.food_item_id && i?.quantity > 0)
      .map(i => ({
        food_item_id: i.food_item_id,
        quantity: i.quantity,
        unit_price: parseFloat(foodMap[i.food_item_id] || 0),
      }));

    if (!items.length) return message.warning('Add at least one valid dish.');
    if (!selectedIds.length) return message.warning('Select at least one student from the table.');
    saving.current = true;
    setSubmitting(true);
    try {
      const response = await messAPI.recordStaffRecordedSpecialFoodConsumption({
        student_ids: selectedIds,
        hostel_id: hostelId,
        consumption_date: values.consumption_date.format('YYYY-MM-DD'),
        items,
        description: values.description,
      });
      message.success(`Additional food recorded for ${response.data.data.studentCount} students.`);
      form.resetFields();
      setWatchItems([{ quantity: 1 }]);
      setSelectedIds([]);
      onSuccess?.();
    } catch (err) {
      message.error(err.message || 'Failed to record meal');
    } finally {
      saving.current = false;
      setSubmitting(false);
    }
  };

  const pageDescription = 'Record off-menu orders and bill the students who received them.';
  const selectedStudents = `${selectedIds.length} ${selectedIds.length === 1 ? 'student' : 'students'}`;

  if (loading) return (
    <section className="mess-design">
      <MessPageHeader title="Additional Food Entry" description={pageDescription} />
      <div className="mess-panel mess-form-panel"><Skeleton active paragraph={{ rows: 5 }} /></div>
    </section>
  );

  return (
    <section className="mess-design mess-food-entry">
      <Form form={form} onFinish={handleSubmit} onValuesChange={handleValuesChange} disabled={submitting}
        layout="vertical" initialValues={{ consumption_date: moment(), foodItems: [{ quantity: 1 }] }}>
        <MessPageHeader title="Additional Food Entry" description={pageDescription}
          actions={<Button permissionAction="create" type="primary" htmlType="submit" loading={submitting}
            disabled={!selectedIds.length || studentsLoading}>Confirm &amp; Save</Button>} />

        <div className="mess-food-grid">
          <section className="mess-panel mess-form-panel">
            <div className="mess-panel-heading"><h2>Basic information</h2></div>
            {isAdmin && (!staff?.inventory || staff.hostels?.length > 1) && <div style={{ marginBottom: 14 }}>
              <label htmlFor="food-entry-hostel">Hostel</label>
              <Select id="food-entry-hostel" placeholder="Select a hostel" value={hostelId} style={{ width: '100%' }}
                disabled={submitting} allowClear={Boolean(staff?.inventory)} onChange={id => { setHostelId(id); setSelectedIds([]); }}
                options={(staff?.hostels || hostels).map(h => ({ label: h.name, value: h.id }))} />
            </div>}
            <Form.Item name="consumption_date" label="Date of consumption" rules={[{ required: true }]}>
              <DatePicker className="w-full" format="YYYY-MM-DD" />
            </Form.Item>
            <Form.Item name="description" label="Supervisor notes / reason (optional)">
              <Input.TextArea rows={3} placeholder="e.g., Birthday celebration, dietary request…" />
            </Form.Item>

          </section>

          <section className="mess-panel mess-form-panel">
            <div className="mess-panel-heading"><h2>Itemized billing</h2></div>
            <Form.List name="foodItems">
              {(fields, { add, remove }) => (
                <>
                  <div className="ssm-row-header" aria-hidden="true">
                    <span>Dish</span>
                    <span>Qty</span>
                    <span>Subtotal</span>
                    <span />
                  </div>
                  <div className="ssm-items-list">
                    {fields.map(({ key, name, ...rest }, index) => {
                      const item = watchItems[name];
                      const subtotal = (Number(foodMap[item?.food_item_id]) || 0) * (Number(item?.quantity) || 0);
                      return (
                        <div key={key} className="ssm-item-row">
                          <Form.Item {...rest} name={[name, 'food_item_id']} rules={[{ required: true, message: '' }]}>
                            <Select aria-label={`Dish ${index + 1}`} placeholder="Choose dish…" showSearch
                              optionFilterProp="label" options={specialFoodItems.map(dish => ({
                                value: dish.id, label: `${dish.name} (₹${Number(dish.price).toFixed(2)})`,
                              }))} />
                          </Form.Item>
                          <Form.Item {...rest} name={[name, 'quantity']} rules={[{ required: true, message: '' }]}>
                            <InputNumber min={1} max={1000} precision={0} className="ssm-qty" aria-label={`Quantity for dish ${index + 1}`} />
                          </Form.Item>
                          <div className="ssm-subtotal">{item?.food_item_id ? `₹${subtotal.toFixed(2)}` : '—'}</div>
                          {fields.length > 1 && (
                            <Button type="text" danger aria-label={`Remove dish ${index + 1}`} disabled={submitting}
                              onClick={() => remove(name)} icon={<Trash2 size={14} aria-hidden="true" />} />
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <Button disabled={submitting} icon={<Plus size={15} />} onClick={() => add({ quantity: 1 })}>
                    Add another dish
                  </Button>
                  <ChargeTotal label="Amount per student" description="Same dishes and quantities for each selected student" amount={amountPerStudent} />
                </>
              )}
            </Form.List>
          </section>
        </div>
        <StudentMealSelection key={hostelId || 'no-hostel'} students={students} selectedIds={selectedIds}
          onChange={setSelectedIds} disabled={submitting || !hostelId} loading={studentsLoading} />
        <ChargeTotal label="Total additional meal charges"
          description={`${selectedStudents} × ₹${amountPerStudent.toFixed(2)} per student`}
          amount={amountPerStudent * selectedIds.length} />
        <Button permissionAction="create" type="primary" htmlType="submit" loading={submitting} disabled={!selectedIds.length || studentsLoading}
          className="ssm-submit">Confirm &amp; Save for {selectedStudents}</Button>
      </Form>
    </section>
  );
};

export default RecordStudentSpecialMeal;
