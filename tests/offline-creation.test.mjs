import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,MockDocument} from './fixtures.mjs';
import {ID,defaultPolicies} from '../scripts/model.js';
import {createRecord,saveRecord,nativeFolder,meta,versionOf,folderIdOf,provisionDiaries,saveDiary} from '../scripts/store.js';
import {migrateIndependentAccess} from '../scripts/independent.js';
globalThis.ui={notifications:{warn(){}}};
const player=id=>{game.users.get('gm').active=false;game.user=game.users.get(id);};
for(const id of ['p','t'])test(`${id} creates and edits with no GM, no folder and no ownership writes`,async()=>{
 setup();player(id);const requests=[],create=JournalEntry.create;JournalEntry.create=async(data,options)=>{requests.push(data);assert.equal(data.ownership,undefined);return create(data,options);};
 const doc=await createRecord({name:'Offline',section:'characters'},'<p>First</p>');assert.equal(requests.length,1);assert.equal(folderIdOf(doc),null);assert.equal(meta(doc).ownershipPending,false);const update=doc.update.bind(doc);doc.update=async(change,options)=>{assert.equal(change.ownership,undefined);assert.equal(Object.hasOwn(change,'folder'),false);return update(change,options);};
 await saveRecord(doc,{...meta(doc),name:'Edited',folderId:''},'<p>Second</p>',versionOf(doc));assert.equal(doc.pages[0].text.content,'<p>Second</p>');assert.equal(doc.name,'Edited');
});
test('existing native owners edit without GM regardless of section policies or pending legacy flags',async()=>{
 const {setRules}=setup();await nativeFolder('world');const doc=await createRecord({name:'Shared',section:'world'},'<p>Before</p>');doc.ownership.p=3;meta(doc).ownershipPending=true;const rules=defaultPolicies();rules.world={1:0,2:0};setRules(rules);player('p');await saveRecord(doc,{...meta(doc),name:'Updated',folderId:folderIdOf(doc)},'<p>After</p>',versionOf(doc));assert.equal(doc.pages[0].text.content,'<p>After</p>');
});
test('native page restrictions are enforced without sending drafts to any GM',async()=>{
 setup();const doc=await createRecord({name:'Pages',section:'world'},'');doc.ownership.p=3;doc.pages[0].ownership={default:-1,p:2};player('p');await assert.rejects(()=>saveRecord(doc,{...meta(doc),name:'No'},'Private draft',versionOf(doc)),/страницы/);assert.equal(doc.pages[0].text.content,'');
});
test('one-time upgrade grants editing to existing readers, preserves hidden entries/pages and unrelated documents',async()=>{
 setup();await provisionDiaries();const shared=await createRecord({name:'Shared',section:'world'},'<p>Keep</p>'),secret=await createRecord({name:'Secret',section:'world'},'Secret'),partial=await createRecord({name:'Partial',section:'world'},'Visible');secret.ownership={default:0,gm:3};await partial.createEmbeddedDocuments('JournalEntryPage',[{name:'GM secret',type:'text',ownership:{default:0,gm:3},text:{content:'Hidden'}}]);
 const other=new MockDocument({name:'Outside',ownership:{default:2}});game.journal.push(other);const privateDiary=game.journal.find(d=>meta(d)?.ownerId==='p'),before=structuredClone(privateDiary.ownership);
 const result=await migrateIndependentAccess();assert(result.updated>=2);assert(result.restricted>0);assert.equal(shared.ownership.p,3);assert.equal(secret.ownership.p,undefined);assert.equal(partial.ownership.p,2);assert.equal(other.ownership.default,2);assert.deepEqual(privateDiary.ownership,before);assert.equal(meta(shared).accessMode,'manual');assert.equal(shared.pages[0].text.content,'<p>Keep</p>');
 const permissions=game.settings.get('core','permissions');assert.deepEqual(permissions.JOURNAL_CREATE,[2,3,4,1]);assert.deepEqual(permissions.ACTOR_CREATE,[4]);assert.equal(game.settings.get(ID,'policies').world[1],3);const version=versionOf(shared);await migrateIndependentAccess();assert.equal(versionOf(shared),version);
});
test('upgrade repairs visible page OBSERVER grants for native journal owners while retaining explicitly closed pages',async()=>{
 setup();const doc=await createRecord({name:'Owned',section:'world'},'');doc.pages[0].ownership={default:-1,t:2,p:0};await migrateIndependentAccess();assert.equal(doc.pages[0].ownership.t,3);assert.equal(doc.pages[0].ownership.p,0);player('t');await saveRecord(doc,{...meta(doc),name:'Now editable'},'Saved offline',versionOf(doc));assert.equal(doc.pages[0].text.content,'Saved offline');
});
test('after the upgrade, manual ownership choices and core permission changes are never rewritten on reconnect',async()=>{
 setup();const doc=await createRecord({name:'Shared',section:'world'},'');await migrateIndependentAccess();doc.ownership.p=0;await game.settings.set('core','permissions',{JOURNAL_CREATE:[4]});await migrateIndependentAccess();assert.equal(doc.ownership.p,0);assert.deepEqual(game.settings.get('core','permissions').JOURNAL_CREATE,[4]);
});
test('private diary author edits offline while other players stay denied',async()=>{
 setup();await provisionDiaries();const doc=game.journal.find(d=>meta(d)?.ownerId==='p');player('p');const page=await saveDiary(doc,null,{name:'Day'},'Personal',versionOf(doc));await saveDiary(doc,page,{name:'Day updated'},'Personal edit',versionOf(doc));player('t');await assert.rejects(()=>saveDiary(doc,page,{name:'No'},'',versionOf(doc)),/только его автор/);
});

test('legacy pending upgrade validates the real owner and current section permissions',async()=>{
 for(const invalid of ['gm-author','not-owner','revoked']){
  const {setRules}=setup(),doc=await createRecord({name:'Legacy pending',section:'world'},'Private');doc.ownership={default:0,t:3};Object.assign(meta(doc),{accessMode:'section',ownershipPending:true,creatorId:invalid==='gm-author'?'gm':invalid==='not-owner'?'p':'t',rolePolicy:{1:3,2:3},managedOwnership:{default:3}});
  if(invalid==='revoked'){const rules=defaultPolicies();rules.world={1:0,2:0};setRules(rules);}
  await migrateIndependentAccess();assert.equal(doc.ownership.p,undefined);assert.equal(meta(doc).ownershipPending,false);assert.equal(meta(doc).accessMode,'manual');assert.equal(doc.pages[0].text.content,'Private');
 }
});
test('readers are never promoted to owners of journals with hidden GM secret blocks',async()=>{
 for(const html of ['<section class="secret"><p>GM secret</p></section>','<section class="s&#101;cret">Encoded secret</section>']){
  setup();const doc=await createRecord({name:'Partially public',section:'world'},html);await migrateIndependentAccess();assert.equal(doc.ownership.p,2);assert.equal(doc.pages[0].text.content,html);
 }
});

test('explicit page OBSERVER permission still protects secret text from a parent journal owner',async()=>{
 setup();const doc=await createRecord({name:'Secret page exception',section:'world'},'<section class="secret">GM only</section>');doc.ownership.p=3;doc.pages[0].ownership={default:-1,p:2};await migrateIndependentAccess();assert.equal(doc.pages[0].ownership.p,2);
});
