import React, { useEffect, useState } from 'react';
import { Divider, Form, Input, InputNumber, Modal, Select, Spin, Switch } from 'antd';
import Alert from '../common/WorkspaceAlert';
import { message } from '../common/workspaceFeedback';
import { adminAPI } from '../../services/api';
import {
  BATCH_RULE_OPTIONS,
  DEPARTMENT_RULE_OPTIONS,
  FILL_STRATEGY_OPTIONS,
  RULE_ENFORCEMENT_OPTIONS,
} from '../../../../shared/roomAllocationRules';

export default function HostelDetailsModal({ hostelId, onClose, onSaved }) {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!hostelId) return;
    let cancelled = false;
    setLoading(true); setError(''); form.resetFields();
    adminAPI.getHostelById(hostelId).then(response => {
      if (cancelled) return;
      const hostel = response.data.data;
      form.setFieldsValue({ name: hostel.name, address: hostel.address || '', contact_number: hostel.contact_number || '',
        email: hostel.email || '', capacity: Number(hostel.capacity), is_active: Boolean(hostel.is_active),
        auto_allocate_on_enroll: Boolean(hostel.auto_allocate_on_enroll),
        auto_allocate_on_transfer: Boolean(hostel.auto_allocate_on_transfer),
        room_allocation_strategy: hostel.room_allocation_strategy || 'fill_first',
        room_department_rule: hostel.room_department_rule || 'any',
        room_batch_rule: hostel.room_batch_rule || 'same_batch',
        room_rule_enforcement: hostel.room_rule_enforcement || 'prefer' });
    }).catch(error => {
      if (!cancelled) setError(error.response?.data?.message || 'Unable to load hostel details. Close and try again.');
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [hostelId, form]);
  const save = async values => {
    if (loading || saving || error) return;
    setSaving(true);
    try {
      await adminAPI.updateHostel(hostelId, values);
      message.success('Hostel details updated.');
      onSaved();
    } catch (error) { message.error(error.response?.data?.message || 'Unable to update hostel details.'); }
    finally { setSaving(false); }
  };
  return <Modal title="Edit hostel details" open={Boolean(hostelId)} onCancel={() => !saving && onClose()}
    onOk={() => form.submit()} okText="Save changes" confirmLoading={saving}
    okButtonProps={{ disabled: loading || Boolean(error) }} cancelButtonProps={{ disabled: saving }}
    closable={!saving} mask={{ closable: !saving }} keyboard={!saving}>
    {loading && <Spin />}
    {error && <Alert type="error" showIcon title={error} />}
    <Form form={form} layout="vertical" onFinish={save} disabled={loading || saving || Boolean(error)}>
      <Form.Item name="name" label="Hostel name" rules={[{ required: true, whitespace: true }, { max: 255 }]}><Input /></Form.Item>
      <Form.Item name="address" label="Address"><Input.TextArea rows={3} /></Form.Item>
      <Form.Item name="contact_number" label="Contact number"><Input maxLength={255} /></Form.Item>
      <Form.Item name="email" label="Email" rules={[{ type: 'email' }, { max: 255 }]}><Input /></Form.Item>
      <Form.Item name="capacity" label="Bed capacity" rules={[{ required: true }, { type: 'integer', min: 1, max: 2147483647 }]}>
        <InputNumber min={1} max={2147483647} precision={0} style={{ width: '100%' }} />
      </Form.Item>
      <Form.Item name="is_active" label="Active hostel" valuePropName="checked"><Switch /></Form.Item>
      <Divider>Automatic Room Allocation Policy</Divider>
      <Form.Item name="auto_allocate_on_enroll" label="Auto-allocate room on enrollment" valuePropName="checked"><Switch /></Form.Item>
      <Form.Item name="auto_allocate_on_transfer" label="Auto-allocate room on transfer" valuePropName="checked"><Switch /></Form.Item>
      <Form.Item name="room_allocation_strategy" label="Fill strategy">
        <Select options={FILL_STRATEGY_OPTIONS} />
      </Form.Item>
      <Form.Item name="room_department_rule" label="Department roommate rule">
        <Select options={DEPARTMENT_RULE_OPTIONS} />
      </Form.Item>
      <Form.Item name="room_batch_rule" label="Batch roommate rule">
        <Select options={BATCH_RULE_OPTIONS} />
      </Form.Item>
      <Form.Item name="room_rule_enforcement" label="Rule enforcement">
        <Select options={RULE_ENFORCEMENT_OPTIONS} />
      </Form.Item>
    </Form>
  </Modal>;
}
