const tones = {
  success:['approved','completed','automatic','resolved','paid','verified','delivered','present','p','success'],
  danger:['rejected','overdue','blocked','checkout expired','failed','absent','a','denied','unpaid'],
  warning:['pending','correction','correction required','submitted','awaiting you','pending approval','due'],
  primary:['ready for checkout','currently outside','required','optional','in progress','holiday','h','processing'],
};
export function statusTone(domain,status) {
  const key=String(status||'').toLowerCase().replaceAll('_',' ');
  if(domain==='gate'&&key==='outside')return 'warning';
  if(key==='cancelled')return ['food','foodOrder','food_order'].includes(domain)?'danger':'neutral';
  if(['ready','preparing','confirmed','outside'].includes(key))return 'primary';
  if(['approved by admin','approved by warden','returned'].includes(key))return 'success';
  if(['late return','expired','urgent','rejected by admin','rejected by warden'].includes(key))return 'danger';
  if(['pending admin','needs correction','pending parent','pending warden','pending tutor'].includes(key))return 'warning';
  if(domain==='attendance' && ['od','on duty'].includes(key))return 'accent';
  return Object.keys(tones).find(tone=>tones[tone].includes(key)) || 'neutral';
}
export const statusLabel=(_,status)=>String(status||'Unknown').replaceAll('_',' ').replace(/^./,c=>c.toUpperCase());
