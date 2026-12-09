import React from 'react';

export default function WorkspaceTableSummary({ entries }) {
  return <dl className="workspace-data-summary">
    {entries.map(([label, value, note]) => <div key={label}>
      <dt>{label}</dt>
      <dd>{value}{note && <small>{note}</small>}</dd>
    </div>)}
  </dl>;
}
