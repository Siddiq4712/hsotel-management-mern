import { useState } from 'react';
import { Button, Modal, Radio } from 'antd';
import { Field, Block } from './Editors';
import { bound, dayKeys, scanModes } from '../../../../shared/exitGateSchedule';
import { requestItems as items, roles, access, options } from './simulation';
import { approvalFor } from '../../../../shared/exitWorkflowV2';

export function Approval({ value, onChange, follow }) {
  const [item, setItem] = useState(items[0]);
  const a = value(item);
  function update(role, permission, stage) {
    const permissions = { ...a.access, [role]: permission };
    const stages = a.stages.map((s) => s.filter((r) => r !== role));
    if (permission === 'Approve') (stages[stage] ??= []).push(role);
    onChange(item, { ...a, access: permissions, stages: stages.filter((s) => s.length) });
  }
  return (
    <div className="wf-stack">
      <div className="wf-grid">
        <Field
          label="Request item"
          choices={follow ? items.filter((item) => item !== 'Gate pass') : items}
          value={item}
          onChange={setItem}
        />
        <Field
          label="Document · leave blank for none"
          value={a.document || ''}
          onChange={(v) => onChange(item, { ...a, document: v || null })}
        />
      </div>
      <p aria-live="polite">{a.stages.map((s) => s.filter(r => item !== 'Checkout' || r !== 'Tutor').join(' + ')).filter(Boolean).join(' → ') || 'No approvers selected'}</p>
      {roles.map((role) => {
        if (role === 'Tutor' && item === 'Checkout')
          return <p key={role}><strong>Tutor</strong> · Required only during college hours</p>;
        const index = a.stages.findIndex((stage) => stage.includes(role));
        return (
          <div key={role} className="wf-grid">
            <Field
              label={role}
              choices={access}
              value={a.access[role]}
              onChange={(v) => update(role, v, a.stages.length)}
            />
            {index >= 0 && (
              <Field
                label={role + ' stage'}
                choices={Array.from({ length: a.stages.length + 1 }, (_, i) => ({
                  value: i,
                  label: i === a.stages.length ? 'Last, separately' : 'Stage ' + (i + 1),
                }))}
                value={index}
                onChange={(v) => update(role, 'Approve', v)}
              />
            )}
          </div>
        );
      })}
      <small>Everyone in a stage must approve before the next stage starts.</small>
    </div>
  );
}

export function GateRules({ p, update }) {
  return (
    <Block title="Campus gate · IST">
      <p>
        Daily verification includes the start time and ends just before the closing time. Scans are optional
        outside that period.
      </p>
      {['exit', 'entry'].map((key) => {
        const r = p.gate[key];
        const set = (rule) => update({ gate: { ...p.gate, [key]: rule } });
        const label = key === 'exit' ? 'Campus exit' : 'Campus return';
        return (
          <div key={key} className="wf-grid">
            <Field
              label={label}
              choices={[
                ...(key === 'entry' ? [{ label: 'Same as exit', value: 'SameAsExit' }] : []),
                { value: 'daily', label: 'Daily window' },
                { value: 'template', label: 'Use period template' },
                ...scanModes,
              ]}
              value={r.value || r.mode || r}
              onChange={(v) =>
                set(
                  v === 'SameAsExit'
                    ? v
                    : v === 'daily'
                      ? { mode: v, start: '', end: '', outside: 'Optional' }
                      : v === 'template'
                        ? { mode: v }
                        : { mode: 'fixed', value: v },
                )
              }
            />
            {r.mode === 'daily' &&
              ['start', 'end'].map((k) => (
                <Field
                  key={k}
                  label={label + ' ' + k}
                  type="time"
                  value={r[k]}
                  onChange={(v) => set({ ...r, [k]: v })}
                />
              ))}
            {r.mode === 'daily' && r.end && r.end < r.start && <small>Ends the following morning</small>}
          </div>
        );
      })}
    </Block>
  );
}
const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const format = (n) => [Math.floor(n / 60), n % 60].map((x) => String(x).padStart(2, '0')).join(':');
export default function Schedule({ p, update, legacy = false }) {
  const [edit, setEdit] = useState(null);
  const [copy, setCopy] = useState('');
  const [activeDay, setActiveDay] = useState('Monday');
  const groups = new Map();
  const labelFor = (days) => (days.join() === dayKeys.slice(1, 6).join() ? 'Monday – Friday' : days.join(', '));
  for (const day of [...dayKeys.slice(1, 7), dayKeys[0], dayKeys[7]]) {
    const slots = p.slots
      .filter((s) => s.days.includes(day))
      .sort((a, b) => bound(p, a.from).localeCompare(bound(p, b.from)));
    const key = JSON.stringify(slots.map((s) => [s.from, s.to, s.templateId]));
    if (!groups.has(key)) groups.set(key, { days: [], slots });
    groups.get(key).days.push(day);
  }
  const replace = (days, rows) => {
    const rest = p.slots
      .map((s) => ({ ...s, days: s.days.filter((d) => !days.includes(d)) }))
      .filter((s) => s.days.length);
    update({
      slots: rest.concat(
        rows.map((s) => ({ ...s, id: rest.some((r) => r.id === s.id) ? crypto.randomUUID() : s.id, days })),
      ),
    });
  };
  const change = (patch) => setEdit({ ...edit, t: { ...edit.t, ...patch } });
  const save = () => {
    const { t, slot, local } = edit;
    const id = local ? crypto.randomUUID() : t.id;
    const edited = {
      ...t,
      id,
      name:
        local && t.name === p.templates.find((a) => a.id === t.id).name
          ? t.name + ' · ' + bound(p, slot.from)
          : t.name,
    };
    const slots = p.slots.flatMap((s) => {
      if (!local || s.templateId !== slot.templateId || s.from !== slot.from || s.to !== slot.to) return [s];
      const affected = s.days.filter((d) => edit.days.includes(d));
      if (!affected.length) return [s];
      const rest = s.days.filter((d) => !affected.includes(d));
      return [
        ...(rest.length ? [{ ...s, id: crypto.randomUUID(), days: rest }] : []),
        { ...s, days: affected, templateId: id },
      ];
    });
    update({ templates: [...p.templates.filter((a) => a.id !== id), edited], slots });
    setEdit(null);
  };
  return (
    <>
      <div className="ex-days" role="group" aria-label="Schedule days">
        {[...groups.values()].map(({ days }) => (
          <button
            type="button"
            key={days.join()}
            aria-pressed={days.includes(activeDay)}
            onClick={() => {
              setActiveDay(days[0]);
              setCopy('');
            }}
          >
            {labelFor(days)}
          </button>
        ))}
      </div>
      {[...groups.values()]
        .filter((g) => g.days.includes(activeDay))
        .map(({ days, slots }) => (
          <Block
            key={days.join()}
            title={labelFor(days)}
            extra={
              <small>
                {slots.length} {slots.length === 1 ? 'period' : 'periods'} · IST
              </small>
            }
          >
            <div className="ex-track" aria-hidden>
              {slots.map((s, i) => (
                <span
                  key={s.id}
                  style={{ flex: Math.max(0, minutes(bound(p, s.to)) - minutes(bound(p, s.from))) }}
                >
                  {bound(p, s.from)} – {bound(p, s.to)}
                </span>
              ))}
            </div>
            {slots.map((s, i) => {
              const t = p.templates.find((t) => t.id === s.templateId);
              const start = bound(p, s.from),
                end = bound(p, s.to),
                middle = Math.floor((minutes(start) + minutes(end)) / 2);
              return (
                <section key={s.id} className="ex-period">
                  <div className="ex-time">
                    <div>
                      <small>From</small>
                      <strong>{start}</strong>
                    </div>
                    {i === slots.length - 1 ? (
                      <div>
                        <small>Until</small>
                        <strong>{end}</strong>
                      </div>
                    ) : (
                      <Field
                        label="Until"
                        type="time"
                        value={end}
                        onChange={(time) =>
                          replace(
                            days,
                            slots.map((r, j) =>
                              i === j ? { ...r, to: time } : i + 1 === j ? { ...r, from: time } : r,
                            ),
                          )
                        }
                      />
                    )}
                  </div>
                  <div className="ex-template">
                    <Field
                      label="Template"
                      choices={p.templates.map((t) => ({ label: t.name, value: t.id }))}
                      value={t.id}
                      onChange={(id) =>
                        replace(
                          days,
                          slots.map((r) => (r === s ? { ...s, templateId: id } : r)),
                        )
                      }
                    />
                    <small>
                      Gate{' '}
                      {t.gateApproval === 'FollowCheckout'
                        ? 'follows checkout'
                        : t.legacyGate || 'separate approval'}{' '}
                      · Reduction {t.reduction === 'Inherit' ? p.reduction : t.reduction}
                    </small>
                  </div>
                  <div className="ex-tools">
                    <Button onClick={() => setEdit({ slot: s, t, local: true, days })}>Edit template</Button>
                    <Button
                      disabled={middle <= minutes(start) || !Number.isFinite(middle)}
                      onClick={() =>
                        replace(
                          days,
                          slots.flatMap((r) =>
                            r === s
                              ? [
                                  { ...s, to: format(middle) },
                                  { ...s, from: format(middle), id: crypto.randomUUID() },
                                ]
                              : r,
                          ),
                        )
                      }
                    >
                      Split
                    </Button>
                    {i < slots.length - 1 && (
                      <Button
                        type="text"
                        onClick={() =>
                          replace(
                            days,
                            slots
                              .filter((_, j) => j !== i + 1)
                              .map((r) => (r === s ? { ...s, to: slots[i + 1].to } : r)),
                          )
                        }
                      >
                        Merge with next
                      </Button>
                    )}
                  </div>
                </section>
              );
            })}
            <div className="ex-copy">
              <Field
                placeholder="Select day"
                label="Copy schedule to"
                choices={dayKeys.filter((d) => !days.includes(d))}
                value={copy || undefined}
                onChange={setCopy}
              />
              <Button
                disabled={!copy || days.includes(copy)}
                onClick={() => {
                  replace([copy], slots);
                  setCopy('');
                }}
              >
                Copy day
              </Button>
              {days.length > 1 && (
                <Field
                  placeholder="Select day"
                  label="Edit a day separately"
                  value={undefined}
                  choices={days}
                  onChange={(day) => {
                    const id = crypto.randomUUID();
                    setActiveDay(day);
                    const first = p.templates.find((t) => t.id === slots[0].templateId);
                    const rest = p.slots
                      .map((r) => ({ ...r, days: r.days.filter((d) => d !== day) }))
                      .filter((r) => r.days.length);
                    update({
                      templates: [...p.templates, { ...first, id, name: first.name + ' · ' + day }],
                      slots: rest.concat(
                        slots.map((s, i) => ({
                          ...s,
                          id: crypto.randomUUID(),
                          days: [day],
                          templateId: i ? s.templateId : id,
                        })),
                      ),
                    });
                  }}
                />
              )}
            </div>
          </Block>
        ))}
      {!legacy && p.templates.some((t) => !p.slots.some((s) => s.templateId === t.id)) && (
        <Block title="Unassigned templates">
          {p.templates
            .filter((t) => !p.slots.some((s) => s.templateId === t.id))
            .map((t) => (
              <div key={t.id} className="wf-row">
                <strong>{t.name}</strong>
                {p.exceptions.some((e) => e.templateId === t.id) ? (
                  <small>Used by a special change</small>
                ) : (
                  <Button onClick={() => update({ templates: p.templates.filter((v) => v.id !== t.id) })}>
                    Remove from draft
                  </Button>
                )}
              </div>
            ))}
        </Block>
      )}
      {edit && (
        <Modal open title="Edit template" onOk={save} okText="Save to draft" onCancel={() => setEdit(null)}>
          <div className="wf wf-live wf-stack">
            <Radio.Group value={edit.local} onChange={(e) => setEdit({ ...edit, local: e.target.value })}>
              <Radio value={true}>Only this period</Radio>
              <Radio value={false}>Everywhere this template is used</Radio>
            </Radio.Group>
            <p>
              {p.slots
                .filter((s) => (edit.local ? s.id === edit.slot.id : s.templateId === edit.t.id))
                .map((s) => s.days.join(', ') + ' · ' + bound(p, s.from) + '–' + bound(p, s.to))
                .join(' / ')}
            </p>
            {!edit.local &&
              p.exceptions
                .filter((e) => e.enabled && e.templateId === edit.t.id)
                .map((e) => (
                  <p key={e.id}>
                    Also used by {e.reason} · {e.from} to {e.until}
                  </p>
                ))}
            <Field label="Name" value={edit.t.name} onChange={(name) => change({ name })} />
            <p>Checkout includes tutor review when the trip overlaps college hours.</p>
            {legacy ? (
              <Field
                label="Gate pass"
                choices={options}
                value={edit.t.legacyGate}
                onChange={(legacyGate) => change({ legacyGate })}
              />
            ) : (
              <>
                <Field
                  label="Reduction"
                  choices={['Inherit', 'Optional', 'Automatic', 'Disabled']}
                  value={edit.t.reduction}
                  onChange={(reduction) => change({ reduction })}
                />
                <Field
                  label="Gate approval"
                  choices={['Separate', 'Follow checkout']}
                  value={edit.t.gateApproval === 'Separate' ? 'Separate' : 'Follow checkout'}
                  onChange={(v) => {
                    const { legacyGate, ...t } = edit.t;
                    const overrides = { ...t.overrides };
                    if (v !== 'Separate') delete overrides['Gate pass'];
                    setEdit({
                      ...edit,
                      t: { ...t, overrides, gateApproval: v === 'Separate' ? v : 'FollowCheckout' },
                    });
                  }}
                />
                {edit.t.legacyGate && (
                  <div className="wf-row">
                    <p>Existing gate request · {edit.t.legacyGate}</p>
                    <Button
                      onClick={() => {
                        const { legacyGate, ...t } = edit.t;
                        setEdit({ ...edit, t });
                      }}
                    >
                      Require separate approval for every trip
                    </Button>
                  </div>
                )}
                {['exit', 'entry'].map((key) => (
                  <Field
                    key={key}
                    label={'Template scan · ' + key}
                    value={edit.t.gateScan[key]}
                    choices={scanModes}
                    onChange={(v) => change({ gateScan: { ...edit.t.gateScan, [key]: v } })}
                  />
                ))}
                <details>
                  <summary>Approval and document overrides</summary>
                  <Approval
                    key={edit.t.gateApproval}
                    follow={edit.t.gateApproval === 'FollowCheckout'}
                    value={(item) => approvalFor(p, edit.t, item)}
                    onChange={(item, a) => change({ overrides: { ...edit.t.overrides, [item]: a } })}
                  />
                  <Button onClick={() => change({ overrides: {} })}>Use all defaults</Button>
                </details>
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
