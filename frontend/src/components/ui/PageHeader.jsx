import { Button } from 'antd';
import { RefreshCw } from 'lucide-react';
import './ui.css';

export default function PageHeader({ title, eyebrow, info, scope, updatedAt, onRefresh, refreshing, actions }) {
  const minutes = updatedAt ? Math.max(0, Math.floor((Date.now() - new Date(updatedAt).getTime()) / 60000)) : null;
  return <header className="ui-page-header">
    <div>
      {eyebrow && <div className="t-label">{eyebrow}</div>}
      <h1 className="t-page-title">{title}</h1>
      {info && <p className="t-body">{info}</p>}
    </div>
    <div className="ui-page-tools">
      {scope && <span className="t-meta">{scope}</span>}
      {Number.isFinite(minutes) && <span className={minutes > 10 ? 'ui-stale t-meta' : 't-meta'} role="status">
        {minutes === 0 ? 'Updated just now' : `Updated ${minutes} min ago`}
      </span>}
      {onRefresh && <Button loading={refreshing} aria-busy={refreshing}
        icon={<RefreshCw size={16} aria-hidden="true" />} onClick={onRefresh}>Refresh</Button>}
      {actions}
    </div>
  </header>;
}
