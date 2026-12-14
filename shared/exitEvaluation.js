export const purposes=['Home visit','Outing','Medical','Emergency','Internship'];

export const items = ['Checkout', 'Leave letter', 'Gate pass', 'Mess reduction'];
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
export function evaluateExit(config, input, student, now = Date.now()) {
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
  for (let cursor=Date.parse(day+'T00:00:00Z')+86400000; cursor<end+19800000; cursor+=86400000) {
    const nextDay=new Date(cursor).toISOString().slice(0,10);
    if (dayType(nextDay)==='Working day' && nextDay+'T'+config.start<input.returnAt) {
      result[1]='Required';
      reasons.push('Leave required for working hours on '+nextDay+'.');
    }
  }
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
  const gate=key=>rule?.[key] && rule[key]!=='Inherit'?rule[key]:config[key];
  const enabled=result.map(v=>['Required','Automatic'].includes(v));
  const blocked=restrictionMessage || (hours>config.limit*24?'Maximum duration exceeded':
    input.overlap?'An active trip overlaps':input.used>=config.monthly?'Monthly limit reached':
    start-now<config.notice*3600000?'Insufficient advance notice':'');
  const papers=[...policy.documents.slice(0,3),config.documents[3]];
  const documents=papers.filter((doc,i)=>doc && enabled[i]);
  const requests=items.map((name,i)=>({
    name,status:result[i],document:papers[i],
    approvers:sequence(i===3?config.matrix:policy.matrix,i===3?config.mode:policy.mode,items.map((_,j)=>i===j)),
  }));
  return {blocked, reasons, result, items:requests, ruleId:rule?.id, days:Math.min(config.cap,Math.floor(hours/24)), details:{
    'Departure approval':sequence(policy.matrix,policy.mode,[...enabled.slice(0,3),false]),
    'Reduction approval':eligible && !['Disabled','Blocked'].includes(result[3])?sequence(config.matrix,config.mode,[false,false,false,true]):'Not applicable',
    'Required documents':documents.join(', ')||'None',
    'Hostel checkout':config.checkout,'Campus exit':gate('exit'),'Campus return':gate('entry'),'Hostel check-in':config.checkin,
    'Extra recipients':rule?.notify?.join(', ')||'None',
  }};
}
