import { useEffect, useState, useMemo } from 'react';
import { Button, Drawer, Input, Tabs, Tag, message } from 'antd';
import { CalendarDays, Clock3, Plus, ArrowRight } from 'lucide-react';
import { workflowAPI } from '../../services/api';
import { Matrix, Documents, General, Movement, Block, Field, RestrictionForm, studentChoices } from './Editors';
import Schedule, { Approval, GateRules } from './ExitSchedule';
import { items, newRule, purposes } from './simulation';
import { convertExit, validateSchedule } from '../../../../shared/exitWorkflowV2';
import { validateHostelExitPolicy } from '../../../../shared/hostelExitPolicy';
import { gateClock, ist, offsetDay, slotAt, bound } from '../../../../shared/exitGateSchedule';
import './ExitEditor.css';

const different = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
function weeklyDraft(p) {
  return p.slots.map(({ id, days, from, to, templateId }) => {
    const template = p.templates.find((t) => t.id === templateId);
    return {
      id,
      on: days,
      from,
      to,
      templateId,
      name: template.name,
      requirements: [template.leave, template.legacyGate],
    };
  });
}
function operations(before, p, hostelId, legacy) {
  if (p.schemaVersion !== 2) return [];
  const ops = [],
    values = {};
  const legacyKeys = ['matrix', 'mode', 'documents', 'exit', 'entry'];
  if (legacy) {
    if (different(before.slots, p.slots) || different(before.templates, p.templates))
      ops.push({ type: 'setWeekly', rows: weeklyDraft(p) });
    if (legacyKeys.some((k) => different(before[k], p[k])))
      ops.push({ type: 'setLegacyDefaults', ...Object.fromEntries(legacyKeys.map((k) => [k, p[k]])) });
  }
  for (const k of Object.keys(p)) {
    if (legacy && ['templates', 'slots', ...legacyKeys].includes(k)) continue;
    if (!different(before[k], p[k])) continue;
    if (k === 'templates') {
      for (const t of before.templates)
        if (!p.templates.some((v) => v.id === t.id)) ops.push({ type: 'deleteTemplate', id: t.id });
      for (const template of p.templates)
        if (
          different(
            template,
            before.templates.find((t) => t.id === template.id),
          )
        )
          ops.push({ type: 'editTemplate', template });
    } else if (k === 'slots') ops.push({ type: 'assignSlot', slots: p.slots });
    else if (k === 'rules') ops.push({ type: 'setRestrictions', rules: p.rules.filter((r) => r.block) });
    else if (k === 'officers') ops.push({ type: 'setOfficers', officers: p.officers });
    else if (k === 'defaults') {
      for (const item of items)
        if (different(before.defaults[item], p.defaults[item]))
          ops.push({ type: 'setDefaultApproval', item, approval: p.defaults[item] });
    } else if (k === 'gate') {
      for (const checkpoint of ['exit', 'entry'])
        if (different(before.gate[checkpoint], p.gate[checkpoint]))
          ops.push({ type: 'setGateRule', checkpoint, rule: p.gate[checkpoint] });
    } else values[k] = p[k];
  }
  return [...ops, ...(Object.keys(values).length ? [{ type: 'setGeneral', values }] : [])].map((o) => ({
    ...o,
    hostelId,
  }));
}
function describe(value) {
  if (value == null) return 'None';
  if (typeof value !== 'object') return String(value);
  if (value.action === 'replaceTemplate')
    return (
      'Temporary template ' +
      value.templateId +
      ' · ' +
      value.from +
      ' – ' +
      value.until +
      ' · ' +
      (value.students?.length ? value.students.length + ' students' : 'Everyone')
    );
  if (Array.isArray(value))
    return (
      value
        .map(
          (v) =>
            (v?.on &&
              v?.requirements &&
              [
                v.on.join(', '),
                v.from + '–' + v.to,
                v.name,
                'Gate ' + v.requirements[1],
              ].join(' · ')) ||
            v?.name ||
            (v?.date && [v.date, v.type || v.start].join(' ')) ||
            (v?.days && v.days.join(', ') + ' ' + v.from + '–' + v.to) ||
            describe(v),
        )
        .join(' · ') || 'None'
    );
  if (value.mode) return value.value || [value.start, value.end].filter(Boolean).join(' – ') || value.mode;
  return Object.entries(value)
    .map(([k, v]) => k + ' ' + describe(v))
    .join(' · ');
}
function Live({ target, now }) {
  const p = target.policy;
  const clock = p.schemaVersion === 2 ? gateClock(p, now) : target.clock;
  const slot = p.schemaVersion === 2 && slotAt(p, ist(now));
  const until = slot && bound(p, slot.to);
  return (
    <div className="ex-live">
      <div>
        <small>
          {target.name} · Rev. {target.revision}
        </small>
        <h3>{slot ? p.templates.find((t) => t.id === slot.templateId)?.name : target.workflow}</h3>
        {until && <p>Period ends at {until} IST</p>}
      </div>
      <div>
        <small>Campus exit / return</small>
        <h3>
          {clock.exit.mode} / {clock.entry.mode}
        </h3>
        {clock.nextTransition && <p>Next gate change {ist(clock.nextTransition).replace('T', ' · ')} IST</p>}
      </div>
      {p.exceptions
        ?.filter(
          (e) =>
            e.enabled &&
            (e.action === 'gateWindow'
              ? [clock.exit.source, clock.entry.source].includes(e.id)
              : e.from <= ist(now) && ist(now) < e.until),
        )
        .map((e) => (
          <Tag key={e.id}>
            {e.reason} · until {e.action === 'gateWindow' ? p.gate[e.checkpoint].end : e.until.replace('T', ' ')}{' '}
            IST
          </Tag>
        ))}
    </div>
  );
}
export default function ExitEditor({ data, onDirty, reload }) {
  const { role, canEdit } = data;
  // Represent weekly policies as slots in memory. Save edits in the original policy format.
  const targets = useMemo(
    () =>
      data.targets.map((t) =>
        t.policy.schemaVersion === 2 ? t : { ...t, legacy: true, policy: convertExit(t.policy) },
      ),
    [data.targets],
  );
  const [target, setTarget] = useState(targets[0]);
  const [p, setP] = useState(target.policy);
  const [now, setNow] = useState(data.serverTime);
  const [stale, setStale] = useState(false);
  const [panel, setPanel] = useState(() =>
    canEdit &&
    role !== 'warden' &&
    targets.every((t) => t.policy.schemaVersion === 2) &&
    new URLSearchParams(window.location.search).has('quick')
      ? 'Quick change'
      : '',
  );
  const [action, setAction] = useState('Holiday');
  const [date, setDate] = useState(ist(now).slice(0, 10));
  const [start, setStart] = useState('');
  const [reason, setReason] = useState('');
  const [extra, setExtra] = useState([]);
  const [review, setReview] = useState(null);
  const [retry, setRetry] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [restriction, setRestriction] = useState(false);
  const [exception, setException] = useState({});
  const [through, setThrough] = useState('');
  const [sample, setSample] = useState({ purpose: purposes[0], depart: '', returnAt: '' });
  const today = ist(now).slice(0, 10);
  const ops = operations(target.policy, p, target.id, target.legacy);
  const dirty = ops.length > 0;
  const ready = p.schemaVersion === 2;
  const special = role !== 'warden' && targets.every((t) => t.policy.schemaVersion === 2);
  const daily = targets.every((t) => t.policy.gate?.exit.mode === 'daily');
  const update = (patch) => setP({ ...p, ...patch });
  useEffect(() => {
    onDirty(dirty || !!panel);
  }, [dirty, panel, onDirty]);
  useEffect(() => {
    const initial = Date.now();
    const tick = () => setNow(data.serverTime + Date.now() - initial);
    const timer = setInterval(tick, 10000);
    window.addEventListener('focus', tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', tick);
    };
  }, [data.serverTime]);
  useEffect(() => {
    if (dirty || panel || !reload) return;
    let pending = false,
      active = true;
    const refresh = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        await reload();
        if (active) setStale(false);
      } catch {
        if (active) setStale(true);
      } finally {
        pending = false;
      }
    };
    const timer = setInterval(refresh, stale ? 5000 : 60000);
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [dirty, panel, reload, stale]);
  let invalid = '';
  try {
    if (target.legacy) {
      validateSchedule(p);
      validateHostelExitPolicy({ ...p, schemaVersion: 1, weekly: weeklyDraft(p) });
    } else if (ready) validateHostelExitPolicy(p);
  } catch (e) {
    invalid = e.message;
  }
  function open(kind, extra = []) {
    setThrough('');
    setPanel(kind);
    setRetry(null);
    setReview(null);
    setError('');
    setExtra(extra);
    setReason('');
  }
  async function submit() {
    setBusy(true);
    setError('');
    try {
      if (!navigator.onLine) throw new Error('Reconnect to review or publish. Your draft is still here.');
      if (review) {
        await workflowAPI.publishExitPolicy(data.id, data.scope, review.body);
        setPanel('');
        setReview(null);
        window.history.replaceState(
          window.history.state,
          '',
          window.location.href.replace(/([?&])quick=1(&|$)/, '$1').replace(/[?&]$/, ''),
        );
        onDirty(false);
        const key = 'workflow-published';
        message.success({
          key,
          content: (
            <span>
              Workflow published{' '}
              <Button type="link" onClick={() => message.destroy(key)}>
                Dismiss
              </Button>
            </span>
          ),
          duration: 5,
        });
        try {
          await reload();
        } catch {
          setP(target.policy);
          message.warning('Saved. Refresh to see the latest revision.');
        }
        return;
      }
      const quick =
        action === 'Holiday'
          ? { type: 'setCalendarDay', date, value: 'Holiday' }
          : action === 'Daily start'
            ? { type: 'setGateStart', checkpoint: 'exit', start }
            : { type: 'addException', id: crypto.randomUUID(), date, checkpoint: 'exit', start };
      const batch = [quick];
      if (panel === 'Quick change' && action === 'Holiday' && through) {
        if (through < date) throw new Error('The last day must be on or after the first.');
        for (let cursor = date; cursor < through;) {
          if (batch.length >= 250) throw new Error('Choose up to 250 days.');
          cursor = offsetDay(cursor, 1);
          batch.push({ ...quick, date: cursor });
        }
      }
      const body = {
        schemaVersion: 2,
        revision: (retry || data).revision,
        revisions: (retry || data).revisions,
        operationId: crypto.randomUUID(),
        reason,
        operations:
          panel === 'Quick change'
            ? batch
            : panel === 'Temporary rule'
              ? [{ type: 'addException', hostelId: target.id, exception }]
              : [...ops, ...extra],
        ...(sample.depart && sample.returnAt && { sample }),
      };
      const result = await workflowAPI.previewExitPolicy(data.id, data.scope, body);
      setReview({ body, results: result.data.data });
    } catch (e) {
      setError(e.message);
      if (e.status === 409) {
        setReview(null);
        try {
          const current = (await workflowAPI.getExitPolicy(data.id, data.scope)).data.data;
          if (
            current.targets &&
            Object.keys(current.revisions).sort().join() === Object.keys(data.revisions).sort().join()
          )
            setRetry(current);
        } catch {
          setError('Refresh failed. Your draft is still here.');
        }
      }
    } finally {
      setBusy(false);
    }
  }
  const schedule = (
    <>
      <div className="ex-tutor">
        <strong>Checkout · Tutor review during college hours</strong>
        <span>Students need tutor approval if any part of their trip overlaps college hours, including the return day.</span>
        <small>Mon–Fri {p.start}–{p.end} · Sat {p.start}–{p.saturday} · IST · Holidays and vacations excluded</small>
        <small>Change college hours in General. The periods below control trip requirements.</small>
      </div>
      <Schedule key={target.id} legacy={target.legacy} p={p} update={update} />
    </>
  );
  const changes = (
    <>
      <Block title="Special changes" icon={CalendarDays}>
        {!p.exceptions?.some((e) => e.enabled) && !p.rules.length && <p>No special rules scheduled.</p>}
        {p.exceptions
          ?.filter((e) => e.enabled)
          .map((e) => (
            <div key={e.id} className="wf-row">
              <span>
                {e.action === 'gateWindow'
                  ? e.date + ' · ' + e.start + ' – ' + p.gate[e.checkpoint].end
                  : e.from + ' – ' + e.until}{' '}
                IST · {e.reason}
              </span>
              {special && (
                <Button
                  disabled={dirty}
                  onClick={() => open('End change', [{ type: 'endException', id: e.id, hostelId: target.id }])}
                >
                  End early
                </Button>
              )}
            </div>
          ))}
        {p.rules.map((r) => (
          <div className="wf-row" key={r.id}>
            <span>
              {r.name} · {r.from} – {r.until}
            </span>
            {r.block && (
              <Button
                onClick={() =>
                  update({ rules: p.rules.map((v) => (v === r ? { ...v, enabled: !v.enabled } : v)) })
                }
              >
                {r.enabled ? 'Pause' : 'Resume'}
              </Button>
            )}
          </div>
        ))}
        <div className="wf-row">
          <Button onClick={() => setRestriction(true)}>Add restriction</Button>
          {!target.legacy && role !== 'warden' && (
            <Button
              disabled={dirty}
              onClick={() => {
                setException({
                  id: crypto.randomUUID(),
                  action: 'replaceTemplate',
                  from: today + 'T00:00',
                  until: offsetDay(today, 1) + 'T00:00',
                  templateId: p.templates[0].id,
                });
                open('Temporary rule');
              }}
            >
              Schedule temporary rule
            </Button>
          )}
        </div>
        {restriction && (
          <RestrictionForm
            initial={newRule(p, true)}
            roster={data.residents.filter((r) => !r.hostelId || r.hostelId === target.id)}
            onClose={() => setRestriction(false)}
            onSave={(rule) => {
              update({ rules: [...p.rules, rule] });
              setRestriction(false);
            }}
          />
        )}
      </Block>
    </>
  );
  const general = (
    <>
      {target.legacy ? (
        <>
          <Matrix data={p} update={update} />
          <Documents data={p} update={update} />
        </>
      ) : (
        <>
          <GateRules p={p} update={update} />
          <Block title="Default approvals and documents">
            <Approval
              value={(item) => p.defaults[item]}
              onChange={(item, a) => update({ defaults: { ...p.defaults, [item]: a } })}
            />
          </Block>
        </>
      )}
      <Movement
        data={target.legacy ? { ...p, gate: undefined } : p}
        update={update}
        admin={role === 'admin'}
        security={data.security}
      />
      <General data={p} update={update} hideCalendar={role === 'warden'} />
      {target.legacy && data.conversionEnabled && (
        <Block title="Upgrade workflow">
          <p>Review the conversion separately before enabling staged approvals and timed gate verification.</p>
          <Button
            disabled={dirty}
            onClick={() => open('Convert schedule', [{ type: 'convert', hostelId: target.id }])}
          >
            Review conversion
          </Button>
        </Block>
      )}
    </>
  );
  const history = (
    <Block title="Published revisions">
      {(target.versions || data.versions).map((v) => (
        <div key={v.revision} className="wf-row">
          <div>
            <strong>
              v{v.revision} · {v.reason}
            </strong>
            <p>
              {v.by} · {ist(Date.parse(v.at)).replace('T', ' ')} IST
            </p>
          </div>
          {canEdit && role !== 'warden' && v.revision !== target.revision && (
            <Button
              disabled={dirty}
              onClick={() =>
                open('Restore v' + v.revision, [
                  { type: 'restoreVersion', revision: v.revision, hostelId: target.id },
                ])
              }
            >
              Restore
            </Button>
          )}
        </div>
      ))}
    </Block>
  );
  return (
    <div className="wf-stack ex-editor">
      <div className="wf-row wf-heading">
        <div>
          <h3>
            <Clock3 size={18} />
            In effect now · {ist(now).slice(-5)} IST
          </h3>
          {data.differingHostels?.length > 0 && <p>Different schedules</p>}
        </div>
        {special && canEdit && (
          <Button type="primary" icon={<Plus size={16} />} disabled={dirty} onClick={() => open('Quick change')}>
            Quick change
          </Button>
        )}
      </div>
      {stale && <p role="alert">Unable to refresh. Showing the last published schedule.</p>}
      <div className="ex-status" aria-live="polite">
        {targets.map((t) => (
          <Live target={t} now={now} key={t.id} />
        ))}
      </div>
      {targets.length > 1 && (
        <Field
          label={canEdit ? 'Edit one hostel' : 'View hostel'}
          disabled={dirty}
          value={target.id}
          choices={targets.map((t) => ({ value: t.id, label: t.name }))}
          onChange={(id) => {
            const t = targets.find((t) => t.id === id);
            setTarget(t);
            setP(t.policy);
          }}
        />
      )}
      {!canEdit && history}
      {!canEdit && (
        <Block title="Regular schedule · IST">
          {p.slots.map((s) => (
            <div key={s.id} className="wf-row wf-date">
              <span>
                {s.days.join(', ')} · {bound(p, s.from)} – {bound(p, s.to)}
              </span>
              <strong>{p.templates.find((t) => t.id === s.templateId)?.name}</strong>
            </div>
          ))}
        </Block>
      )}
      {canEdit && (
        <Tabs
          items={[
            ['Regular schedule', schedule],
            ['Special changes', changes],
            ['General', general],
            ['History', history],
          ].map(([label, content]) => ({
            key: label,
            label,
            children: <div className="wf-stack">{content}</div>,
          }))}
        />
      )}
      {dirty && (
        <div className="wf-row ex-actions">
          <div role="status">{invalid || 'Unpublished changes · ' + target.name}</div>
          <Button onClick={() => setP(target.policy)}>Discard</Button>
          <Button type="primary" disabled={!!invalid} onClick={() => open('Review changes')}>
            Review changes
          </Button>
        </div>
      )}
      <Drawer
        open={!!panel}
        title={review ? 'Review before publishing' : panel}
        size="large"
        onClose={() => !busy && setPanel('')}
        footer={
          <div className="wf-row">
            <Button disabled={busy} onClick={() => (review ? setReview(null) : setPanel(''))}>
              {review ? 'Back' : 'Cancel'}
            </Button>
            <Button
              type="primary"
              loading={busy}
              disabled={!reason.trim() || (!review && panel === 'Quick change' && action !== 'Holiday' && !start)}
              onClick={submit}
            >
              {review ? 'Apply changes' : 'Review'}
            </Button>
          </div>
        }
      >
        <div className="wf wf-live wf-stack">
          {error && <div role="alert">{error}</div>}
          {retry && (
            <p>Newer revisions found. Review the latest before and after values before applying this draft.</p>
          )}
          {review ? (
            <>
              <strong>{reason}</strong>
              {review.results.map((r) => (
                <Block key={r.id} title={r.name}>
                  {r.diff.map((d) => (
                    <div key={d.key} className="ex-diff">
                      <strong>{d.key}</strong>
                      <p>{describe(d.before)}</p>
                      <ArrowRight size={15} />
                      <div>{describe(d.after)}</div>
                      {['templates', 'slots', 'defaults', 'rules', 'exceptions', 'campus'].includes(d.key) && (
                        <details>
                          <summary>All fields</summary>
                          <pre>{JSON.stringify(d, null, 2)}</pre>
                        </details>
                      )}
                    </div>
                  ))}
                  <p>
                    {describe(r.counts) || 'No open trips'} · {r.affected} planned gate requirements change
                  </p>
                  {r.checkpoint && (
                    <p>
                      Campus exit {r.checkpoint.exit.mode} · Return {r.checkpoint.entry.mode}
                    </p>
                  )}
                  {r.sample && (
                    <strong>
                      {r.sample.error ||
                        r.sample.blocked ||
                        r.sample.items.map((i) => i.name + ' · ' + i.status + (i.name === 'Checkout' ? ' (' + i.approvers + ')' : '')).join(' / ')}
                    </strong>
                  )}
                </Block>
              ))}
              <p>Submitted approvals stay unchanged.</p>
            </>
          ) : (
            <>
              {panel === 'Temporary rule' && (
                <>
                  <strong>{target.name} · IST</strong>
                  <Field
                    label="Use template"
                    value={exception.templateId}
                    choices={p.templates.map((t) => ({ label: t.name, value: t.id }))}
                    onChange={(templateId) => setException({ ...exception, templateId })}
                  />
                  <Field
                    label="Students · blank for everyone"
                    multiple
                    value={exception.students || []}
                    choices={studentChoices(data.residents.filter((s) => s.hostelId === target.id))}
                    onChange={(students) => setException({ ...exception, students })}
                  />
                  <Field
                    label="Purpose · blank for all"
                    allowClear
                    choices={purposes}
                    value={exception.purpose}
                    onChange={(purpose) => setException({ ...exception, purpose })}
                  />
                  <Field
                    label="Starts"
                    type="datetime-local"
                    value={exception.from}
                    onChange={(from) => setException({ ...exception, from })}
                  />
                  <Field
                    label="Regular schedule resumes"
                    type="datetime-local"
                    value={exception.until}
                    onChange={(until) => setException({ ...exception, until })}
                  />
                  <p>Existing restrictions still apply. Gate hours remain unchanged.</p>
                </>
              )}
              {panel === 'Quick change' && (
                <>
                  <strong>{targets.map((t) => t.name).join(', ')}</strong>
                  <Field
                    label="Change"
                    choices={daily ? ['Holiday', 'One evening', 'Daily start'] : ['Holiday']}
                    value={action}
                    onChange={setAction}
                  />
                  {action !== 'Daily start' && (
                    <>
                      <div className="wf-row">
                        <Button onClick={() => setDate(today)}>Today</Button>
                        <Button onClick={() => setDate(offsetDay(today, 1))}>Tomorrow</Button>
                      </div>
                      <Field type="date" min={today} label="Date · IST" value={date} onChange={setDate} />
                    </>
                  )}
                  {action === 'Holiday' && (
                    <Field
                      label="Last day · optional"
                      type="date"
                      min={date}
                      value={through}
                      onChange={setThrough}
                    />
                  )}
                  {action !== 'Holiday' ? (
                    <>
                      <Field
                        type="time"
                        max={
                          action === 'One evening'
                            ? targets
                                .filter((t) => !t.canRelax)
                                .map((t) => t.policy.gate.exit.start)
                                .sort()[0]
                            : undefined
                        }
                        label="Verification starts · IST"
                        value={start}
                        onChange={setStart}
                      />
                      {action === 'One evening' &&
                        targets.some((t) => !t.canRelax && start > t.policy.gate.exit.start) && (
                          <p role="alert">A later start requires authority to relax the daily rule.</p>
                        )}
                      {targets.map((t) => (
                        <p key={t.id}>
                          {t.name} · Ends at {t.policy.gate.exit.end}{' '}
                          {t.policy.gate.exit.start > t.policy.gate.exit.end ? 'the next day' : ''}.
                          {action === 'One evening' &&
                            ' Normal start resumes at ' + t.policy.gate.exit.start + ' the following day.'}
                        </p>
                      ))}
                    </>
                  ) : (
                    <p>Daily gate hours stay unchanged.</p>
                  )}
                </>
              )}
              <label className="wf-field">
                <span>Reason for change</span>
                <Input.TextArea
                  aria-label="Reason for change"
                  placeholder="Reason for change"
                  value={reason}
                  maxLength={120}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <details>
                <summary>Try a sample trip · IST</summary>
                <div className="wf-stack">
                  {['depart', 'returnAt', 'purpose'].map((k, i) => (
                    <Field
                      key={k}
                      label={['Departure', 'Return', 'Purpose'][i]}
                      type="datetime-local"
                      choices={i === 2 ? purposes : null}
                      value={sample[k]}
                      onChange={(v) => setSample({ ...sample, [k]: v })}
                    />
                  ))}
                  {targets.length === 1 && (
                    <Field
                      label="Resident · optional"
                      choices={studentChoices(data.residents)}
                      allowClear
                      value={sample.studentId}
                      onChange={(studentId) => setSample({ ...sample, studentId })}
                    />
                  )}
                  <Field
                    type="datetime-local"
                    label="Actual gate time · optional"
                    value={sample.checkpoint || ''}
                    onChange={(checkpoint) => setSample({ ...sample, checkpoint })}
                  />
                  <small>Excludes usage and overlapping trips. Select a resident to include personal rules.</small>
                </div>
              </details>
            </>
          )}
        </div>
      </Drawer>
    </div>
  );
}
