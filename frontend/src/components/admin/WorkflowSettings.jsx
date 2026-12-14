import { useWorkspaceFeedback } from '../common/workspaceFeedback';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  App,
  Button,
  Card,
  Checkbox,
  Col,
  Divider,
  InputNumber,
  Row,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tabs,
  Tag,
  TimePicker,
  Typography,
} from 'antd';
import moment from 'moment';
import { CalendarDays, Clock, DoorOpen, FileCheck, History, Receipt, RefreshCw, Save, ShieldCheck, Utensils } from 'lucide-react';
import { adminAPI, workflowAPI } from '../../services/api';
import WorkspacePageHeader from '../common/WorkspacePageHeader';
import WorkflowNotice from '../workflow/WorkflowNotice';
import {
  DEFAULT_WORKFLOW_SETTINGS,
  LEAVE_TYPES,
  REDUCTION_CATEGORY_KEYS,
  normalizeWorkflowSettings,
} from '../../../../shared/workflowSettings.js';

const { Text, Title } = Typography;

const sequenceOptions = [
  { value: 'parallel', label: 'Parallel (Parent and Tutor in any order)' },
  { value: 'parent_then_tutor', label: 'Sequential: Parent first, then Tutor' },
  { value: 'tutor_then_parent', label: 'Sequential: Tutor first, then Parent' },
];

const leaveTypeOptions = LEAVE_TYPES.map(value => ({
  value,
  label: value.charAt(0).toUpperCase() + value.slice(1),
}));

const reductionCategoryOptions = [
  { value: 'medical', label: 'Medical leave' },
  { value: 'od', label: 'OD (NSS/NCC/Event)' },
  { value: 'internship', label: 'Internship' },
  { value: 'study_holiday', label: 'Study holiday' },
];

function CardHeading({ icon: Icon, text }) {
  return (
    <span className="flex items-center gap-2.5">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
        <Icon size={17} />
      </span>
      <span className="font-semibold text-slate-800">{text}</span>
    </span>
  );
}

function TabLabel({ icon: Icon, text }) {
  return <span className="inline-flex items-center gap-2"><Icon size={16} />{text}</span>;
}

// The whole row toggles the switch, so admins don't have to aim for the small control.
function SettingSwitchRow({ title, description, checked, onChange }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 rounded-lg px-2 -mx-2 py-3 border-b border-slate-100 last:border-b-0 transition-colors hover:bg-slate-50">
      <div className="min-w-0">
        <Text strong className="block text-slate-800">{title}</Text>
        {description && <Text type="secondary" className="block text-xs leading-5 mt-0.5">{description}</Text>}
      </div>
      <Switch className="mt-0.5 shrink-0" checked={Boolean(checked)} onChange={onChange} />
    </label>
  );
}

export default function WorkflowSettings() {
  const { modal, notification } = useWorkspaceFeedback();
  const [hostels, setHostels] = useState([]);
  const [selectedHostelId, setSelectedHostelId] = useState(null);
  const [loadedHostelId, setLoadedHostelId] = useState(null);
  const [config, setConfig] = useState(() => normalizeWorkflowSettings(DEFAULT_WORKFLOW_SETTINGS));
  const [savedConfig, setSavedConfig] = useState(config);
  const [revision, setRevision] = useState(0);
  const [history, setHistory] = useState([]);
  const [loadingHostels, setLoadingHostels] = useState(true);
  const [loadingSettings, setLoadingSettings] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const loadSequence = useRef(0);
  const savingRef = useRef(false);

  useEffect(() => {
    let active = true;
    setLoadingHostels(true);
    adminAPI.getHostels()
      .then(res => {
        if (!active) return;
        const list = res.data?.data || [];
        setHostels(list);
        if (list.length) setSelectedHostelId(prev => prev || list[0].id);
      })
      .catch(err => {
        if (active) setError(err.message || 'Could not load hostels.');
      })
      .finally(() => {
        if (active) setLoadingHostels(false);
      });
    return () => { active = false; };
  }, []);

  const loadSettings = useCallback(async (hostelId) => {
    if (!hostelId || savingRef.current) return;
    const sequence = ++loadSequence.current;
    setLoadedHostelId(null);
    setLoadingSettings(true);
    setError('');
    try {
      const [settingsRes, historyRes] = await Promise.all([
        workflowAPI.getHostelSettings(hostelId),
        workflowAPI.getHostelSettingsHistory(hostelId),
      ]);
      if (sequence !== loadSequence.current) return;
      const data = settingsRes.data?.data;
      if (String(data?.hostel_id) !== String(hostelId) || !data?.configuration) {
        throw new Error('Could not verify the hostel for these workflow settings.');
      }
      const loaded = normalizeWorkflowSettings(data?.configuration);
      setConfig(loaded);
      setSavedConfig(loaded);
      setRevision(Number(data?.revision || 0));
      setHistory(historyRes.data?.data || []);
      setLoadedHostelId(hostelId);
    } catch (err) {
      if (sequence === loadSequence.current) setError(err.message || 'Unable to load workflow settings.');
    } finally {
      if (sequence === loadSequence.current) setLoadingSettings(false);
    }
  }, []);

  useEffect(() => {
    if (selectedHostelId) loadSettings(selectedHostelId);
    return () => { loadSequence.current++; };
  }, [selectedHostelId, loadSettings]);

  const ready = selectedHostelId !== null && selectedHostelId === loadedHostelId && !loadingSettings;
  const dirty = ready && JSON.stringify(config) !== JSON.stringify(savedConfig);

  const updateSection = (section, patch) => {
    if (!ready || savingRef.current) return;
    setConfig(prev => ({
      ...prev,
      [section]: { ...prev[section], ...patch },
    }));
  };

  const handleSave = async () => {
    if (!ready || !dirty || savingRef.current) return;
    const hostelId = loadedHostelId;
    const sequence = loadSequence.current;
    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      const res = await workflowAPI.updateHostelSettings(hostelId, {
        configuration: config,
        revision,
      });
      if (sequence !== loadSequence.current) return;
      const saved = res.data?.data;
      if (String(saved?.hostel_id) !== String(hostelId) || !saved?.configuration) {
        setLoadedHostelId(null);
        throw new Error('Reload this hostel to confirm which settings were saved.');
      }
      const next = normalizeWorkflowSettings(saved?.configuration);
      setConfig(next);
      setSavedConfig(next);
      setRevision(Number(saved?.revision || revision + 1));
      notification.success({ title: res.data?.message || 'Workflow settings saved.' });
      try {
        const historyRes = await workflowAPI.getHostelSettingsHistory(hostelId);
        if (sequence === loadSequence.current) setHistory(historyRes.data?.data || []);
      } catch {
        if (sequence === loadSequence.current) setError('Settings were saved. Reload to refresh the change history.');
      }
    } catch (err) {
      if (sequence !== loadSequence.current) return;
      const msg = err.response?.data?.message || err.message || 'Could not save workflow settings.';
      setError(msg);

    } finally {
      savingRef.current = false;
      if (sequence === loadSequence.current) setSaving(false);
    }
  };

  // Switching hostel reloads settings, so ask before throwing away unsaved edits.
  const changeHostel = (nextId) => {
    if (nextId === selectedHostelId || savingRef.current) return;
    const selectHostel = () => {
      if (savingRef.current) return;
      loadSequence.current++;
      setLoadedHostelId(null);
      setSelectedHostelId(nextId);
    };
    if (!dirty) { selectHostel(); return; }
    const currentName = hostels.find(h => h.id === selectedHostelId)?.name || 'this hostel';
    modal.confirm({
      title: 'Discard unsaved changes?',
      content: `You have unsaved workflow changes for ${currentName}. Switching hostel will discard them.`,
      okText: 'Discard and switch',
      okButtonProps: { danger: true },
      cancelText: 'Keep editing',
      onOk: selectHostel,
    });
  };
  const o = config.outpass;
  const l = config.leave;
  const r = config.reduction;

  return (
    <section className="module-page p-6" aria-labelledby="workflow-settings-title">
      <WorkspacePageHeader
        id="workflow-settings-title"
        title="Workflow Settings"
        description="Configure per-hostel approval chains, Tutor and Parent gates, curfew rules, and mess reduction policies."
      >
        <Space wrap>
          <Select
            aria-label="Select hostel"
            style={{ minWidth: 230 }}
            loading={loadingHostels}
            disabled={saving}
            value={selectedHostelId}
            onChange={changeHostel}
            options={hostels.map(h => ({ value: h.id, label: h.name }))}
          />
          <Button icon={<RefreshCw size={15} />} onClick={() => loadSettings(selectedHostelId)} disabled={!selectedHostelId || loadingSettings || saving}>
            Reload
          </Button>
          <Button type="primary" icon={<Save size={15} />} loading={saving} disabled={!dirty || saving} onClick={handleSave}>
            Save Settings
          </Button>
          {ready && revision > 0 && <Tag className="m-0" color="default">Revision v{revision}</Tag>}
        </Space>
      </WorkspacePageHeader>

      {error && <div className="mb-4"><WorkflowNotice type="error" title={error} /></div>}

      <Spin spinning={loadingSettings || loadingHostels}>
        <div hidden={!ready}>
        <Tabs
          defaultActiveKey="outpass"
          items={[
            {
              key: 'outpass',
              label: <TabLabel icon={DoorOpen} text="Gate Pass" />,
              children: (
                <Row gutter={[16, 16]}>
                  <Col xs={24} lg={12}>
                    <Card title={<CardHeading icon={ShieldCheck} text="Approvals & Escalation" />} className="rounded-surface h-full">
                      <SettingSwitchRow
                        title="Require Parent Consent"
                        description="Linked parent must approve before Warden finalizes or Security scans exit QR."
                        checked={o.require_parent_approval}
                        onChange={val => updateSection('outpass', { require_parent_approval: val })}
                      />
                      <SettingSwitchRow
                        title="Require Tutor Approval"
                        description="Assigned IMS tutor approves via Tutor Portal or one-click signed email link."
                        checked={o.require_tutor_approval}
                        onChange={val => updateSection('outpass', { require_tutor_approval: val })}
                      />
                      {o.require_tutor_approval && (
                        <div className="my-2 pl-4 pr-3 py-3 border-l-2 border-blue-200 bg-slate-50 rounded-r-lg">
                          <Text strong className="block mb-1">Require Tutor Only Above Duration (Hours)</Text>
                          <Text type="secondary" className="block text-xs mb-2">0 means Tutor approval is required for every outpass.</Text>
                          <InputNumber className="w-full"
                            min={0}
                            max={720}
                            value={o.tutor_required_only_above_hours}
                            onChange={val => updateSection('outpass', { tutor_required_only_above_hours: val ?? 0 })}
                          />
                        </div>
                      )}
                      {o.require_parent_approval && o.require_tutor_approval && (
                        <div className="my-2 pl-4 pr-3 py-3 border-l-2 border-blue-200 bg-slate-50 rounded-r-lg">
                          <Text strong className="block mb-1">Approval Sequence</Text>
                          <Select
                            className="w-full"
                            value={o.approval_sequence}
                            options={sequenceOptions}
                            onChange={val => updateSection('outpass', { approval_sequence: val })}
                          />
                        </div>
                      )}
                      <SettingSwitchRow
                        title="Allow Warden Emergency Override"
                        description="Warden can override pending Parent/Tutor consent with a mandatory 10+ char reason and instant alert."
                        checked={o.allow_warden_override}
                        onChange={val => updateSection('outpass', { allow_warden_override: val })}
                      />
                      <SettingSwitchRow
                        title="Notify Parent on Submission"
                        checked={o.notify_parent_on_submit}
                        onChange={val => updateSection('outpass', { notify_parent_on_submit: val })}
                      />
                      <SettingSwitchRow
                        title="Notify Parent on Gate Exit/Return Scan"
                        checked={o.notify_parent_on_gate_scan}
                        onChange={val => updateSection('outpass', { notify_parent_on_gate_scan: val })}
                      />
                    </Card>
                  </Col>
                  <Col xs={24} lg={12}>
                    <Card title={<CardHeading icon={Clock} text="Gate Timing, Curfew & Guardrails" />} className="rounded-surface h-full">
                      <SettingSwitchRow
                        title="Enforce Hostel Curfew Window"
                        description="Restrict planned exit hours and same-day return deadline."
                        checked={o.curfew_enabled}
                        onChange={val => updateSection('outpass', { curfew_enabled: val })}
                      />
                      {o.curfew_enabled && (
                        <div className="my-2 pl-4 pr-3 py-3 border-l-2 border-blue-200 bg-slate-50 rounded-r-lg grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div>
                            <Text className="text-xs block mb-1">Exit From</Text>
                            <TimePicker className="w-full"
                              format="HH:mm"
                              allowClear={false}
                              value={moment(o.allowed_exit_from, 'HH:mm')}
                              onChange={t => t && updateSection('outpass', { allowed_exit_from: t.format('HH:mm') })}
                            />
                          </div>
                          <div>
                            <Text className="text-xs block mb-1">Exit Until</Text>
                            <TimePicker className="w-full"
                              format="HH:mm"
                              allowClear={false}
                              value={moment(o.allowed_exit_to, 'HH:mm')}
                              onChange={t => t && updateSection('outpass', { allowed_exit_to: t.format('HH:mm') })}
                            />
                          </div>
                          <div>
                            <Text className="text-xs block mb-1">Curfew Return</Text>
                            <TimePicker className="w-full"
                              format="HH:mm"
                              allowClear={false}
                              value={moment(o.curfew_return_by, 'HH:mm')}
                              onChange={t => t && updateSection('outpass', { curfew_return_by: t.format('HH:mm') })}
                            />
                          </div>
                        </div>
                      )}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 py-4 border-b border-slate-100">
                        <div>
                          <Text strong className="block text-xs mb-1">Max Duration (Hours, 0 = unlimited)</Text>
                          <InputNumber className="w-full" min={0} max={720} value={o.max_duration_hours} onChange={val => updateSection('outpass', { max_duration_hours: val ?? 0 })} />
                        </div>
                        <div>
                          <Text strong className="block text-xs mb-1">Min Advance Notice (Hours)</Text>
                          <InputNumber className="w-full" min={0} max={168} value={o.min_advance_hours} onChange={val => updateSection('outpass', { min_advance_hours: val ?? 0 })} />
                        </div>
                        <div>
                          <Text strong className="block text-xs mb-1">Reveal QR Before Exit (Hours, 0 = immediate)</Text>
                          <InputNumber className="w-full" min={0} max={168} value={o.qr_reveal_hours_before} onChange={val => updateSection('outpass', { qr_reveal_hours_before: val ?? 0 })} />
                        </div>
                        <div>
                          <Text strong className="block text-xs mb-1">Late Return Grace (Minutes)</Text>
                          <InputNumber className="w-full" min={0} max={1440} value={o.late_return_grace_minutes} onChange={val => updateSection('outpass', { late_return_grace_minutes: val ?? 0 })} />
                        </div>
                        <div>
                          <Text strong className="block text-xs mb-1">Auto-Expire After Return By (Hours)</Text>
                          <InputNumber className="w-full" min={1} max={720} value={o.auto_expire_hours_after_to} onChange={val => updateSection('outpass', { auto_expire_hours_after_to: val ?? 24 })} />
                        </div>
                        <div>
                          <Text strong className="block text-xs mb-1">Monthly Pass Limit (0 = unlimited)</Text>
                          <InputNumber className="w-full" min={0} max={100} value={o.max_monthly_passes} onChange={val => updateSection('outpass', { max_monthly_passes: val ?? 0 })} />
                        </div>
                      </div>
                      <SettingSwitchRow
                        title="Block Suspended Students"
                        description="Prevent residents with an active hostel suspension from requesting gate passes."
                        checked={o.block_if_suspended}
                        onChange={val => updateSection('outpass', { block_if_suspended: val })}
                      />
                      <SettingSwitchRow
                        title="Block After Unresolved Late Return"
                        description="Require warden clearance if the student's latest pass ended as late return."
                        checked={o.block_if_pending_late_return}
                        onChange={val => updateSection('outpass', { block_if_pending_late_return: val })}
                      />
                    </Card>
                  </Col>
                </Row>
              ),
            },
            {
              key: 'leave',
              label: <TabLabel icon={CalendarDays} text="Leave Requests" />,
              children: (
                <Row gutter={[16, 16]}>
                  <Col xs={24} lg={12}>
                    <Card title={<CardHeading icon={ShieldCheck} text="Leave Approval Stages" />} className="rounded-surface h-full">
                      <SettingSwitchRow
                        title="Require Parent Consent"
                        description="Leave enters pending_parent until linked parent approves or declines."
                        checked={l.require_parent_approval}
                        onChange={val => updateSection('leave', { require_parent_approval: val })}
                      />
                      <SettingSwitchRow
                        title="Require Tutor Approval"
                        description="Leave enters pending_tutor and emails the assigned IMS tutor."
                        checked={l.require_tutor_approval}
                        onChange={val => updateSection('leave', { require_tutor_approval: val })}
                      />
                      {l.require_tutor_approval && (
                        <div className="my-2 pl-4 pr-3 py-3 border-l-2 border-blue-200 bg-slate-50 rounded-r-lg space-y-3">
                          <div>
                            <Text strong className="block text-xs mb-1">Leave Types Requiring Tutor Approval</Text>
                            <Checkbox.Group
                              options={leaveTypeOptions}
                              value={l.tutor_required_types}
                              onChange={vals => updateSection('leave', { tutor_required_types: vals })}
                            />
                          </div>
                          <div>
                            <Text strong className="block text-xs mb-1">Only Above Duration (Days, 0 = all)</Text>
                            <InputNumber className="w-full" min={0} max={366} value={l.tutor_required_only_above_days} onChange={val => updateSection('leave', { tutor_required_only_above_days: val ?? 0 })} />
                          </div>
                        </div>
                      )}
                      {l.require_parent_approval && l.require_tutor_approval && (
                        <div className="my-2 pl-4 pr-3 py-3 border-l-2 border-blue-200 bg-slate-50 rounded-r-lg">
                          <Text strong className="block mb-1">Approval Sequence</Text>
                          <Select
                            className="w-full"
                            value={l.approval_sequence}
                            options={sequenceOptions}
                            onChange={val => updateSection('leave', { approval_sequence: val })}
                          />
                        </div>
                      )}
                      <SettingSwitchRow
                        title="Allow Warden Override"
                        description="Warden can finalize pending_parent / pending_tutor leaves in emergencies with a reason."
                        checked={l.allow_warden_override}
                        onChange={val => updateSection('leave', { allow_warden_override: val })}
                      />
                    </Card>
                  </Col>
                  <Col xs={24} lg={12}>
                    <Card title={<CardHeading icon={FileCheck} text="Leave Rules & Gate Pass Automation" />} className="rounded-surface h-full">
                      <SettingSwitchRow
                        title="Auto-Create Gate Pass on Leave Approval"
                        description="Automatically issues an approved QR Gate Pass when a Leave is approved (if no active pass exists)."
                        checked={l.auto_create_outpass_on_approve}
                        onChange={val => updateSection('leave', { auto_create_outpass_on_approve: val })}
                      />
                      <SettingSwitchRow
                        title="Block Suspended Students"
                        checked={l.block_if_suspended}
                        onChange={val => updateSection('leave', { block_if_suspended: val })}
                      />
                      <div className="py-3 border-b border-slate-100 space-y-3">
                        <div>
                          <Text strong className="block text-xs mb-1">Require Supporting Document for Leave Types</Text>
                          <Checkbox.Group
                            options={leaveTypeOptions}
                            value={l.require_document_types}
                            onChange={vals => updateSection('leave', { require_document_types: vals })}
                          />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <Text strong className="block text-xs mb-1">Require Document Above (Days, 0 = off)</Text>
                            <InputNumber className="w-full" min={0} max={366} value={l.require_document_above_days} onChange={val => updateSection('leave', { require_document_above_days: val ?? 0 })} />
                          </div>
                          <div>
                            <Text strong className="block text-xs mb-1">Max Backdate Days</Text>
                            <InputNumber className="w-full" min={0} max={366} value={l.max_backdate_days} onChange={val => updateSection('leave', { max_backdate_days: val ?? 7 })} />
                          </div>
                        </div>
                      </div>
                      <SettingSwitchRow
                        title="Notify Parent on Submission"
                        checked={l.notify_parent_on_submit}
                        onChange={val => updateSection('leave', { notify_parent_on_submit: val })}
                      />
                      <SettingSwitchRow
                        title="Notify Parent on Final Decision"
                        checked={l.notify_parent_on_decision}
                        onChange={val => updateSection('leave', { notify_parent_on_decision: val })}
                      />
                    </Card>
                  </Col>
                </Row>
              ),
            },
            {
              key: 'reduction',
              label: <TabLabel icon={Utensils} text="Mess Reductions" />,
              children: (
                <Row gutter={[16, 16]}>
                  <Col xs={24} lg={12}>
                    <Card title={<CardHeading icon={ShieldCheck} text="Pre-Approval & Staff Sign-off" />} className="rounded-surface h-full">
                      <SettingSwitchRow
                        title="Require Parent Consent"
                        checked={r.require_parent_approval}
                        onChange={val => updateSection('reduction', { require_parent_approval: val })}
                      />
                      {r.require_parent_approval && (
                        <div className="my-2 pl-4 pr-3 py-3 border-l-2 border-blue-200 bg-slate-50 rounded-r-lg">
                          <Text strong className="block text-xs mb-1">Categories Requiring Parent Consent</Text>
                          <Checkbox.Group
                            options={reductionCategoryOptions}
                            value={r.parent_required_categories}
                            onChange={vals => updateSection('reduction', { parent_required_categories: vals })}
                          />
                        </div>
                      )}
                      <SettingSwitchRow
                        title="Require Tutor Approval"
                        description="Digital tutor approval in addition to uploaded supporting letter."
                        checked={r.require_tutor_approval}
                        onChange={val => updateSection('reduction', { require_tutor_approval: val })}
                      />
                      {r.require_tutor_approval && (
                        <div className="my-2 pl-4 pr-3 py-3 border-l-2 border-blue-200 bg-slate-50 rounded-r-lg">
                          <Text strong className="block text-xs mb-1">Categories Requiring Tutor Approval</Text>
                          <Checkbox.Group
                            options={reductionCategoryOptions}
                            value={r.tutor_required_categories}
                            onChange={vals => updateSection('reduction', { tutor_required_categories: vals })}
                          />
                        </div>
                      )}
                      {r.require_parent_approval && r.require_tutor_approval && (
                        <div className="my-2 pl-4 pr-3 py-3 border-l-2 border-blue-200 bg-slate-50 rounded-r-lg">
                          <Text strong className="block mb-1">Pre-Approval Sequence</Text>
                          <Select
                            className="w-full"
                            value={r.approval_sequence}
                            options={sequenceOptions}
                            onChange={val => updateSection('reduction', { approval_sequence: val })}
                          />
                        </div>
                      )}
                      <div className="py-3 border-b border-slate-100">
                        <Text strong className="block mb-1">Staff Approval Authority</Text>
                        <Select
                          className="w-full"
                          value={r.staff_approval_mode}
                          options={[
                            { value: 'warden_or_admin', label: 'Warden OR Admin can finalize (Default)' },
                            { value: 'warden_then_admin', label: 'Two-tier: Warden verifies first, Admin finalizes' },
                          ]}
                          onChange={val => updateSection('reduction', { staff_approval_mode: val })}
                        />
                      </div>
                      <SettingSwitchRow
                        title="Allow Staff Override"
                        checked={r.allow_staff_override}
                        onChange={val => updateSection('reduction', { allow_staff_override: val })}
                      />
                    </Card>
                  </Col>
                  <Col xs={24} lg={12}>
                    <Card title={<CardHeading icon={Receipt} text="Eligibility & Billing Cutoff Rules" />} className="rounded-surface h-full">
                      <div className="grid grid-cols-1 gap-4 py-2">
                        <div>
                          <Text strong className="block text-xs mb-1">Minimum Consecutive Days</Text>
                          <InputNumber className="w-full" min={1} max={366} value={r.min_consecutive_days} onChange={val => updateSection('reduction', { min_consecutive_days: val ?? 1 })} />
                        </div>
                        <div>
                          <Text strong className="block text-xs mb-1">Maximum Reduction Days per Month (0 = unlimited)</Text>
                          <InputNumber className="w-full" min={0} max={31} value={r.max_days_per_month} onChange={val => updateSection('reduction', { max_days_per_month: val ?? 0 })} />
                        </div>
                        <div>
                          <Text strong className="block text-xs mb-1">Submission Cutoff Days Before Month End (0 = no cutoff)</Text>
                          <InputNumber className="w-full" min={0} max={31} value={r.billing_cutoff_days_before_month_end} onChange={val => updateSection('reduction', { billing_cutoff_days_before_month_end: val ?? 0 })} />
                        </div>
                      </div>
                      <Divider />
                      <SettingSwitchRow
                        title="Notify Parent on Submission"
                        checked={r.notify_parent_on_submit}
                        onChange={val => updateSection('reduction', { notify_parent_on_submit: val })}
                      />
                      <SettingSwitchRow
                        title="Notify Parent on Decision"
                        checked={r.notify_parent_on_decision}
                        onChange={val => updateSection('reduction', { notify_parent_on_decision: val })}
                      />
                    </Card>
                  </Col>
                </Row>
              ),
            },
            {
              key: 'history',
              label: <TabLabel icon={History} text={`Change Log (${history.length})`} />,
              children: (
                <Card className="rounded-surface">
                  <Table
                    rowKey="id"
                    dataSource={history}
                    pagination={{ pageSize: 8 }}
                    columns={[
                      { title: 'Revision', dataIndex: 'revision', width: 90, render: v => <Tag color="blue">v{v}</Tag> },
                      { title: 'Updated By', dataIndex: 'actor_name' },
                      { title: 'Timestamp', dataIndex: 'createdAt', render: v => moment(v).format('DD MMM YYYY, h:mm A') },
                      {
                        title: 'Key Gates',
                        key: 'summary',
                        render: (_, row) => {
                          const c = row.configuration || {};
                          return (
                            <Space wrap size={[4, 4]}>
                              {c.outpass?.require_parent_approval && <Tag color="purple">Outpass: Parent</Tag>}
                              {c.outpass?.require_tutor_approval && <Tag color="cyan">Outpass: Tutor</Tag>}
                              {c.leave?.require_parent_approval && <Tag color="purple">Leave: Parent</Tag>}
                              {c.leave?.require_tutor_approval && <Tag color="cyan">Leave: Tutor</Tag>}
                              {c.reduction?.require_parent_approval && <Tag color="purple">Reduction: Parent</Tag>}
                              {c.reduction?.require_tutor_approval && <Tag color="cyan">Reduction: Tutor</Tag>}
                              {c.reduction?.staff_approval_mode === 'warden_then_admin' && <Tag color="gold">Reduction: 2-tier</Tag>}
                            </Space>
                          );
                        },
                      },
                    ]}
                  />
                </Card>
              ),
            },
          ]}
        />
        </div>
      </Spin>

      {dirty && (
        <div role="status" className="sticky bottom-4 z-10 mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-white px-4 py-3 shadow-lg">
          <span className="flex items-center gap-2 text-sm font-medium text-slate-700">
            <span className="h-2 w-2 rounded-full bg-amber-500" />
            You have unsaved changes for this hostel.
          </span>
          <Space>
            <Button onClick={() => setConfig(savedConfig)} disabled={saving}>Discard</Button>
            <Button type="primary" icon={<Save size={15} />} loading={saving} onClick={handleSave}>Save Settings</Button>
          </Space>
        </div>
      )}
    </section>
  );
}
