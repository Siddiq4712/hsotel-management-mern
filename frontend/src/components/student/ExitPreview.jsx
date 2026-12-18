import { collegeGuide,approvalGuide } from '../../../../shared/exitGuidance';
import ExitRequests from './ExitRequests';
import { defaults, residents, simulate } from '../workflow/simulation';
import { purposes } from '../workflow/Editors';

const storage='student-exit-preview';
const read=()=>JSON.parse(localStorage.getItem(storage)||'{"requests":[]}');
const save=data=>localStorage.setItem(storage,JSON.stringify(data));
function published(){
  return JSON.parse(localStorage.getItem('workflow-preview-v1:NEC · Boys Hostel 1')||'{}').versions?.[0]?.config || defaults();
}
const client={
  guide:trip=>approvalGuide(published(),trip,residents[0]),
  load:()=>({...read(),collegeGuide:collegeGuide(published()),studentName:residents[0].name,scope:'NEC · Boys Hostel 1 · '+residents[0].name,ready:true,presence:'Inside hostel',
    purposes:[...new Set([...purposes,...published().categories])]}),
  evaluate(trip){
    const result=simulate(published(),{...trip,student:0,used:0});
    if(result.error)throw Error(result.error);
    return {...result,guide:approvalGuide(published(),trip,residents[0],result),version:JSON.parse(localStorage.getItem('workflow-preview-v1:NEC · Boys Hostel 1')||'{}').versions?.length || 1};
  },
  submit(trip,version,optional){
    const data=read();
    const items=client.evaluate(trip).items.filter(item=>['Required','Automatic'].includes(item.status)||optional.includes(item.name));
    const row={id:data.requests.length+1,trip,version,items:items.map(item=>({...item,status:'Pending'})),status:'Pending',createdAt:new Date()};
    save({requests:[row,...data.requests]});
    return row;
  },
  save:trip=>save({...read(),draft:trip}),
  cancel(id){
    const data=read();
    const row=data.requests.find(r=>r.id===id);
    row.status='Cancelled';
    row.cancelledAt=new Date();
    save(data);
  },
};
export default function ExitPreview(){return <ExitRequests client={client} demo/>;}
