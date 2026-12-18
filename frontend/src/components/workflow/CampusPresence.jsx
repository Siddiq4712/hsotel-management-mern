import { useEffect, useState } from 'react';
import { Button } from 'antd';
import { campusLabel } from '../../../../shared/campusPresence';

export function CampusStatus({info}) {
  if(!info)return null;
  const valid=info.expiresAt>Date.now()||info.state==='gate';
  return <span style={{display:'block',marginBlock:8,fontWeight:600,
    color:valid?'#11734c':info.state==='outside'?'#b42318':'#935007'}}>{campusLabel(info)}</span>;
}

const position=()=>new Promise((resolve,reject)=>{
  if(!navigator.geolocation)return reject(new Error('Use a secure browser with location enabled.'));
  navigator.geolocation.getCurrentPosition(({coords,timestamp})=>resolve({
    latitude:coords.latitude,longitude:coords.longitude,accuracy:coords.accuracy,timestamp
  }),reject,{enableHighAccuracy:true,maximumAge:0,timeout:15000});
});

export function CampusCheck({row,client,reload}) {
  const [monitor,setMonitor]=useState(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  async function verify(session){
    setBusy(true);
    try{
      if(session)await client.campus(row.id,{probe:true,session});
      let fix;
      try{fix=await position();}
      catch(error){
        if(error.code!==1||!session)throw error;
        fix={off:true};
      }
      const result=await client.campus(row.id,{...fix,session});
      setMonitor(result.session?{session:result.session,region:result.region,next:Date.now()+row.interval*60000}:null);
      setMessage(fix.off?'Turn on location to resume checks.':result.session?'Automatic checks active on this page.':'');
      await reload();
    }catch(error){
      if([401,403,404,409].includes(error.status))setMonitor(null);
      else if(session)setMonitor(old=>old&&({...old,next:Date.now()+60000,retry:true}));
      setMessage(error.message||'Unable to confirm your location.');
    }finally{setBusy(false);}
  }
  useEffect(()=>{
    if(!monitor||busy)return;
    let checking=false;
    function check(){
      if(checking||document.hidden)return;
      checking=true;
      verify(monitor.session);
    }
    const due=()=>{if(Date.now()>=monitor.next)check();};
    const timer=setInterval(due,10000);
    const expiry=setTimeout(due,Math.max(0,monitor.next-Date.now()));
    document.addEventListener('visibilitychange',due);
    const watch=monitor.retry?null:navigator.geolocation.watchPosition(({coords})=>{
      const r=monitor.region;
      const dy=(coords.latitude-r.latitude)*111195;
      const dx=(coords.longitude-r.longitude)*111195*Math.cos(r.latitude*Math.PI/180);
      if(Math.hypot(dx,dy)>r.radius+coords.accuracy)check();
    },error=>{if(error.code===1&&row.campus.state!=='off')check();},{enableHighAccuracy:true});
    return ()=>{clearTimeout(expiry);clearInterval(timer);if(watch!==null)navigator.geolocation.clearWatch(watch);document.removeEventListener('visibilitychange',due);};
  },[monitor,busy,row.campus.state]);
  return <section>
    <p>Verify by GPS and automatically recheck every {row.interval} minutes while this page is open. Use the mobile app for background checks.</p>
    <Button loading={busy} onClick={()=>verify()}>Confirm I’m inside campus</Button>
    {monitor&&<Button type="link" onClick={()=>{setMonitor(null);setMessage('Checks stopped on this page.');}}>Stop automatic checks</Button>}
    <p role="status">{message}</p>
  </section>;
}
