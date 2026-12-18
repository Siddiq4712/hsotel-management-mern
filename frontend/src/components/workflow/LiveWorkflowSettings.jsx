import ExitEditor from './ExitEditor';
import { useEffect, useState, useCallback, useRef } from 'react';
import { Button, Modal, Select, Skeleton, Tabs } from 'antd';
import { Building2 } from 'lucide-react';
import { workflowAPI } from '../../services/api';
import { ROLE_LABELS } from '../../../../shared/permissions.js';
import LegacySettings from '../admin/WorkflowSettings';
import { Workspace } from './WorkflowPreview';
import WorkflowNotice from './WorkflowNotice';
import { defaults, weeklyRows } from './simulation';

const scopeKey = ({ id }) => id;

function PolicyEditor({ selection, onDirty }) {
  const [loaded, setLoaded] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const dirtyRef=useRef(false);
  const trackDirty=useCallback(value=>{dirtyRef.current=value;onDirty(value);},[onDirty]);
  const { id, scope } = selection;

  useEffect(() => {
    const controller = new AbortController();
    workflowAPI.getExitPolicy(id, scope, controller.signal)
      .then(({ data: { data } }) => {
        if (!controller.signal.aborted) setLoaded(data);
      })
      .catch(error => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [id, scope, attempt]);

  if (error) return <WorkflowNotice type="error" title={error}
    action={<Button onClick={() => { setError('');setAttempt(value => value + 1); }}>Retry</Button>}/>;
  if (!loaded) return <Skeleton active/>;
  if(loaded.targets)return <ExitEditor key={JSON.stringify(loaded.revisions)} data={loaded} onDirty={trackDirty} reload={async()=>{
    const next=(await workflowAPI.getExitPolicy(id,scope)).data.data;
    if(!dirtyRef.current)setLoaded(next);
  }}/>;
  const config = loaded.entry?.policy || { ...defaults(), officers: {} };
  const draft = { ...config, weekly: weeklyRows(config) };
  const versions = loaded.versions.map(({ policy, ...version }) => ({ ...version, config: policy }));
  if (!versions.length) versions.push({
    config: draft, by: 'System', reason: 'Initial defaults', revision: 0,
  });

  const server = {
    initial: { versions, draft },
    canEdit: loaded.canEdit,
    referenceHostel: loaded.referenceHostel,
    differingHostels: loaded.differingHostels,
    security: loaded.security,
    async publish(policy, reason) {
      const { data: { data } } = await workflowAPI.publishExitPolicy(id, scope, {
        policy, reason, expectedRevision: loaded.revision,
        ...(loaded.hostelIds && {expectedRevisions:loaded.revisions,referenceId:loaded.referenceId}),
      });
      setLoaded(current => ({ ...current, revision: data.revision, entry: data.entry, revisions:data.revisions, differingHostels:[] }));
      return data.revision;
    },
  };

  return <Workspace scope={selection.name} role={ROLE_LABELS[loaded.role]} server={server}
    roster={loaded.residents} onDirty={onDirty}/>;
}

function ExitPolicySettings() {
  const [scopes, setScopes] = useState(null);
  const [key, setKey] = useState('');
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    workflowAPI.listExitPolicyScopes(controller.signal)
      .then(({ data: { data } }) => {
        if (controller.signal.aborted) return;
        setScopes(data);
        if (data.length) setKey(scopeKey(data[0]));
      })
      .catch(error => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [retry]);

  if (error) return <WorkflowNotice type="error" title={error}
    action={<Button onClick={() => { setError('');setRetry(value => value + 1); }}>Retry</Button>}/>;
  if (!scopes) return <Skeleton active/>;
  const selection = scopes.find(item => scopeKey(item) === key);
  const selectScope = next => {
    if (!dirty) { setKey(next);return; }
    Modal.confirm({
      title: 'Switch hostel?',
      content: 'Switching discards changes you have not published.',
      okText: 'Discard and switch',
      onOk: () => { setDirty(false);setKey(next); },
    });
  };

  return <section className="wf wf-live">
    <div className="wf-top">
      <div className="wf-title">
        <h1>Workflow Settings</h1>
        {selection && scopes.length===1 && <p><Building2 size={16}/>{selection.name}</p>}
      </div>
      {selection && scopes.length>1 && <label className="wf-field"><span>Hostel</span>
        <Select aria-label="Hostel" value={key} onChange={selectScope}
          showSearch={{optionFilterProp:'label'}}
          options={scopes.map(item => ({ value: scopeKey(item), label: item.name }))}/>
      </label>}
    </div>
    {selection ? <PolicyEditor key={key} selection={selection} onDirty={setDirty}/> :
      <WorkflowNotice title="No hostel is assigned to this workspace."/>}
  </section>;
}

export default function LiveWorkflowSettings({ admin = false }) {
  if (!admin) return <ExitPolicySettings />;
  return <Tabs items={[
    { key: 'exit', label: 'Hostel Exit Workflow', children: <ExitPolicySettings/> },
    { key: 'legacy', label: 'Gate Pass and Reduction Settings', children: <LegacySettings/> },
  ]}/>;
}
