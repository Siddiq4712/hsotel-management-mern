import { validateHostelExitPolicy } from './hostelExitPolicy.js';

export const WORKFLOW_MODULES = ['outpass', 'leave', 'reduction'];
export const APPROVAL_SEQUENCES = ['parallel', 'parent_then_tutor', 'tutor_then_parent'];
export const REDUCTION_STAFF_MODES = ['warden_or_admin', 'warden_then_admin'];
export const LEAVE_TYPES = ['casual', 'sick', 'emergency', 'vacation', 'other'];
export const REDUCTION_CATEGORY_KEYS = ['medical', 'od', 'internship', 'study_holiday'];

export const PENDING_LEAVE_STATUSES = ['pending', 'pending_parent', 'pending_tutor', 'pending_warden'];

export const DEFAULT_WORKFLOW_SETTINGS = {
  outpass: {
    require_parent_approval: false,
    require_tutor_approval: false,
    tutor_required_only_above_hours: 0,
    approval_sequence: 'parallel',
    allow_warden_override: false,
    curfew_enabled: false,
    allowed_exit_from: '06:00',
    allowed_exit_to: '20:00',
    curfew_return_by: '21:00',
    max_duration_hours: 0,
    min_advance_hours: 0,
    qr_reveal_hours_before: 0,
    late_return_grace_minutes: 0,
    auto_expire_hours_after_to: 24,
    block_if_suspended: true,
    block_if_pending_late_return: false,
    max_monthly_passes: 0,
    notify_parent_on_submit: true,
    notify_parent_on_gate_scan: true,
  },
  leave: {
    require_parent_approval: false,
    require_tutor_approval: false,
    tutor_required_types: ['casual', 'sick', 'vacation', 'other'],
    tutor_required_only_above_days: 0,
    approval_sequence: 'parallel',
    allow_warden_override: false,
    require_document_types: [],
    require_document_above_days: 0,
    max_backdate_days: 7,
    auto_create_outpass_on_approve: false,
    block_if_suspended: false,
    notify_parent_on_submit: true,
    notify_parent_on_decision: true,
  },
  reduction: {
    require_parent_approval: false,
    parent_required_categories: ['medical', 'od', 'internship', 'study_holiday'],
    require_tutor_approval: false,
    tutor_required_categories: ['od', 'internship', 'study_holiday'],
    approval_sequence: 'parallel',
    staff_approval_mode: 'warden_or_admin',
    allow_staff_override: false,
    min_consecutive_days: 1,
    max_days_per_month: 0,
    billing_cutoff_days_before_month_end: 0,
    notify_parent_on_submit: true,
    notify_parent_on_decision: true,
  },
};

const timePattern = /^([01]\d|2[0-3]):([0-5]\d)$/;

function bool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

function intInRange(value, fallback, min, max, label) {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new Error(`${label} must be an integer between ${min} and ${max}.`);
  }
  return num;
}

function stringList(value, allowed, fallback, label) {
  if (value === undefined || value === null) return [...fallback];
  if (!Array.isArray(value)) throw new Error(`${label} must be a list.`);
  const normalized = [...new Set(value.map(v => String(v).trim()).filter(Boolean))];
  if (normalized.some(item => !allowed.includes(item))) {
    throw new Error(`${label} contains an unsupported option.`);
  }
  return normalized;
}

function timeString(value, fallback, label) {
  if (value === undefined || value === null || value === '') return fallback;
  const text = String(value).trim();
  if (!timePattern.test(text)) throw new Error(`${label} must be in HH:mm format.`);
  return text;
}

function enumValue(value, allowed, fallback, label) {
  if (value === undefined || value === null || value === '') return fallback;
  const text = String(value).trim();
  if (!allowed.includes(text)) throw new Error(`${label} is invalid.`);
  return text;
}

export function normalizeWorkflowSettings(raw = {}, legacyParentApproval = false) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const outpassSource = source.outpass && typeof source.outpass === 'object' ? source.outpass : {};
  const leaveSource = source.leave && typeof source.leave === 'object' ? source.leave : {};
  const reductionSource = source.reduction && typeof source.reduction === 'object' ? source.reduction : {};

  return {
    ...(source.hostel_exit ? { hostel_exit: source.hostel_exit } : {}),
    outpass: {
      ...DEFAULT_WORKFLOW_SETTINGS.outpass,
      ...outpassSource,
      require_parent_approval: typeof outpassSource.require_parent_approval === 'boolean'
        ? outpassSource.require_parent_approval
        : Boolean(legacyParentApproval),
    },
    leave: {
      ...DEFAULT_WORKFLOW_SETTINGS.leave,
      ...leaveSource,
      tutor_required_types: Array.isArray(leaveSource.tutor_required_types)
        ? leaveSource.tutor_required_types
        : [...DEFAULT_WORKFLOW_SETTINGS.leave.tutor_required_types],
      require_document_types: Array.isArray(leaveSource.require_document_types)
        ? leaveSource.require_document_types
        : [...DEFAULT_WORKFLOW_SETTINGS.leave.require_document_types],
    },
    reduction: {
      ...DEFAULT_WORKFLOW_SETTINGS.reduction,
      ...reductionSource,
      parent_required_categories: Array.isArray(reductionSource.parent_required_categories)
        ? reductionSource.parent_required_categories
        : [...DEFAULT_WORKFLOW_SETTINGS.reduction.parent_required_categories],
      tutor_required_categories: Array.isArray(reductionSource.tutor_required_categories)
        ? reductionSource.tutor_required_categories
        : [...DEFAULT_WORKFLOW_SETTINGS.reduction.tutor_required_categories],
    },
  };
}

export function validateWorkflowSettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Workflow configuration must be an object.');
  }
  const normalized = normalizeWorkflowSettings(input);
  const o = normalized.outpass;
  const l = normalized.leave;
  const r = normalized.reduction;

  return {
    ...(normalized.hostel_exit ? { hostel_exit: validateHostelExitPolicies(normalized.hostel_exit) } : {}),
    outpass: {
      require_parent_approval: bool(o.require_parent_approval, false),
      require_tutor_approval: bool(o.require_tutor_approval, false),
      tutor_required_only_above_hours: intInRange(o.tutor_required_only_above_hours, 0, 0, 720, 'Outpass tutor hour threshold'),
      approval_sequence: enumValue(o.approval_sequence, APPROVAL_SEQUENCES, 'parallel', 'Outpass approval sequence'),
      allow_warden_override: bool(o.allow_warden_override, false),
      curfew_enabled: bool(o.curfew_enabled, false),
      allowed_exit_from: timeString(o.allowed_exit_from, '06:00', 'Allowed exit start time'),
      allowed_exit_to: timeString(o.allowed_exit_to, '20:00', 'Allowed exit end time'),
      curfew_return_by: timeString(o.curfew_return_by, '21:00', 'Curfew return time'),
      max_duration_hours: intInRange(o.max_duration_hours, 0, 0, 720, 'Maximum outpass duration hours'),
      min_advance_hours: intInRange(o.min_advance_hours, 0, 0, 168, 'Minimum advance notice hours'),
      qr_reveal_hours_before: intInRange(o.qr_reveal_hours_before, 0, 0, 168, 'QR reveal window hours'),
      late_return_grace_minutes: intInRange(o.late_return_grace_minutes, 0, 0, 1440, 'Late return grace minutes'),
      auto_expire_hours_after_to: intInRange(o.auto_expire_hours_after_to, 24, 1, 720, 'Outpass auto-expiry hours'),
      block_if_suspended: bool(o.block_if_suspended, true),
      block_if_pending_late_return: bool(o.block_if_pending_late_return, false),
      max_monthly_passes: intInRange(o.max_monthly_passes, 0, 0, 100, 'Monthly outpass cap'),
      notify_parent_on_submit: bool(o.notify_parent_on_submit, true),
      notify_parent_on_gate_scan: bool(o.notify_parent_on_gate_scan, true),
    },
    leave: {
      require_parent_approval: bool(l.require_parent_approval, false),
      require_tutor_approval: bool(l.require_tutor_approval, false),
      tutor_required_types: stringList(l.tutor_required_types, LEAVE_TYPES, DEFAULT_WORKFLOW_SETTINGS.leave.tutor_required_types, 'Leave tutor required types'),
      tutor_required_only_above_days: intInRange(l.tutor_required_only_above_days, 0, 0, 366, 'Leave tutor day threshold'),
      approval_sequence: enumValue(l.approval_sequence, APPROVAL_SEQUENCES, 'parallel', 'Leave approval sequence'),
      allow_warden_override: bool(l.allow_warden_override, false),
      require_document_types: stringList(l.require_document_types, LEAVE_TYPES, [], 'Leave document required types'),
      require_document_above_days: intInRange(l.require_document_above_days, 0, 0, 366, 'Leave document day threshold'),
      max_backdate_days: intInRange(l.max_backdate_days, 7, 0, 366, 'Maximum leave backdate days'),
      auto_create_outpass_on_approve: bool(l.auto_create_outpass_on_approve, false),
      block_if_suspended: bool(l.block_if_suspended, false),
      notify_parent_on_submit: bool(l.notify_parent_on_submit, true),
      notify_parent_on_decision: bool(l.notify_parent_on_decision, true),
    },
    reduction: {
      require_parent_approval: bool(r.require_parent_approval, false),
      parent_required_categories: stringList(r.parent_required_categories, REDUCTION_CATEGORY_KEYS, DEFAULT_WORKFLOW_SETTINGS.reduction.parent_required_categories, 'Reduction parent categories'),
      require_tutor_approval: bool(r.require_tutor_approval, false),
      tutor_required_categories: stringList(r.tutor_required_categories, REDUCTION_CATEGORY_KEYS, DEFAULT_WORKFLOW_SETTINGS.reduction.tutor_required_categories, 'Reduction tutor categories'),
      approval_sequence: enumValue(r.approval_sequence, APPROVAL_SEQUENCES, 'parallel', 'Reduction approval sequence'),
      staff_approval_mode: enumValue(r.staff_approval_mode, REDUCTION_STAFF_MODES, 'warden_or_admin', 'Reduction staff approval mode'),
      allow_staff_override: bool(r.allow_staff_override, false),
      min_consecutive_days: intInRange(r.min_consecutive_days, 1, 1, 366, 'Minimum consecutive reduction days'),
      max_days_per_month: intInRange(r.max_days_per_month, 0, 0, 31, 'Monthly reduction day cap'),
      billing_cutoff_days_before_month_end: intInRange(r.billing_cutoff_days_before_month_end, 0, 0, 31, 'Reduction billing cutoff days'),
      notify_parent_on_submit: bool(r.notify_parent_on_submit, true),
      notify_parent_on_decision: bool(r.notify_parent_on_decision, true),
    },
  };
}

function validateHostelExitPolicies(policies) {
  if (typeof policies !== 'object' || Array.isArray(policies)) throw new Error('Invalid hostel exit policy collection.');
  return Object.fromEntries(Object.entries(policies).map(([scope, entry]) => {
    if (!['hostel', 'nec', 'lapc'].includes(scope) || !entry?.reason?.trim?.() || entry.reason.length > 500) {
      throw new Error('Choose a valid policy scope and enter a reason of up to 500 characters.');
    }
    return [scope, { ...(entry.lastGatePolicy ? {lastGatePolicy:entry.lastGatePolicy}:{}), ...(entry.operation ? {operation:entry.operation}:{}), policy: validateHostelExitPolicy(entry.policy), reason: entry.reason.trim() }];
  }));
}

export function requiredPreApprovals(settings, module, context = {}) {
  if (context.residentType === 'staff') {
    return { parent: false, tutor: false };
  }
  const normalized = normalizeWorkflowSettings(settings);
  if (module === 'outpass') {
    const cfg = normalized.outpass;
    const hours = Number(context.durationHours || 0);
    return {
      parent: Boolean(cfg.require_parent_approval),
      tutor: Boolean(cfg.require_tutor_approval) && (cfg.tutor_required_only_above_hours === 0 || hours > cfg.tutor_required_only_above_hours),
    };
  }
  if (module === 'leave') {
    const cfg = normalized.leave;
    const days = Number(context.durationDays || 0);
    const typeMatch = !cfg.tutor_required_types.length || cfg.tutor_required_types.includes(context.leaveType);
    return {
      parent: Boolean(cfg.require_parent_approval),
      tutor: Boolean(cfg.require_tutor_approval) && typeMatch && (cfg.tutor_required_only_above_days === 0 || days > cfg.tutor_required_only_above_days),
    };
  }
  if (module === 'reduction') {
    const cfg = normalized.reduction;
    const parentCategoryMatch = !cfg.parent_required_categories.length || cfg.parent_required_categories.includes(context.category);
    const tutorCategoryMatch = !cfg.tutor_required_categories.length || cfg.tutor_required_categories.includes(context.category);
    return {
      parent: Boolean(cfg.require_parent_approval) && parentCategoryMatch,
      tutor: Boolean(cfg.require_tutor_approval) && tutorCategoryMatch,
    };
  }
  return { parent: false, tutor: false };
}

export function orderedPreApprovalStages({ parent, tutor, sequence = 'parallel' }) {
  if (parent && tutor) {
    if (sequence === 'tutor_then_parent') {
      return [{ stage: 'tutor', stage_order: 1 }, { stage: 'parent', stage_order: 2 }];
    }
    if (sequence === 'parent_then_tutor') {
      return [{ stage: 'parent', stage_order: 1 }, { stage: 'tutor', stage_order: 2 }];
    }
    return [{ stage: 'parent', stage_order: 1 }, { stage: 'tutor', stage_order: 1 }];
  }
  if (parent) return [{ stage: 'parent', stage_order: 1 }];
  if (tutor) return [{ stage: 'tutor', stage_order: 1 }];
  return [];
}

export function initialLeaveStatus(stages) {
  if (!stages.length) return 'pending_warden';
  const minOrder = Math.min(...stages.map(s => s.stage_order));
  const active = stages.filter(s => s.stage_order === minOrder).map(s => s.stage);
  if (active.includes('parent')) return 'pending_parent';
  if (active.includes('tutor')) return 'pending_tutor';
  return 'pending_warden';
}

export function isLeavePendingStatus(status) {
  return PENDING_LEAVE_STATUSES.includes(status);
}

export function reductionApprovalAction(request, role) {
  const wardenStep = request?.ApprovalSteps?.find(step => step.stage === 'warden');
  if (!wardenStep) return 'approve';
  if (role === 'warden') return wardenStep.status === 'pending' ? 'verify' : null;
  return ['approved', 'skipped_override'].includes(wardenStep.status) ? 'approve' : null;
}

export function isDocumentRequiredForLeave(leaveSettings, leaveType, durationDays) {
  const cfg = normalizeWorkflowSettings({ leave: leaveSettings }).leave;
  const typeRequired = cfg.require_document_types.includes(leaveType);
  const daysRequired = cfg.require_document_above_days > 0 && Number(durationDays || 0) > cfg.require_document_above_days;
  return typeRequired || daysRequired;
}
