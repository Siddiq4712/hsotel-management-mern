import api from '../../services/api';
import { usePermissions } from '../../context/PermissionContext';
import ExitRequests from './ExitRequests';

const path = '/student/exit-requests';
const unwrap = response => response.data.data;
const client = {
  campus: (id,fix) => api.post(path+'/'+id+'/campus',fix).then(unwrap),
  load: () => api.get(path).then(unwrap),
  guide: trip => api.post(path+'/preview',{...trip,guide:true}).then(unwrap),
  evaluate: trip => api.post(path + '/preview', trip).then(unwrap),
  save: trip => api.post(path + '/draft', trip).then(unwrap),
  cancel: id => api.delete(path + '/' + id).then(unwrap),
  action(id, form) {
    return api.post(path + '/' + id + '/actions', form).then(unwrap);
  },
  submit(trip, version, optional, files) {
    const body = new FormData();
    body.append('payload', JSON.stringify({ trip, version, optional }));
    for (const [name, file] of Object.entries(files)) {
      if (file) body.append(name, file);
    }
    return api.post(path, body).then(unwrap);
  },
};

export default function StudentExitRequests({ summary }) {
  const { can } = usePermissions();
  if (!can('my-exit-requests')) return null;
  return <ExitRequests client={client} summary={summary}
    canCreate={can('my-exit-requests', 'create')} canCancel={can('my-exit-requests', 'delete')} />;
}
