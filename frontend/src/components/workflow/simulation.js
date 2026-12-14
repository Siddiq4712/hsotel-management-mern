import dayjs from 'dayjs';
import { evaluateExit, options, items, access } from '../../../../shared/exitEvaluation.js';
export * from '../../../../shared/exitEvaluation.js';

export const residents = [
  { name: 'Arjun Krishnan', dept: 'CSE', batch: '2024', room: 'S-101' },
  { name: 'Pranav Iyer', dept: 'ECE', batch: '2025', room: 'S-102' },
  { name: 'Kavin Raj', dept: 'CSE', batch: '2026', room: 'S-103' },
];
export const date = offset => dayjs().add(offset,'day').format('YYYY-MM-DD');
export function defaults() {
  return {
    start:'08:30', end:'16:30', saturday:'16:00', holidays:[], limit:7, notice:0, monthly:5,
    weekly:[[0,2],[0,0],[0,2],[0,0],[2,2],[2,0],[2,2]].map(pair=>pair.map(i=>options[i])),
    matrix:[[2,2,2,3],[2,2,3,3],[2,2,2,0],[0,0,0,1],[2,2,2,2],[1,2,2,3]].map(row=>row.map(i=>access[i])),
    mode:'Sequential', checkout:'Either', checkin:'Either', exit:'Disabled', entry:'Disabled',
    method:'Both', early:30, grace:15, expiry:12, extension:false,
    officers:{'Raj Kumar':'Hostel Security','Suresh Babu':'College Gate Security'},
    minimum:3, reduction:'Optional', categories:['Home visit','Medical'], cap:10, adjust:true,
    documents:items.map(()=>''), events:['Approval required','Overdue'], rules:[],
  };
}

export function newRule(config, block=false) {
  return {
    id:crypto.randomUUID(), name:'', block, enabled:true, dept:'All', batch:'All', student:'All',
    from:date(1), until:date(1), reason:'', matrix:structuredClone(config.matrix), mode:config.mode,
    requirements:['Required','Required','Required','Inherit'], documents:[...config.documents],
    ...(block ? {target:'All requests'} : {}),
  };
}

export function simulate(config,input,roster=residents) {
  return evaluateExit(config,input,roster[input.student]);
}
