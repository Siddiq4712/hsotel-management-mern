import { Button } from 'antd';
import { MapPin, UserRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import "./ui.css";

export function initials(name = '') {
  return (name || '').split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase() || '?';
}

export default function PersonHeader({ person, fallback, onProfile, badge, compact, actions, href }) {
  const student = person;
  const name = student?.name || fallback?.name || 'Name unavailable';
  return <div className={`ui-person-head${compact ? ' ui-person-compact' : ''}`}>
    <span className="ui-avatar" aria-hidden="true">{student?.name && student?.roll ? initials(student.name) : student ? <UserRound size={16} /> : <MapPin size={16} />}</span>
    <div className="ui-person-main">
      <span className="ui-person-name">{href ? <Link to={href}>{name}</Link> : name}</span>
      <span className="ui-person-meta">
        {student?.room ? <>
          {student.roll && <>{student.roll} · </>}
          <span className="ui-room-label">Room {student.room}</span>
        </> : [student?.roll, student?.hostel || fallback?.hostel].filter(Boolean).join(' · ')}
      </span>
    </div>
    <div className="ui-person-actions">
      {badge}
      {actions}
      {student?.id && onProfile && <Button icon={<UserRound size={15} aria-hidden="true" />}
        aria-label={'Open profile for ' + name} onClick={() => onProfile(student)}>Profile</Button>}
    </div>
  </div>;
}
