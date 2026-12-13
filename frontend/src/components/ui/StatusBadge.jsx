
import "./ui.css";

export default function StatusBadge({ tone = 'neutral', children, dot }) {
  return <span className={`ui-badge ui-tone-${tone}`}>{dot && <span className="ui-dot" aria-hidden="true" />}{children}</span>;
}
