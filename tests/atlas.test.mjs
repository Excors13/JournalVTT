import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {PIN_GROUPS,PIN_TYPES,cleanMap} from "../scripts/model.js";

test("standalone markers and optional text widths survive map round trips",()=>{
  const map=cleanMap({pins:[{id:"a",name:"Брод"},{id:"b",name:" "}],
    labels:[{id:"auto",text:"A"},{id:"short",text:"B",width:1},
            {id:"ok",text:"C",width:150,angle:-75},{id:"long",text:"D",width:99999}]});
  assert.deepEqual(map.pins.map(p=>[p.name,p.uuid]),[["Брод",""]]);
  assert.deepEqual(map.labels.map(l=>l.width),[undefined,36,150,4096]);
  assert.deepEqual(cleanMap(map),map);
});

test("the atlas contains one local icon for each option, including legacy map pins",()=>{
  const keys=PIN_GROUPS.flatMap(([,group])=>Object.keys(group));
  assert.deepEqual(keys,Object.keys(PIN_TYPES));
  assert.equal(new Set(keys).size,21);
  for(const key of ["village","fortress","city","capital","interest","unknown","camp","tomb","cave","monster","ruins"])
    assert.ok(keys.includes(key),key);
  for(const key of keys){
    const svg=readFileSync(new URL("../assets/icons/"+key+".svg",import.meta.url),"utf8");
    assert.match(svg,/viewBox="0 0 36 36"/);
    assert.doesNotMatch(svg,/<script|href=|onload=/i);
  }
  const pins=keys.map((type,i)=>({id:"pin"+i,type,name:PIN_TYPES[type],x:.5,y:.25,uuid:"JournalEntry.j"+i,hidden:i%2===0}));
  assert.deepEqual(cleanMap({pins}).pins,pins);
  assert.equal(cleanMap({pins:[{...pins[0],type:"missing"}]}).pins[0].type,"interest");
});

test("optional atlas label links survive map edits and accept legacy plain text",()=>{
  const text="Сильвермир",uuid="JournalEntry.world.JournalEntryPage.lake";
  const {labels}=cleanMap({labels:[
    {id:"old",text,x:.18,y:.64},
    {id:"linked",text,uuid:" "+uuid+" ",angle:27,hidden:true},
    {id:"bad",text,uuid:42}
  ]});
  assert.deepEqual(labels.map(l=>l.uuid),["",uuid,""]);
  assert.deepEqual(cleanMap({labels}).labels,labels);
  const updated=cleanMap({labels:labels.map(l=>({...l,x:.6}))});
  assert.equal(updated.labels[1].uuid,uuid);
  assert.equal(updated.labels[1].hidden,true);
  assert.equal(updated.labels[1].angle,27);
  assert.equal(cleanMap({labels:[{...labels[1],uuid:""}]}).labels[0].text,text);
});

test("small sizes persist without changing old labels or the default",()=>{
  const map=cleanMap({labels:[1,4,7,12,undefined,90].map((size,i)=>({id:String(i),text:"Озеро",size}))});
  assert.deepEqual(map.labels.map(l=>l.size),[4,4,7,12,22,64]);
  assert.deepEqual(cleanMap(map),map);
});
