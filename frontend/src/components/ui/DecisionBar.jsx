import { Button } from 'antd';
import Alert from '../common/WorkspaceAlert';
import './ui.css';

export default function DecisionBar({ onApprove, onDecline, onNext, onShowNext, busy, allowed = {}, conflict, error, children }) {
  return <div className="ui-decision-bar" aria-busy={Boolean(busy)}>
    {conflict ? <Alert persistent type="warning" showIcon title={conflict}
      action={onShowNext && <Button onClick={onShowNext}>Show next</Button>} /> : <>
      {error && <Alert type="error" showIcon title={error} />}
      {children}
      <div className="ui-decision-actions">
        {allowed.reject && onDecline && <Button danger disabled={Boolean(busy)} loading={busy === 'decline'}
          onClick={onDecline}>Decline</Button>}
        {allowed.approve && onApprove && <Button type={onNext ? 'default' : 'primary'} disabled={Boolean(busy)}
          loading={busy === 'approve'} onClick={onApprove}>Approve</Button>}
        {allowed.approve && onNext && <Button type="primary" disabled={Boolean(busy)}
          loading={busy === 'next'} onClick={onNext}>Approve &amp; next</Button>}
      </div>
    </>}
  </div>;
}
