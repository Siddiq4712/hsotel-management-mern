import { Empty } from 'antd';
import "./ui.css";

export default function EmptyState({ title, reason, action }) {
  return <Empty className="ui-empty" image={Empty.PRESENTED_IMAGE_SIMPLE}
    description={<><strong>{title}</strong>{reason && <span>{reason}</span>}</>}>{action}</Empty>;
}
