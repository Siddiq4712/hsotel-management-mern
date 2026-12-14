import NotificationBell from '../../components/common/NotificationBell';
import React, { useState } from 'react';
import { View, Switch } from 'react-native';
import Dropdown from '../../components/common/Dropdown';
import api from '../../api/api';
import Button from '../../components/common/Button';
import Card from '../../components/common/Card';
import { Text } from '../../components/common/ReferenceDesign';
import { AppAlert, showNotice } from '../../utils/appAlert';
import { noticeCategories, noticeChannels, noticeFrequencies } from '../../../../shared/exitNoticePreferences';
import { downloadExitFile, errorMessage, heading, ist, label, Page, spacing, useExitData } from './ExitUI';

const path='/exit-notices';
const preferences=async signal=>(await api.get(path+'/preferences',{signal})).data;

export function ExitNoticeInbox(){
  return <NotificationBell inline/>;
}

export function ExitNoticeDetail({route}){
  const id=route.params.id;
  const state=useExitData(React.useCallback(async signal=>(await api.get(path+'/'+id+'/detail',{signal})).data.data,[id]));
  const [marked,mark]=useState(false);
  const row=state.data;
  async function read(){
    try{await api.patch(path+'/'+row.notice.id+'/read');mark(true);}
    catch(error){showNotice('Unable to mark notice as read',errorMessage(error));}
  }
  return <Page {...state}>
    {state.data&&!row&&<Text>This notice is unavailable.</Text>}
    {row&&<Card style={spacing}>
      <Text style={heading}>{row.notice.subject}</Text>
      <Text>{row.notice.sender_name||'Hostel workflow'} · {ist(row.notice.scheduled_at)} IST</Text>
      {row.notice.request_id&&<Text>Exit request EX-{row.notice.request_id}</Text>}
      <Text>{row.notice.body}</Text>
      {row.notice.file_name&&<Button variant="secondary" onPress={()=>downloadExitFile(path+'/'+row.notice.id+'/attachment',row.notice.file_name)
        .catch(error=>showNotice('Attachment unavailable',errorMessage(error)))}>Open attachment</Button>}
      {!row.read_at&&!marked&&<Button onPress={read}>Mark as read</Button>}
    </Card>}
  </Page>;
}

export function ExitPreferences(){
  const state=useExitData(preferences);
  const [draft,setDraft]=useState(null);
  const [saving,setSaving]=useState(false);
  const data=draft||state.data?.data;
  async function save(){
    setSaving(true);
    try{await api.put(path+'/preferences',data);await state.refresh();setDraft(null);showNotice('Preferences saved');}
    catch(error){showNotice('Preferences could not be saved',errorMessage(error));}
    finally{setSaving(false);}
  }
  return <Page {...state} footer={draft&&<Button loading={saving} onPress={save}>Save preferences</Button>}>
    <Text>Alerts follow your preferences. Assigned work stays in your approval queue.</Text>
    {data&&Object.entries(noticeCategories).map(([key,name])=><Card key={key} style={spacing}>
      <Text style={heading}>{name}</Text>
      {noticeChannels.map(channel=>{
        const title=({inApp:'In-app',email:'Email',push:'Push'})[channel];
        const enabled=data[key][channel]!=='off';
        return <View key={channel}>
          <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',minHeight:48}}>
            <Text style={label}>{title}</Text>
            <Switch accessibilityLabel={name+' '+title} value={enabled} disabled={!state.data?.channels[channel]||saving}
              onValueChange={on=>setDraft({...data,[key]:{...data[key],[channel]:on?'immediate':'off'}})}/>
          </View>
          {enabled&&<Dropdown accessibilityLabel={name+' '+title} disabled={!state.data?.channels[channel]||saving}
            value={data[key][channel]} onChange={value=>setDraft({...data,[key]:{...data[key],[channel]:value}})}
            options={noticeFrequencies.filter(v=>v!=="off").map(value=>[value,value])}/>}
          {!state.data?.channels[channel]&&<Text>Unavailable on this server.</Text>}
        </View>;
      })}
    </Card>)}
  </Page>;
}
