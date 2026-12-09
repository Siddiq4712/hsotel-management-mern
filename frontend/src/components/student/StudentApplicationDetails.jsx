import React from 'react';
import { Descriptions, Space, Tag, Timeline } from 'antd';
import moment from 'moment';
import ReductionEvidence from '../common/ReductionEvidence';
import { WorkflowStepsTags } from '../common/WorkflowStageBadge';
import { reductionStatus } from '../../utils/reductionOptions';

const statusColors = {
  pending: 'gold', pending_parent: 'gold', pending_tutor: 'gold', pending_warden: 'gold',
  pending_admin: 'gold', needs_correction: 'orange', approved: 'green',
  approved_by_admin: 'green', approved_by_warden: 'green', rejected: 'red',
  rejected_by_admin: 'red', rejected_by_warden: 'red', rejected_by_parent: 'red', rejected_by_tutor: 'red',
  completed: 'green', outside: 'blue', cancelled: 'default',
  late_return: 'orange', expired: 'red',
};
const decisionLabels = {
  revise: 'Resubmitted', approve: 'Approved', reject: 'Rejected',
  return: 'Returned for correction', cancel: 'Cancelled',
};
const personName = person => person?.userName || person?.username;
const display = value => value || 'Not recorded';
const date = value => value && moment(value).isValid() ? moment(value).format('DD MMM YYYY') : null;
export const requestTimestamp = value => value && moment(value).isValid()
  ? moment(value).utcOffset(330).format('DD MMM YYYY, h:mm A') : null;
const fullRow = { xs: 1, sm: 2 };

export default function StudentApplicationDetails({ kind, row, student }) {
  const gate = kind === 'gatepass';
  const reduction = kind === 'reduction';
  const pending = ['pending', 'pending_parent', 'pending_tutor', 'pending_warden', 'pending_admin'].includes(row.status);
  const decisions = [...(row.Decisions || [])].sort((a, b) =>
    new Date(a.createdAt) - new Date(b.createdAt) || Number(a.id) - Number(b.id));
  const decision = decisions.filter(item => Object.hasOwn(decisionLabels, item.action) && item.action !== 'revise').at(-1);
  const reviewer = reduction
    ? personName(decision?.Actor) || personName(row.status?.endsWith('_admin') ? row.AdminProcessor : row.WardenProcessor)
    : personName(row.ApprovedBy || row.Approver);
  const reviewedAt = reduction ? decision?.createdAt || row.decided_at : row.approved_date;
  const remarks = reduction ? decision?.remarks || row.admin_remarks || row.warden_remarks : row.remarks || row.comment;
  const status = reduction ? reductionStatus(row) : row.status?.replaceAll('_', ' ');
  const resident = row.Student || student;
  const room = resident?.tbl_RoomAllotments?.[0]?.HostelRoom?.room_number;
  const days = date(row.from_date) && date(row.to_date)
    ? moment(row.to_date).startOf('day').diff(moment(row.from_date).startOf('day'), 'days') + 1 : null;

  const activity = [{ title: 'Submitted', at: row.createdAt }];
  if (reduction) {
    decisions.filter(item => !['submit', 'submitted'].includes(item.action)).forEach(item => {
      activity.push({ title: decisionLabels[item.action] || item.action, at: item.createdAt, actor: personName(item.Actor), remarks: item.remarks });
    });
  }
  if (!pending && reviewedAt && !decision) {
    const outcome = row.status?.startsWith('rejected') ? 'Rejected' : 'Approved';
    activity.push({ title: reduction ? status : outcome, at: reviewedAt, actor: reviewer });
  }
  if (row.exit_time) activity.push({ title: 'Exit recorded', at: row.exit_time });
  if (row.return_time) activity.push({ title: 'Return recorded', at: row.return_time });
  if (pending) activity.push({ title: 'Awaiting review' });

  const returnMinutes = row.return_time && row.to_date
    ? Math.round(moment(row.to_date).diff(moment(row.return_time), 'minutes', true)) : null;
  const returnTiming = Number.isFinite(returnMinutes)
    ? returnMinutes === 0 ? 'On time' : `${Math.abs(returnMinutes)} minutes ${returnMinutes > 0 ? 'early' : 'late'}`
    : null;

  return (
    <div className="student-request-tab-content">
      <Descriptions size="small" bordered column={{ xs: 1, sm: 2 }}>
        <Descriptions.Item label="Status"><Tag color={statusColors[row.status]} className="capitalize">{display(status)}</Tag></Descriptions.Item>
        <Descriptions.Item label="Submitted">{display(requestTimestamp(row.createdAt))}</Descriptions.Item>
        <Descriptions.Item label={gate ? 'Planned exit' : 'Start date'}>{display(gate ? requestTimestamp(row.from_date) : date(row.from_date))}</Descriptions.Item>
        <Descriptions.Item label={gate ? 'Return by' : 'End date'}>{display(gate ? requestTimestamp(row.to_date) : date(row.to_date))}</Descriptions.Item>
        {!gate && days > 0 && <Descriptions.Item label="Duration">{days} {days === 1 ? 'day' : 'days'}, inclusive</Descriptions.Item>}
        {gate && <Descriptions.Item label="Destination">{display(row.destination)}</Descriptions.Item>}
        <Descriptions.Item label="Reviewed by">{pending ? 'Awaiting review' : display(reviewer)}</Descriptions.Item>
        {!pending && reviewedAt && <Descriptions.Item label="Reviewed on">{requestTimestamp(reviewedAt)}</Descriptions.Item>}
        {gate && row.exit_time && <Descriptions.Item label="Actual exit">{requestTimestamp(row.exit_time)}</Descriptions.Item>}
        {gate && row.return_time && <Descriptions.Item label="Actual return">{requestTimestamp(row.return_time)}</Descriptions.Item>}
        {gate && returnTiming && <Descriptions.Item label="Return timing">{returnTiming}</Descriptions.Item>}
        {reduction && row.activity && <Descriptions.Item label="Activity / organization">{row.activity}</Descriptions.Item>}
        {reduction && row.attendance_status && <Descriptions.Item label="Attendance status">{row.attendance_status === 'A' ? 'Absent' : row.attendance_status}</Descriptions.Item>}
        <Descriptions.Item label={gate ? 'Purpose of visit' : 'Reason'} span={fullRow}>{display(gate ? row.purpose : row.reason)}</Descriptions.Item>
        {!pending && remarks && <Descriptions.Item label="Review remarks" span={fullRow}>{remarks}</Descriptions.Item>}
        {resident && !gate && !reduction && <Descriptions.Item label="Student" span={fullRow}>
          {[personName(resident), resident.roll_number, row.Hostel?.name || resident.Hostel?.name, room && `Room ${room}`].filter(Boolean).join(' · ')}
        </Descriptions.Item>}
        {reduction && row.document && <Descriptions.Item label="Supporting evidence" span={fullRow}>
          <Space wrap>
            {[row.document.name, row.document.mime, row.document.size != null && `${Math.round(row.document.size / 1024)} KB`].filter(Boolean).join(' · ')}
            <ReductionEvidence role="student" request={row} />
          </Space>
        </Descriptions.Item>}
      </Descriptions>
      <h3 className="font-semibold">{gate ? 'Pass activity' : 'Request activity'}</h3>
      {row.ApprovalSteps?.length > 0 && <div className="mb-3"><WorkflowStepsTags steps={row.ApprovalSteps} /></div>}
      <Timeline items={activity.map(({ title, at, actor, remarks: note }) => ({
        content: <><strong>{title}</strong>
          {(at || actor) && <div>{[requestTimestamp(at), actor].filter(Boolean).join(' · ')}</div>}
          {note && <div>{note}</div>}
        </>,
      }))} />
      {kind === 'leave' && <p>Leave approval does not automatically reduce mess charges. Submit a documented reduction request if eligible.</p>}
    </div>
  );
}
