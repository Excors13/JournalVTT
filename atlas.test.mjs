import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {PIN_GROUPS,PIN_TYPES,cleanMap} from "../scripts/model.js";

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
