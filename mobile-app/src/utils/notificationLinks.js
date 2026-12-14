export function notificationTarget(role,item) {
  const id=Number(item?.link_id);
  if(!Number.isSafeInteger(id)||id<=0)return null;
  const link=(screen,label,params={id})=>({screen,label,params});
  switch(item.link_type){
    case 'exit_notice':return link('ExitNoticeDetail','View notice');
    case 'exit_request':
      if(role==='student')return link('ExitStudentDetail','View request');
      if(['warden','tutor','principal','admin','associate_warden','parent'].includes(role))
        return link('ExitApprovalDetail','View request');
      break;
    case 'complaint':
      if(role==='warden')return link('AppWorkspace','View complaint',{screen:'WardenRequestDetails',params:{kind:'complaints',requestId:id}});
      if(role==='student')return link('AppWorkspace','View complaint',{screen:'ComplaintDetail',params:{id}});
      break;
    case 'bill':
      if(role==='student')return link('BillDetail','View bill');
      break;
    case 'food_order':
      if(role==='student')return link('OrderDetail','View food order');
  }
  return null;
}
