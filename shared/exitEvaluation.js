import {evaluateV2} from './exitWorkflowV2.js';
export const purposes=['Home visit','Outing','Medical','Emergency','Internship'];

export const items = ['Checkout', 'Leave letter', 'Gate pass', 'Mess reduction'];
// Published policies and historical snapshots retain their original column indices.
export const requestItems = items.filter((_, index) => index !== 1);
export const roles = ['Parent', 'Tutor', 'Associate Warden', 'Warden', 'Admin', 'Principal'];
export const days = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
export const periods = ['Weekday · before hours','Weekday · working hours','Weekday · after hours','Saturday · working hours','Saturday · evening','Sunday · outing','Holiday / vacation'];
export const access = ['Approve','Notify','View','Hidden'];
export const modes = ['Sequential','Parallel','Mixed'];
export const options = ['Required','Optional','Disabled'];
export const events = ['Submitted','Approval required','Approved','Declined','Correction requested','Document resubmitted','Hostel checkout','Campus exit','Campus return','Hostel check-in','Overdue','Return reminder','Expired'];
export const holiday = 'Holiday / vacation';
export function weeklyRows(config) {
  const weekdays = days.slice(1,6);
  const ranges = [
    [weekdays,'00:00','start'], [weekdays,'start','end'], [weekdays,'end','24:00'],
    [['Saturday'],'00:00','saturday'], [['Saturday'],'saturday','24:00'],
    [['Sunday'],'00:00','24:00'], [[holiday],'00:00','24:00'],
  ];
  return config.weekly.map((row,i)=>{
    if (!Array.isArray(row)) return row;
    const [on,from,to]=ranges[i];
    return {id: String(i),name:periods[i],on,from,to,requirements:row};
  });
}
export const boundary=(config,value)=>config[value] ?? value;
export function weeklyConflicts(config) {
  const rows=weeklyRows(config);
  return rows.flatMap((a,i)=>rows.slice(i+1).filter(b=>
    a.on.some(day=>b.on.includes(day)) &&
    boundary(config,a.from)<boundary(config,b.to) && boundary(config,b.from)<boundary(config,a.to)
  ).map(b=>a.name+' overlaps '+b.name+'. Adjust the days or hours.'));
}

export function priority(rule) {
  if (rule.block) return 1;
  if (rule.student !== 'All') return 2;
  if (rule.dept !== 'All' || rule.batch !== 'All') return 3;
  return ['Holiday','Vacation'].includes(rule.type) ? 5 : 4;
}
export function conflicts(rules) {
  return rules.flatMap((a,i)=>rules.slice(i+1).filter(b=>
    !a.block && !b.block && a.enabled && b.enabled && priority(a)===priority(b) && a.from<=b.until && b.from<=a.until &&
    (a.start||'00:00')<(b.end||'24:00') && (b.start||'00:00')<(a.end||'24:00') && ['dept','batch','student','day','type','purpose'].every(key=>
      !a[key]||!b[key]||a[key]==='All'|| b[key]==='All'||a[key]===b[key])
  ).map(b=>a.name+' and '+b.name+' overlap at priority '+priority(a)));
}
export function sequence(matrix, mode, active) {
  const approvers = roles.filter((role,i)=>matrix[i].some((cell,j)=>cell==='Approve' && active[j]));
  if (!approvers.length) return 'No approval stage';
  if (mode==='Mixed') return [approvers.filter(r=>['Parent','Tutor'].includes(r)).join(' + '),
    ...approvers.filter(r=>!['Parent','Tutor'].includes(r))].filter(Boolean).join(' → ');
  return approvers.join(mode==='Parallel'?' + ':' → ');
}
// Both intervals are half-open. Compare local college dates, independent of device time zone.
function firstWorkingDay(config, input, dayType) {
  const last = Date.parse(input.returnAt.slice(0,10)+'T00:00Z');
  for (let cursor = Date.parse(input.depart.slice(0,10)+'T00:00Z'); cursor <= last; cursor += 86400000) {
    const date = new Date(cursor).toISOString().slice(0,10);
    if (dayType(date) !== 'Working day') continue;
    const until = new Date(cursor).getUTCDay() === 6 ? config.saturday : config.end;
    if (config.start < until && input.depart < date+'T'+until && input.returnAt > date+'T'+config.start)
      return date;
  }
  return null;
}

export function checkoutMatrix(matrix, required) {
  return matrix.map((row,i) => i !== roles.indexOf('Tutor') ? row :
    [required ? 'Approve' : row[0] === 'Approve' ? 'Hidden' : row[0], ...row.slice(1)]);
}

export function evaluateExit(config, input, student, now = Date.now()) {
  const outcome = evaluatePolicy(config,input,student,now);
  if (outcome.error) return outcome;
  outcome.items = outcome.items.filter(item => requestItems.includes(item.name));
  outcome.result = outcome.items.map(item => item.status);
  // Removing the only configured approval must never silently authorize checkout.
  if (!outcome.blocked && !outcome.tutorDate) {
    const source = config.rules.find(rule => rule.id === outcome.ruleId) || config;
    const tutorOnly = outcome.resolved
      ? outcome.resolved.plans.Checkout.stages.length === 0
      : source.matrix[roles.indexOf('Tutor')][0] === 'Approve' &&
        !source.matrix.some((row,i) => roles[i] !== 'Tutor' && row[0] === 'Approve');
    if (tutorOnly) outcome.blocked = 'No checkout approver is configured outside college hours. Contact your hostel office.';
  }
  if (outcome.resolved) outcome.resolved.requirements = outcome.result;
  return outcome;
}

function evaluatePolicy(config, input, student, now) {
  if(config.schemaVersion===2)return evaluateV2(config,input,student,now,evaluatePolicy);
  const start = Date.parse(input.depart + '+05:30');
  const end = Date.parse(input.returnAt + '+05:30');
  const hours = (end-start)/3600000;
  if (!Number.isFinite(hours) || hours<=0 || hours>24*366) return {error:'Choose a return after departure, within one year.'};
  if (!student) return {error:'Choose a student in this hostel.'};
  const [day,time]=input.depart.split('T');
  const weekday = new Date(day+'T00:00:00Z').getUTCDay();
  const dayType = value => config.holidays.find(h=>h.date===value)?.type ||
    (new Date(value+'T00:00:00Z').getUTCDay()===0?'Weekend':'Working day');
  const type=dayType(day);
  const dayKey=['Holiday','Vacation'].includes(type)?holiday:days[weekday];
  const weekly=weeklyRows(config).find(row=>row.on.includes(dayKey) &&
    time>=boundary(config,row.from) && time<boundary(config,row.to));
  const values={dept:student.dept,batch:student.batch,student:student.id ?? student.name,day:days[weekday],type,purpose:input.purpose};
  const matches=config.rules.filter(rule=>rule.enabled && day>=rule.from && day<=rule.until &&
    time>=(rule.start||'00:00') && time<(rule.end||'24:00') && hours>=(rule.minimumHours||0) &&
    (!rule.returnBy || input.returnAt<=rule.returnBy) &&
    Object.entries(values).every(([key,value])=>!rule[key] || rule[key]==='All'||rule[key]===value)
  ).sort((a,b)=>priority(a)-priority(b));
  const restrictions=matches.filter(r=>r.block);
  const rule=matches.find(r=>!r.block);
  if (!weekly && !rule) return {error:'No default rule covers this departure. Add a matching day and time range.'};
  const reasons=[weekly?weekly.name+' sets the weekly requirements.':'Only a temporary rule covers this departure.'];
  matches.filter(r=>!r.block).forEach((r,i)=>reasons.push((i?'Lower or equal priority: ':'Applied: ')+r.name+' · priority '+priority(r)));
  const eligible=hours>config.minimum*24 && config.categories.includes(input.purpose);
  const result=['Required',...(weekly?.requirements||['Disabled','Disabled']),eligible?config.reduction:'Ineligible'];
  rule?.requirements.forEach((v,i)=>{if(i && v!=='Inherit' && (i!==3||eligible)) result[i]=v;});
  result[1]='Disabled';
  const tutorDate=firstWorkingDay(config,input,dayType);
  if (tutorDate) reasons.push('Checkout needs tutor approval because this trip overlaps college hours on '+tutorDate+'.');
  reasons.push(eligible?'Reduction duration and category match.':'Reduction needs an eligible purpose and more than '+config.minimum+' days.');
  let restrictionMessage='';
  for (const restriction of restrictions) {
    const target=restriction.target || 'All requests';
    const all=target==='All requests';
    if (all) restrictionMessage=restriction.reason || 'All exit requests are blocked for this departure.';
    result.forEach((value,i)=>{
      if ((!all && items[i]!==target) || ['Disabled','Ineligible','Blocked'].includes(value)) return;
      if (!all && i<3 && value==='Required') restrictionMessage=items[i]+' is required but blocked for this departure.';
      result[i]='Blocked';
    });
    reasons.push(target+' restricted from '+restriction.from+' through '+restriction.until+'.');
  }
  const policy=rule||config;
  const matrix=checkoutMatrix(policy.matrix,!!tutorDate);
  const gate=key=>rule?.[key] && rule[key]!=='Inherit'?rule[key]:config[key];
  const enabled=result.map(v=>['Required','Automatic'].includes(v));
  const blocked=restrictionMessage || (hours>config.limit*24?'Maximum duration exceeded':
    input.overlap?'An active trip overlaps':input.used>=config.monthly?'Monthly limit reached':
    start-now<config.notice*3600000?'Insufficient advance notice':'');
  const papers=[...policy.documents.slice(0,3),config.documents[3]];
  const documents=papers.filter((doc,i)=>doc && enabled[i]);
  const requests=items.map((name,i)=>({
    name,status:result[i],document:papers[i],
    approvers:sequence(i===3?config.matrix:matrix,i===3?config.mode:policy.mode,items.map((_,j)=>i===j)),
  }));
  return {tutorDate,blocked, reasons, result, items:requests, ruleId:rule?.id, days:Math.min(config.cap,Math.floor(hours/24)), details:{
    'Departure approval':sequence(matrix,policy.mode,[...enabled.slice(0,3),false]),
    'Reduction approval':eligible && !['Disabled','Blocked'].includes(result[3])?sequence(config.matrix,config.mode,[false,false,false,true]):'Not applicable',
    'Required documents':documents.join(', ')||'None',
    'Hostel checkout':config.checkout,'Campus exit':gate('exit'),'Campus return':gate('entry'),'Hostel check-in':config.checkin,
    'Extra recipients':rule?.notify?.join(', ')||'None',
  }};
}
