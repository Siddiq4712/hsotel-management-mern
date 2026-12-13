import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { Link } from 'react-router-dom';
import EmptyState from './EmptyState';
import './ui.css';

export default function DataTable({ label, columns, rows, empty = 'No records for this selection.', emptyReason, sort, onSort, rowHref }) {
  if (!rows.length) return <EmptyState title={empty} reason={emptyReason} />;
  return <table className={onSort ? 'ui-table ui-table-sortable' : 'ui-table'} aria-label={label} role="table">
    <thead role="rowgroup"><tr role="row">{columns.map(column => {
      const direction = sort?.key === column.key ? sort.direction : undefined;
      const Indicator = direction === 'ascending' ? ArrowUp : direction === 'descending' ? ArrowDown : ArrowUpDown;
      return <th role="columnheader" key={column.key} scope="col" aria-sort={direction} className={column.numeric ? 'ui-numeric' : undefined}>
        {onSort ? <button type="button" className="ui-sort-button" onClick={() => onSort(column.key)}>
          <span>{column.label}</span><Indicator size={14} aria-hidden="true" />
        </button> : column.label}
      </th>;
    })}</tr></thead>
    <tbody role="rowgroup">{rows.map(row => {
      const href = rowHref?.(row);
      return <tr role="row" key={row.key ?? row.id} className={href ? 'ui-table-linked-row' : undefined}>
        {columns.map((column, index) => {
          const content = column.render ? column.render(row) : (row[column.key] ?? '—');
          return <td role="cell" key={column.key} data-label={index ? column.label : undefined} className={column.numeric ? 'ui-numeric' : undefined}>
            {href && !index ? <Link className="ui-table-row-link" to={href}>{content}</Link> : content}
          </td>;
        })}
      </tr>;
    })}</tbody>
  </table>;
}
