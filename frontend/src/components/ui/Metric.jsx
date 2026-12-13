import { Skeleton } from 'antd';
import { ArrowRight, CheckCircle2, TrendingDown, TrendingUp } from 'lucide-react';
import { Link } from 'react-router-dom';
import './ui.css';

const whole = new Intl.NumberFormat('en-IN');

export function Trend({ current, previous, label = 'vs yesterday', lowerIsBetter = false, format = value => whole.format(Math.abs(value)) }) {
  if (current == null || previous == null) return null;
  const change = current - previous;
  if (!change) return <span className="ui-trend-chip">No change {label}</span>;
  const Icon = change > 0 ? TrendingUp : TrendingDown;
  const good = lowerIsBetter ? change < 0 : change > 0;
  return <span className={`ui-trend-chip ${good ? 'ui-good' : 'ui-bad'}`}>
    <Icon size={13} aria-hidden="true" />{change > 0 ? '+' : '−'}{format(change)} {label}
  </span>;
}

export default function Metric({ title, value, context, icon: Icon, tone = 'neutral', trend, onClick, to, quiet, loading, unavailable, opensDialog }) {
  const ToneIcon = tone === 'clear' ? CheckCircle2 : Icon;
  const detail = unavailable || (tone === 'clear' ? 'All clear' : context);
  const content = <>
    <span className="ui-metric-top">
      {ToneIcon && <span className="ui-metric-icon"><ToneIcon size={18} aria-hidden="true" /></span>}
      <span className="ui-metric-label">{title}</span>
    </span>
    <strong>{unavailable ? '—' : value}</strong>
    <span className="ui-metric-foot">
      {detail && <span className="ui-metric-context">{detail}</span>}
      {trend}
    </span>
  </>;
  const className = ['ui-metric', `ui-tone-${tone}`, quiet && 'ui-metric-quiet', (!loading && !unavailable && (to || onClick)) && 'ui-metric-button']
    .filter(Boolean).join(' ');
  const arrow = <ArrowRight className="ui-metric-arrow" size={16} aria-hidden="true" />;
  if (loading) return <div className={className} aria-busy="true" aria-label={'Loading ' + title}>
    <span className="ui-metric-label">{title}</span>
    <Skeleton active title={false} paragraph={{ rows: 2 }} />
  </div>;
  if (unavailable) return <div className={className}>{content}</div>;
  if (to) return <Link to={to} className={className}>{content}{arrow}</Link>;
  return onClick
    ? <button type="button" className={className} aria-haspopup={opensDialog ? 'dialog' : undefined} onClick={onClick}>{content}{arrow}</button>
    : <div className={className}>{content}</div>;
}
