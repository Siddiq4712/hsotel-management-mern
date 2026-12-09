import React from 'react';
import { Space, Tag } from 'antd';
import { CheckCircle, Clock, ShieldAlert, XCircle } from 'lucide-react';

const STAGE_LABELS = {
  parent: 'Parent',
  tutor: 'Tutor',
  warden: 'Warden',
  admin: 'Admin',
};

const STEP_COLORS = {
  pending: 'gold',
  approved: 'green',
  rejected: 'red',
  skipped_override: 'orange',
};

export function WorkflowStepsTags({ steps = [] }) {
  if (!Array.isArray(steps) || !steps.length) return null;
  return (
    <Space size={[4, 4]} wrap>
      {steps.map(step => {
        const label = STAGE_LABELS[step.stage] || step.stage;
        const statusText = step.status === 'skipped_override'
          ? 'Overridden'
          : step.status.charAt(0).toUpperCase() + step.status.slice(1);
        const icon = step.status === 'approved'
          ? <CheckCircle size={11} />
          : step.status === 'rejected'
            ? <XCircle size={11} />
            : step.status === 'skipped_override'
              ? <ShieldAlert size={11} />
              : <Clock size={11} />;
        return (
          <Tag
            key={step.id || step.stage}
            color={STEP_COLORS[step.status] || 'default'}
            className="inline-flex items-center gap-1 text-[11px] m-0"
          >
            {icon}
            <span>{label}: {statusText}</span>
          </Tag>
        );
      })}
    </Space>
  );
}

export function pendingPreApprovalSummary(row) {
  const steps = row?.ApprovalSteps || [];
  return steps
    .filter(step => ['parent', 'tutor'].includes(step.stage) && step.status === 'pending')
    .map(step => STAGE_LABELS[step.stage] || step.stage);
}
