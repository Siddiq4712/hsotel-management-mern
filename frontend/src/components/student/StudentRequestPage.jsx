import React from 'react';
import { Tabs } from 'antd';
import WorkspaceContextHeader from '../common/WorkspaceContextHeader';

export default function StudentRequestPage({ title, description, actions, tabs, defaultTab, activeTab, onTabChange, children }) {
  return (
    <div className="student-request-page">
      <WorkspaceContextHeader headingAs="h1" title={title} description={description} actions={actions} />
      {tabs && <Tabs className="student-request-tabs" items={tabs} defaultActiveKey={defaultTab} activeKey={activeTab} onChange={onTabChange} />}
      {children}
    </div>
  );
}
