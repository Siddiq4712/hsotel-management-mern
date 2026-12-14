import React, { useCallback } from 'react';
import { Text } from '../../components/common/ReferenceDesign';
import { Page, heading, useExitData, ist } from '../exit/ExitUI';
import api from '../../api/api';

export default function LinkedRecord({route}) {
  const bill=route.name==='BillDetail';
  const url='/student/'+(bill?'mess-bills':'food-orders')+'/'+route.params.id;
  const state=useExitData(useCallback(async signal=>(await api.get(url,{signal})).data.data,[url]));
  const row=state.data;
  return <Page {...state}>
    {row&&<>
      <Text style={heading}>{bill?'Mess bill · '+row.month+'/'+row.year:'Food order'} #{row.id}</Text>
      <Text style={heading}>₹{bill?row.amount:row.total_amount}</Text>
      <Text>Status · {row.status}</Text>
      {bill?<Text>Due · {ist(row.due_date)}</Text>:<>
        <Text>Ordered · {ist(row.createdAt)}</Text>
        <Text>Payment · {row.payment_status}</Text>
        {row.FoodOrderItems?.map(item=><Text key={item.id}>{item.SpecialFoodItem?.name||'Item'} × {item.quantity}</Text>)}
      </>}
    </>}
  </Page>;
}
