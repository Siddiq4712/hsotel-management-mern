import React from 'react';
import { ScopeAnchor } from '../common/WorkspaceScope';
import './MessPageDesign.css';

export function MessPageHeader({ title, description, overview = false, actions, hideScope = false, children }) {
  return (
    <>
      <header className="mess-page-heading">
        <div>
          <h1>{title}</h1>
          {description && <p>{description}</p>}
        </div>
        {actions && <div className="mess-heading-actions">{actions}</div>}
      </header>
      {overview ? children : <ScopeAnchor hidden={hideScope} />}
    </>
  );
}

export function MessMetric({ label, value, warning = false, children }) {
  return (
    <div className={`mess-panel mess-metric${warning ? ' mess-metric-warning' : ''}`}>
      <span className="mess-metric-label">{label}</span>
      <strong className="mess-metric-value">{value}</strong>
      {children}
    </div>
  );
}

export function MessEmpty({ icon: Icon, title, description, children }) {
  return (
    <div className="mess-empty">
      <span className="mess-empty-icon"><Icon size={17} aria-hidden="true" /></span>
      <strong>{title}</strong>
      {description && <p>{description}</p>}
      {children}
    </div>
  );
}
