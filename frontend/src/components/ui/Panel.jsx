import { Button, Card } from 'antd';
import Alert from '../common/WorkspaceAlert';
import EmptyState from './EmptyState';
import "./ui.css";

export default function Panel({ title, count, extra, children, className, empty, error, onRetry }) {
  return <Card className={['ui-panel', className].filter(Boolean).join(' ')}
    title={<h2>{title}{count != null && <> ({count})</>}</h2>} extra={extra}>
    {error ? <Alert type="error" showIcon title={error}
      action={onRetry && <Button onClick={onRetry}>Retry</Button>} />
      : empty ? <EmptyState {...empty} /> : children}
  </Card>;
}
