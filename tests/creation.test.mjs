import test from 'node:test';
import assert from 'node:assert/strict';
import {setup} from './fixtures.mjs';
import {ID,defaultPolicies} from '../scripts/model.js';
import {canCreateInSection,createRecord,saveFolder,meta,folderIdOf} from '../scripts/store.js';
import {handleCreationRequest,requestCreation} from '../scripts/creation.js';
function prepare(){const state=setup();for(const user of game.users){user.active=true;user.flags={};user.getFlag=(scope,key)=>user.flags[scope]?.[key];user.setFlag=async(scope,key,value)=>{(user.flags[scope]??={})[key]=structuredClone(value);return user;};}return state;}
test('players can create in readable sections, but NONE and LIMITED remain blocked',async()=>{
 const {setRules}=prepare(),rules=defaultPolicies();rules.quests={1:0,2:1};setRules(rules);
 for(const id of ['p','t']){game.user=game.users.get(id);assert.equal(canCreateInSection('world'),true);assert.equal(canCreateInSection('quests'),false);await assert.rejects(()=>createRecord({name:'Blocked',section:'quests'},''),/доступном/);}
});
test('journal creation never uses the GM relay, including stale active GM sessions',async()=>{
 for(const id of ['p','t'])for(const active of [false,true]){prepare();game.users.get('gm').active=active;game.user=game.users.get(id);let requests=0;game.user.setFlag=async()=>{throw Error('Must not request GM');};const native=JournalEntry.create;JournalEntry.create=async(data,options)=>{requests++;assert.equal(data.ownership,undefined);return native(data,options);};const doc=await createRecord({name:'Direct',section:'world'},'<p>Body</p>');assert.equal(requests,1);assert.equal(doc.ownership[id],3);assert.equal(meta(doc).accessMode,'manual');assert.equal(meta(doc).ownershipPending,false);assert.equal(doc.pages[0].text.content,'<p>Body</p>');}
});
test('disabled native creation fails immediately even when a GM is online',async()=>{prepare();game.user=game.users.get('p');JournalEntry.canUserCreate=()=>false;await assert.rejects(()=>createRecord({name:'Denied',section:'world'},''),/Создание журналов/);assert.equal(game.journal.length,0);await assert.rejects(()=>requestCreation('record',{section:'world'}),/напрямую/);});
test('the remaining folder relay authenticates writers and rejects journal requests',async()=>{
 prepare();const user=game.users.get('t'),parent=await saveFolder('world','Parent');await user.setFlag(ID,'creationRequest',{id:'folder-owner',action:'folder',section:'world',name:'Child',parentId:parent.id});assert.equal(handleCreationRequest(user,{}, {},'p'),undefined);const result=await handleCreationRequest(user,{}, {},user.id);assert.equal(result.ok,true);assert.equal(folderIdOf(game.folders.get(result.id)),parent.id);
 await user.setFlag(ID,'creationRequest',{id:'old-journal',action:'record',section:'world',name:'No relay'});assert.equal((await handleCreationRequest(user,{}, {},user.id)).ok,false);assert.equal(game.journal.length,0);
});
test('folder responses ignore forged writers and clean up their listener',async()=>{
 prepare();const callbacks=new Map();let counter=0;globalThis.Hooks={on:(_event,fn)=>{const id=++counter;callbacks.set(id,fn);return id;},off:(_event,id)=>callbacks.delete(id)};const user=game.users.get('t');game.user=user;
 user.setFlag=async(_scope,_key,value)=>{user.getFlag=()=>({requestId:value.id,ok:true,id:'forged'});for(const fn of [...callbacks.values()])fn(user,{}, {},'p');assert.equal(callbacks.size,1);user.getFlag=()=>({requestId:value.id,ok:true,id:'real'});for(const fn of [...callbacks.values()])fn(user,{}, {},'gm');};
 assert.equal((await requestCreation('folder',{section:'world',name:'Folder'})).id,'real');assert.equal(callbacks.size,0);
});

test('an individually shared journal also permits native creation in its otherwise restricted section',async()=>{
 const {setRules}=prepare(),doc=await createRecord({name:'Shared exception',section:'characters'},'');doc.ownership.p=2;const rules=defaultPolicies();rules.characters[1]=0;setRules(rules);game.user=game.users.get('p');assert(canCreateInSection('characters'));const created=await createRecord({name:'My journal',section:'characters'},'Mine');assert.equal(created.ownership.p,3);
});
