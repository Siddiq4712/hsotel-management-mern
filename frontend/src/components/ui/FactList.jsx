import './ui.css';

export default function FactList({ items }) {
  if (!items.length) return null;
  return <dl className="ui-facts">
    {items.map(({ label, value }) => <div key={label}>
      <dt className="t-label">{label}</dt>
      <dd>{value ?? '—'}</dd>
    </div>)}
  </dl>;
}
