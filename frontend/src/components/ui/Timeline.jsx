import './ui.css';

const time = new Intl.DateTimeFormat('en-IN', { timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });
const defaultTime = value => time.format(new Date(value));
const defaultDay = value => date.format(new Date(value));
const states = { done: 'Completed', open: 'In progress', late: 'Late' };

export default function Timeline({ label = 'Timeline', steps, formatTime = defaultTime, formatDay = defaultDay }) {
  return <ol className="ui-pass-times" role="list" aria-label={label}>
    {steps.map(({ label, at, state = 'idle', fallback = '—', note }) => (
      <li key={label} className={`is-${state}`}>
        <span className="t-label">{label}</span>
        {at ? <>
          <strong>{formatTime(at)}</strong>
          <span className="ui-step-day">{formatDay(at)}</span>
        </> : <strong className="ui-step-empty">{fallback}</strong>}
        {states[state] && <span className="sr-only">{states[state]}</span>}
        {note && <span className="ui-step-note">{note}</span>}
      </li>
    ))}
  </ol>;
}
