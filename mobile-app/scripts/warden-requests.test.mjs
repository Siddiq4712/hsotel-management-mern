import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { transformSync } from '@babel/core';

const require=createRequire(import.meta.url);
const colors=require('../src/theme/colors.js');
const react=require('react');
const native={StyleSheet:{create:style=>style},View:'View',FlatList:'FlatList'};
const load=(file,stubs={})=>{
  const source=readFileSync(new URL('../src/'+file+'.js',import.meta.url),'utf8');
  const {code}=transformSync(source,{babelrc:false,configFile:false,
    plugins:['@babel/plugin-transform-react-jsx','@babel/plugin-transform-modules-commonjs']});
  const exports={};
  const modules={react,'react-native':native,'../../theme/colors':colors,
    '../../theme/layout':require('../src/theme/layout.js'),...stubs};
  Function('exports','require',code)(exports,name=>modules[name]||{});
  return exports;
};

test('all queue tabs expose selection and dispatch the correct category',()=>{
  let selected;
  const {QueueTabs}=load('components/warden/RequestQueue',{'../common/Touchable':'Touchable'});
  const items=[['exit','Exits'],['complaints','Complaints'],['rooms','Rooms']];
  const tree=QueueTabs({items,value:'complaints',onChange:key=>{selected=key;}});
  assert.deepEqual(tree.props.children.map(child=>child.props.accessibilityState.selected),[false,true,false]);
  tree.props.children.forEach((child,i)=>{
    assert.equal(child.props.accessibilityRole,'tab');
    assert.ok(child.props.style[0].minHeight>=48);
    child.props.onPress();
    assert.equal(selected,items[i][0]);
  });
});

test('exit cards only expose quick approval for an entirely assigned, document-free request',()=>{
  const {WardenExitCard}=load('screens/exit/ExitStaff');
  const item={title:'Checkout',status:'Pending',canDecide:true};
  const card=items=>WardenExitCard({row:{id:7,trip:{destination:'Home'},items,name:'Resident',start:Date.now()+3600000}});
  const eligible=card([item]);
  assert.equal(eligible.props.status,'Awaiting you');
  assert.equal(eligible.props.attention,'Departs within 24 hours');
  assert.ok(eligible.props.action);
  assert.equal(card([{...item,file:'application.pdf'}]).props.action,null);
  assert.equal(card([item,{...item,canDecide:false}]).props.action,null);
  assert.equal(card([]).props.action,null);
});

test('trip cards show departure and return across an IST year boundary',()=>{
  const {TripPeriod}=load('components/warden/WardenRequestCard');
  const tree=TripPeriod({trip:{depart:'2026-12-31T23:45',returnAt:'2027-01-01T01:15'}});
  const times=tree.props.children.map(column=>column.props.children.map(child=>child.props.children).flat().join(' '));
  assert.match(times[0],/Departure.*2026.*11:45/);
  assert.match(times[1],/Return.*2027.*1:15/);
});

test('queue filters and status text retain accessible contrast',()=>{
  const luminance=hex=>{
    const rgb=hex.slice(1).match(/../g).map(pair=>parseInt(pair,16)/255)
      .map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
    return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722;
  };
  for(const [text,bg] of [['card','primaryDark'],['primary','card'],['mutedText','surface'],['warning','warningSoft'],
    ['danger','dangerSoft'],['success','successSoft'],['primary','primarySoft'],['accent','accentSoft']]){
    const a=luminance(colors[text]),b=luminance(colors[bg]);
    assert.ok((Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)>=4.5,text+' on '+bg);
  }
});
