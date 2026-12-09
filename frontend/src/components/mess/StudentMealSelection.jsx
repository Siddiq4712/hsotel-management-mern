import React, { useMemo, useState } from 'react';
import { Button, Input, Select, Table, Typography } from 'antd';
import WorkspaceToolbar from '../common/WorkspaceToolbar';

const { Text } = Typography;
export default function StudentMealSelection({ students, selectedIds, onChange, disabled, loading }) {
  const [query, setQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [college, setCollege] = useState('all');
  const filtered = useMemo(() => students.filter(s => {
    const text = query.trim().toLowerCase();
    return (college === 'all' || s.college === college) &&
      (!text || String(s.userName || '').toLowerCase().includes(text) || String(s.roll_number || '').toLowerCase().includes(text));
  }), [students, query, college]);
  const colleges = [...new Set(students.map(s => s.college).filter(Boolean))];
  const toggle = id => onChange(selectedIds.includes(id) ? selectedIds.filter(value => value !== id) : [...selectedIds, id]);
  return <section className="mess-panel mess-form-panel ssm-students">
    <div className="mess-panel-heading"><h2>Select students</h2></div>
    <p>Click a row or its checkbox. Every selected student receives the same dishes and quantities entered above.</p>
    <WorkspaceToolbar className="ssm-students-toolbar">
      <Input className="mess-filter-search" aria-label="Search students" placeholder="Search by roll number or name" allowClear value={query}
        disabled={disabled} onChange={e => setQuery(e.target.value)} />
      <Button disabled={disabled} aria-expanded={showFilters} onClick={() => setShowFilters(value => !value)}>Add Filter</Button>
      {showFilters && <Select aria-label="College filter" value={college} disabled={disabled} style={{ width: 190 }}
        onChange={setCollege} options={[{label:'All colleges',value:'all'},...colleges.map(value => ({label:value.toUpperCase(),value}))]} />}
      {college !== 'all' && <Button disabled={disabled} onClick={() => { setCollege('all'); setShowFilters(false); }}>Clear Filter</Button>}
      <Button disabled={disabled || loading || !filtered.length} onClick={() => onChange([...new Set([...selectedIds, ...filtered.map(s => s.id)])])}>
        Select all filtered ({filtered.length})
      </Button>
      <Button disabled={disabled || !selectedIds.length} onClick={() => onChange([])}>Clear Selection</Button>
      <Text className="ssm-student-count" type="secondary">{selectedIds.length} {selectedIds.length === 1 ? 'student' : 'students'} selected</Text>
    </WorkspaceToolbar>
    <div className="mess-order-table">
      <Table rowKey="id" dataSource={filtered} loading={loading} size="small" scroll={{ x: 550 }}
      rowSelection={{ selectedRowKeys: selectedIds, preserveSelectedRowKeys: true,
        onChange: keys => onChange(keys.map(Number)), getCheckboxProps: () => ({ disabled }) }}
      onRow={student => ({ onClick: event => {
        if (disabled || event.target.closest('input,button,a,label,.ant-checkbox-wrapper')) return;
        toggle(student.id);
      }, style: { cursor: disabled ? 'default' : 'pointer' } })}
      pagination={{ pageSize: 10, showSizeChanger: false, showTotal: total => `${total} matching students` }}
      columns={[{ title:'Roll Number',dataIndex:'roll_number',render:value => value || 'Not supplied' },
        {title:'Student Name',dataIndex:'userName'}, {title:'College',dataIndex:'college',render:value => value?.toUpperCase() || '—'}]} />
    </div>
    <Text type="secondary" className="ssm-selection-note">Selections are kept when searching, filtering, or changing pages.</Text>
  </section>;
}
