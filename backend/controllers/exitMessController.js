import { Enrollment, Hostel } from '../models/index.js';
import { ExitRequest } from '../models/exitRequest.js';
import { InventoryMenuPlanningSettings } from '../models/menuPlanning.js';
import { messInventoryContext } from '../services/inventoryScope.js';
import { lastHostelEvent, movementHistory, expectedReturn, outsideHostelTrips, residentKey } from '../services/exitMovement.js';
import { DEFAULT_CONFIGURATION } from '../utils/weeklyMenu.js';

const dayMs=86400000;
const istDay=timestamp=>new Date(timestamp+19800000).toISOString().slice(0,10);
export function reductionEstimate(row) {
  const movements=movementHistory(row);
  const out=movements.find(event=>event.checkpoint==='checkout');
  const back=movements.find(event=>event.checkpoint==='checkin');
  const policy=row.snapshot?.policy;
  const reduction=row.items.find(item=>item.name==='Mess reduction');
  const requestedDays=Math.floor((expectedReturn(row)-Date.parse(row.trip.depart+'+05:30'))/dayMs);
  const base={id:row.id,requestedDays,depart:row.trip.depart,returnAt:row.trip.returnAt,actualDays:null,candidateDays:0};
  if(!out||!back) return {...base,reason:'Waiting for verified hostel checkout and check-in.'};
  const duration=Date.parse(back.at)-Date.parse(out.at);
  const actualDays=Math.floor(duration/dayMs);
  const verified={...base,actualDays,checkoutAt:out.at,checkinAt:back.at};
  if(reduction?.status!=='Approved')return {...verified,reason:'Mess reduction approval is incomplete.'};
  if(!policy?.categories?.includes(row.trip.purpose))return {...verified,reason:'The purpose does not qualify.'};
  if(duration<=policy.minimum*dayMs)return {...verified,reason:'Verified absence did not exceed '+policy.minimum+' days.'};
  return {...verified,candidateDays:Math.min(actualDays,requestedDays,policy.cap),
    reason:'Estimate based on verified absence. Monthly cap, overlap and billing cutoff checks are required before posting.'};
}

export async function exitMessStrength(req,res){
  try{
    if ((req.staffWorkspace?.role || req.user.role)!=='mess')return res.sendStatus(403);
    const context=await messInventoryContext(req);
    const ids=context.hostel_ids;
    const [enrollments,trips,hostels,configuration]=await Promise.all([
      Enrollment.findAll({where:{hostel_id:ids,status:'active'},attributes:['student_id','hostel_id'],raw:true}),
      ExitRequest.findAll({where:{hostel_id:ids,status:['Ready for checkout','Currently outside','Overdue','Completed']}}),
      Hostel.findAll({where:{id:ids},attributes:['id','name']}),
      context.inventory_id?InventoryMenuPlanningSettings.findByPk(context.inventory_id):null,
    ]);
    const now=Date.now();
    const today=istDay(now);
    const latest=new Map(), scheduled=new Map(), outsideTrips=outsideHostelTrips(trips);
    for (const trip of trips){
      const resident=residentKey(trip);
      const event=lastHostelEvent(trip);
      if(event&&(!latest.has(resident)||Date.parse(event.at)>Date.parse(latest.get(resident).at))) {
        latest.set(resident,event);
      }
      if(trip.status==='Ready for checkout'){
        const start=Date.parse(trip.trip.depart+'+05:30');
        if(start>=now&&(!scheduled.has(resident)||start<scheduled.get(resident)))scheduled.set(resident,start);
      }
    }
    const residents=[...new Map(enrollments.map(row=>[residentKey(row),row])).values()].map(row=>{
      const resident=residentKey(row);
      const presence=outsideTrips.has(resident)?'outside':'inside';
      return {hostelId:row.hostel_id,presence,unverified:!latest.has(resident),
        returnAt:outsideTrips.has(resident)?expectedReturn(outsideTrips.get(resident)):null,
        departAt:scheduled.get(resident)};
    });
    const counts=list=>({
      enrolled:list.length, inside:list.filter(r=>r.presence==='inside').length,
      outside:list.filter(r=>r.presence==='outside').length, unverified:list.filter(r=>r.unverified).length,
      returning:list.filter(r=>r.returnAt!==null&&istDay(r.returnAt)===today).length,
    });
    const totals=counts(residents);
    const verifiedInside=residents.filter(r=>r.presence==='inside'&&!r.unverified);
    const meals=(configuration?.configuration?.slots || DEFAULT_CONFIGURATION.slots).map(slot=>{
      const at=Date.parse(today+'T'+slot.time+'+05:30');
      if(at<now)return {label:slot.label,time:slot.time,passed:true};
      const departures=verifiedInside.filter(r=>r.departAt<=at).length;
      const returns=residents.filter(r=>r.presence==='outside'&&r.returnAt>=now&&r.returnAt<=at).length;
      return {label:slot.label,time:slot.time,departures,returns,projected:verifiedInside.length-departures+returns};
    });
    res.json({data:{
      at:new Date(now).toISOString(),inventory:context.inventory?.name,totals,meals,
      hostels:hostels.map(hostel=>({name:hostel.name,...counts(residents.filter(r=>r.hostelId===hostel.id))})),
      reductions:trips.filter(row=>row.items.some(item=>item.name==='Mess reduction')).sort((a,b)=>b.id-a.id)
        .slice(0,50).map(reductionEstimate),
    }});
  }catch(error){
    if(!error.status)console.error('Exit mess strength:',error.name);
    res.status(error.status||500).json({message:error.status?error.message:'Could not load movement totals.'});
  }
}
