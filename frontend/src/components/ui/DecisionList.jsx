import { Check, Clock3, X } from 'lucide-react';
import './ui.css';

const styles = {
  approved: { icon: Check, tone: 'success' },
  declined: { icon: X, tone: 'danger' },
  waiting: { icon: Clock3, tone: 'warning' },
};
const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

export default function DecisionList({ items, label = 'Decisions' }) {
  if (!items.length) return null;
  return <ul className="ui-decision-list" role="list" aria-label={label}>
    {items.map(({ actor, decision, at, note, id }) => {
      const { icon: Icon, tone } = styles[decision] ?? styles.waiting;
      return <li key={id ?? `${actor?.role}-${actor?.name}-${decision}-${at}`} className={`ui-tone-${tone}`}>
        <Icon size={16} aria-hidden="true" />
        <span><strong>{actor?.role || 'Decision'} {decision}</strong>{actor?.name && <span> · {actor.name}</span>}
          {note && <span className="ui-decision-note">{note}</span>}
        </span>
        {at && <time className="t-meta" dateTime={new Date(at).toISOString()}>{date.format(new Date(at))}</time>}
      </li>;
    })}
  </ul>;
}
