import http from 'node:http';import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {fileURLToPath} from 'node:url';
import {chromium,firefox,webkit} from 'playwright';
import {checkAtlas} from './browser-atlas.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),harness=await fs.readFile(path.join(root,'tests/browser-harness.html'));
const server=http.createServer(async(req,res)=>{try{const pathname=new URL(req.url,'http://localhost').pathname;if(pathname==='/'){res.setHeader('Content-Type','text/html');res.end(harness);return;}const data=await fs.readFile(path.join(root,pathname.replace('/modules/world-codex/','/')));res.setHeader('Content-Type',pathname.endsWith('.js')||pathname.endsWith('.mjs')?'text/javascript':pathname.endsWith('.css')?'text/css':pathname.endsWith('.svg')?'image/svg+xml':'text/plain');res.end(data);}catch{res.statusCode=404;res.end('not found');}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
async function ready(page,url,waitForRuntime=true){
 await page.goto(url);await page.waitForFunction(()=>window.testReady||window.harnessError);assert.equal(await page.evaluate(()=>window.harnessError),undefined);
 if(waitForRuntime){await page.waitForFunction(()=>game.modules.get('world-codex').api?.loader?.state==='ready');}
}
async function checkReferenceButtons(page,uuid){
 const before=await page.evaluate(()=>JSON.stringify(game.journal,(key,value)=>key==='parent'?undefined:value));
 await page.getByRole('button',{name:'Скопировать UUID',exact:true}).click();assert.equal(await page.evaluate(()=>copiedText),uuid);
 await page.getByRole('button',{name:'Скопировать ссылку Foundry',exact:true}).click();assert.equal(await page.evaluate(()=>copiedText),`@UUID[${uuid}]`);
 assert.equal(await page.evaluate(()=>JSON.stringify(game.journal,(key,value)=>key==='parent'?undefined:value)),before,'Copy must not write journals or permissions');
}
async function checkPortraitLoading(page){
 const started=Date.now();let imageRequests=0,releaseImage;const networkGate=new Promise(resolve=>releaseImage=resolve),imageURL='/assets/demo-map.svg?codex-image-performance';
 await page.route('**/assets/demo-map.svg?codex-image-performance',async route=>{imageRequests++;await networkGate;await route.fulfill({body:await fs.readFile(path.join(root,'assets/demo-map.svg')),contentType:'image/svg+xml'});});
 await page.evaluate(url=>{
  const hero=game.journal.get(fixture.heroId);window.originalPortrait=hero.getFlag('world-codex','data').image;hero.getFlag('world-codex','data').image=url;
  window.originalEnrich=foundry.applications.ux.TextEditor.implementation.enrichHTML;window.textGate=new Promise(resolve=>window.releaseText=resolve);
  foundry.applications.ux.TextEditor.implementation.enrichHTML=async(...args)=>{await textGate;return originalEnrich(...args);};
  window.openingPortrait=game.modules.get('world-codex').api.open(hero.uuid);
 },imageURL);
 try{
  // Neither slow text enrichment nor a pending image response may block the reader.
  await page.waitForFunction(url=>document.querySelector('#world-codex h1')?.textContent==='Remembered hero'&&document.querySelector('.wc-art img')?.getAttribute('src')===url,imageURL,{timeout:2500});
  console.log(`Reader mounted before text finished: ${Date.now()-started} ms`);await page.waitForFunction(()=>Boolean(document.querySelector('.wc-body-loading')));await page.locator('.wc-image-loading').waitFor({state:'visible'});
  await page.evaluate(()=>window.pendingPortrait=document.querySelector('.wc-art img'));
  for(let i=0;i<5;i++)await page.evaluate(()=>game.modules.get('world-codex').api.open());
  assert(await page.evaluate(()=>pendingPortrait===document.querySelector('.wc-art img')),'Unrelated redraws recreated the selected portrait');assert.equal(imageRequests,1,'Redraws started duplicate image requests');
  releaseImage();await page.waitForFunction(()=>document.querySelector('.wc-art img')?.naturalWidth>0);await page.locator('.wc-image-loading').waitFor({state:'detached'});
  assert.equal(await page.locator('.wc-body-loading').count(),1,'Image loading must not wait for text');
  // Leaving the record before slow enrichment finishes must discard its stale result.
  await page.evaluate(async()=>{foundry.applications.ux.TextEditor.implementation.enrichHTML=originalEnrich;await game.modules.get('world-codex').api.open(game.journal.get(fixture.recordId).uuid);releaseText();await openingPortrait;});
  await page.waitForFunction(()=>document.querySelector('#world-codex .wc-prose')?.textContent==='Find the camp.');assert.equal(await page.locator('#world-codex h1').textContent(),'Find the masks');
 }finally{
  releaseImage();await page.evaluate(async()=>{releaseText();foundry.applications.ux.TextEditor.implementation.enrichHTML=originalEnrich;game.journal.get(fixture.heroId).getFlag('world-codex','data').image=originalPortrait;await openingPortrait;});await page.unroute('**/assets/demo-map.svg?codex-image-performance');
 }
}
async function checkIndependentEditing(page,role){
 await page.evaluate(async()=>{game.users.get('gm').active=false;game.user.setFlag=async()=>{throw Error('Journal attempted to request GM');};await game.modules.get('world-codex').api.open(game.journal.get(fixture.heroId).uuid);});
 await page.getByRole('button',{name:'Редактировать',exact:true}).click();await page.getByLabel('Основной текст',{exact:true}).fill('Offline existing journal edit');await page.getByRole('button',{name:'Сохранить',exact:true}).click();await page.waitForFunction(()=>game.journal.get(fixture.heroId).pages[0].text.content==='Offline existing journal edit');await page.locator('#world-codex .wc-editor').waitFor({state:'detached'});
 for(const active of [false,true]){
  await page.evaluate(value=>game.users.get('gm').active=value,active);await page.getByRole('button',{name:'Журнал',exact:true}).click();await page.getByLabel('Название',{exact:true}).fill(`Native ${role} ${active}`);await page.getByLabel('Основной текст',{exact:true}).fill('Created without GM confirmation');await page.getByRole('button',{name:'Сохранить',exact:true}).click();
  await page.waitForFunction(name=>document.querySelector('#world-codex h1')?.textContent===name,`Native ${role} ${active}`);
  assert.deepEqual(await page.evaluate(()=>{const d=game.journal.find(d=>d.name===document.querySelector('#world-codex h1').textContent);return {owner:d.ownership[game.user.id],pending:d.getFlag('world-codex','data').ownershipPending,body:d.pages[0].text.content};}),{owner:3,pending:false,body:'Created without GM confirmation'});
 }
 await page.evaluate(async()=>{game.users.get('gm').active=false;await game.modules.get('world-codex').api.open(game.journal.get(fixture.heroId).uuid);});
}
const results=[];
async function checkNavigationLayout(page){
 const original=await page.locator('#world-codex').evaluate(el=>el.style.width);
 for(const width of [1120,900,700,500]){
  await page.locator('#world-codex').evaluate((el,width)=>el.style.width=`${width}px`,width);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const layout=await page.evaluate(()=>{const rect=selector=>{const el=document.querySelector(selector),r=el.getBoundingClientRect();return {width:r.width,height:r.height,left:r.left,right:r.right,top:r.top,scrollWidth:el.scrollWidth};};return {app:rect('#world-codex'),tabs:rect('.wc-tabs'),nav:rect('.wc-main-tabs'),diary:rect('.wc-diary-button'),heroes:rect('.wc-heroes-button'),shell:rect('.wc-shell'),top:rect('.wc-top')};});
  assert(layout.nav.width>layout.app.width/2,'Main navigation collapsed into a narrow column');assert(layout.tabs.height<160,'Navigation displaced the workspace');assert(layout.heroes.left>=layout.diary.right);assert(Math.abs(layout.diary.top-layout.heroes.top)<1);assert(layout.shell.height>layout.app.height/2);assert(layout.tabs.scrollWidth<=layout.tabs.width+1);assert(layout.top.scrollWidth<=layout.app.width+1);
 }
 await page.locator('#world-codex').evaluate((el,width)=>el.style.width=width,original);
}
try{
for(const [engine,name] of [[chromium,'Chromium'],[firefox,'Firefox'],[webkit,'WebKit']]){
 const browser=await engine.launch({headless:true,args:name==='Chromium'?['--no-sandbox']:[]});
 try{
  for(const role of ['p','t','gm']){
   const ctx=await browser.newContext(),page=await ctx.newPage(),runtimeRequests=[];page.on('request',r=>{if(new URL(r.url()).pathname==='/scripts/runtime.js')runtimeRequests.push(r.url());});await ready(page,base+'/?role='+role);assert.equal(runtimeRequests.length,1);assert(await page.locator('.world-codex-launcher').isVisible());assert.deepEqual(await page.evaluate(()=>{const d=game.journal.get(fixture.guardedId);return [d.ownership.p,d.ownership.t];}),[2,2],'Secret text must prevent promotion from reader to owner');
   if(role!=='gm'){assert.equal(await page.locator('.folder.wc-native').count(),0);assert.equal(await page.locator('.directory-list .directory-item').count(),1);}
   await page.locator('.world-codex-launcher').click();await page.waitForSelector('#world-codex');assert.equal(await page.locator('#world-codex h1').textContent(),'Find the masks');
   await checkNavigationLayout(page);await checkPortraitLoading(page);assert.equal(await page.locator(".wc-access-badge").count(),role==='gm'?1:0);
   await page.keyboard.press('j');await page.waitForSelector('#world-codex',{state:'detached'});await page.keyboard.press('j');await page.waitForSelector('#world-codex');
   await page.locator('#chat').focus();await page.keyboard.type('j');assert.equal(await page.locator('#chat').inputValue(),'j');assert(await page.locator('#world-codex').isVisible());await page.locator('#chat').blur();
   await page.evaluate(()=>game.keybindings.set('world-codex','open',[{key:'KeyK',modifiers:['SHIFT']}])) ;await page.keyboard.press('j');assert(await page.locator('#world-codex').isVisible());await page.keyboard.press('Shift+k');await page.waitForSelector('#world-codex',{state:'detached'});await page.keyboard.press('Shift+k');await page.waitForSelector('#world-codex');
   await page.evaluate(()=>new (game.settings.menus.get('world-codex.keybindings').type)().render());assert.deepEqual(await page.evaluate(()=>keybindingOptions),{initialCategory:'world-codex'});
   await page.evaluate(()=>paintDirectory());assert.equal(await page.locator('.world-codex-launcher').count(),1);
   if(role==='gm'){
    // Browser-native DataTransfer with the real folder handlers and persisted tree.
    const second=await page.evaluate(async()=>{const store=await import('/scripts/store.js');const f=await store.saveFolder('quests','Later');await game.modules.get('world-codex').api.open();return f.id;});
    const dragFolder=async(id,targetId,ratio)=>{
     const data=await page.evaluateHandle(()=>new DataTransfer()),source=page.locator(`summary[data-codex-folder="${id}"]`),target=targetId?page.locator(`summary[data-codex-folder="${targetId}"]`):page.locator('.wc-root-drop');
     const rect=await target.boundingBox(),clientY=rect.y+rect.height*ratio;
     await source.dispatchEvent('dragstart',{dataTransfer:data});await target.dispatchEvent('dragover',{dataTransfer:data,clientY});assert.equal(await target.getAttribute('data-folder-drop'),!targetId?'inside':ratio<0.25?'before':ratio>0.75?'after':'inside');await target.dispatchEvent('drop',{dataTransfer:data,clientY});await data.dispose();
    };
    await dragFolder(second,await page.evaluate(()=>fixture.folderId),0.1);
    await page.waitForFunction(id=>document.querySelector('.wc-tree > details')?.dataset.codexFolder===id,second);
    await dragFolder(second,await page.evaluate(()=>fixture.folderId),0.5);
    await page.waitForFunction(id=>{const f=game.folders.get(id);return (f.folder?.id||f.folder)===fixture.folderId;},second);
    await page.waitForSelector(`details[data-codex-folder="${await page.evaluate(()=>fixture.folderId)}"] > details[data-codex-folder="${second}"]`);
    await dragFolder(second,null,0.5);await page.waitForSelector(`.wc-tree > details[data-codex-folder="${second}"]`);await page.waitForFunction(id=>{const f=game.folders.get(id),root=game.folders.get(fixture.folderId);return (f.folder?.id||f.folder)===(root.folder?.id||root.folder);},second);
    // Remove the extra empty folder so the following original context-menu case targets the fixture.
    await page.evaluate(async id=>{const store=await import('/scripts/store.js');await store.deleteFolder(game.folders.get(id));await game.modules.get('world-codex').api.open();},second);
    await page.locator('.wc-page[data-record]').first().click({button:'right'});await page.getByRole('button',{name:'Настроить доступ',exact:true}).click();assert(await page.evaluate(()=>Boolean(window.ownershipDialog?.document)));
    await page.locator('summary[data-codex-folder]').first().click({button:'right'});await page.getByRole('button',{name:'Удалить папку',exact:true}).click();await page.waitForFunction(()=>!game.folders.get(fixture.folderId));assert(await page.evaluate(()=>Boolean(game.journal.get(fixture.recordId))));
    await page.locator('.wc-page[data-record]').first().click({button:'right'});await page.getByRole('button',{name:'Удалить запись',exact:true}).click();await page.waitForFunction(()=>!game.journal.get(fixture.recordId));
   }else{await page.locator('.wc-page[data-record]').first().click({button:'right'});assert.equal(await page.locator('#test-menu').count(),0);}
   await page.locator('.wc-heroes-button').click();await page.waitForFunction(()=>document.querySelector('#world-codex h1')?.textContent==='Remembered hero');assert.equal(await page.locator('.wc-main-tabs > button').count(),7);assert.equal(await page.locator('.wc-heroes-button').getAttribute('aria-pressed'),'true');assert.equal(await page.locator('.wc-main-tabs').getByText('Герои',{exact:true}).count(),0);
   await page.locator('.wc-diary-button').click();await page.waitForFunction(()=>document.querySelector('.wc-diary-button')?.getAttribute('aria-pressed')==='true');await page.locator('.wc-heroes-button').click();await page.waitForFunction(()=>document.querySelector('#world-codex h1')?.textContent==='Remembered hero');
   await page.locator('.wc-art img.wc-framed-image').waitFor({state:'visible'});
   assert.equal(await page.locator('.wc-access-badge').count(),role==='gm'?1:0);
   await page.locator('.wc-image-open').click();assert.deepEqual(await page.evaluate(()=>({src:imagePopout.src,uuid:imagePopout.uuid,title:imagePopout.window.title})),{src:'/assets/demo-map.svg',uuid:await page.evaluate(()=>game.journal.get(fixture.heroId).uuid),title:'Remembered hero'});
   await page.getByRole('button',{name:'Редактировать',exact:true}).click();await checkReferenceButtons(page,await page.evaluate(()=>game.journal.get(fixture.heroId).uuid));assert.equal(await page.locator('#world-codex .wc-frame-preview').count(),0);assert.equal(await page.locator('#world-codex input[aria-label="Изображение"]').count(),0);
   const original=await page.evaluate(()=>structuredClone(game.journal.get(fixture.heroId).getFlag('world-codex','data').imageFrame));
   await page.getByRole('button',{name:'Редактировать изображение',exact:true}).click();await page.locator('.wc-crop-source').waitFor({state:'visible'});await page.locator('.wc-frame-preview img').waitFor({state:'visible'});
   const dialog=page.locator('#world-codex-image-editor');assert(await dialog.isVisible());
   await dialog.getByRole('button',{name:'Уменьшить рамку',exact:true}).click();await dialog.getByRole('button',{name:'Отмена',exact:true}).click();await dialog.waitFor({state:'detached'});
   assert.deepEqual(await page.evaluate(()=>game.journal.get(fixture.heroId).getFlag('world-codex','data').imageFrame),original);
   await page.getByRole('button',{name:'Редактировать изображение',exact:true}).click();await page.locator('.wc-crop-source').waitFor({state:'visible'});
   const range=page.locator('[data-frame-control="zoom"]');assert.equal(await range.inputValue(),'1');await range.evaluate(el=>{el.value='2';el.dispatchEvent(new Event('input',{bubbles:true}));});
   const selection=page.locator('.wc-crop-selection');let rect=await selection.boundingBox();assert(Math.abs(rect.width/rect.height-5/6)<0.001);
   const beforePan=await page.locator('.wc-frame-preview img').evaluate(el=>el.style.left);await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);await page.mouse.down();await page.mouse.move(rect.x+rect.width/2+20,rect.y+rect.height/2+15,{steps:4});await page.mouse.up();
   const movedPreview=await page.locator('.wc-frame-preview img').evaluate(el=>el.style.left);assert.notEqual(movedPreview,beforePan);
   for(const corner of ['nw','ne','sw','se']){
    const handle=await page.locator('.wc-crop-'+corner).boundingBox(),before=Number(await range.inputValue()),sx=corner.includes('e')?1:-1,sy=corner.includes('s')?1:-1;
    await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);await page.mouse.down();await page.mouse.move(handle.x+handle.width/2+sx*8,handle.y+handle.height/2+sy*9.6,{steps:3});await page.mouse.up();assert(Number(await range.inputValue())<before);
    rect=await selection.boundingBox();assert(Math.abs(rect.width/rect.height-5/6)<0.001);
   }
   await selection.focus();const beforeKey=await page.locator('.wc-frame-preview img').evaluate(el=>el.style.left);await page.keyboard.press('ArrowRight');assert.notEqual(await page.locator('.wc-frame-preview img').evaluate(el=>el.style.left),beforeKey);
   for(const width of [850,500]){
    await dialog.evaluate((el,w)=>el.style.width=w+'px',width);await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const layout=await dialog.evaluate(el=>{const stage=el.querySelector('.wc-crop-stage').getBoundingClientRect(),actions=el.querySelector('.wc-image-actions').getBoundingClientRect(),root=el.getBoundingClientRect();return {stage:stage.height,overflow:el.querySelector('.wc-image-dialog').scrollWidth>root.width,actionsBottom:actions.bottom,bottom:root.bottom};});assert(layout.stage>150);assert(!layout.overflow);assert(layout.actionsBottom<=layout.bottom+1);
   }
   const preview=await page.locator('.wc-frame-preview img').evaluate(el=>({width:el.style.width,height:el.style.height,left:el.style.left,top:el.style.top}));
   await dialog.getByRole('button',{name:'Применить',exact:true}).click();await dialog.waitFor({state:'detached'});
   assert.deepEqual(await page.evaluate(()=>game.journal.get(fixture.heroId).getFlag('world-codex','data').imageFrame),original,'Apply must not write the journal until Save');
   await page.getByRole('button',{name:'Сохранить',exact:true}).click();await page.locator('#world-codex .wc-editor').waitFor({state:'detached'});await page.locator('.wc-art img.wc-framed-image').waitFor({state:'visible'});
   assert.deepEqual(await page.locator('.wc-art img.wc-framed-image').evaluate(el=>({width:el.style.width,height:el.style.height,left:el.style.left,top:el.style.top})),preview);
   assert.equal(await page.locator('.wc-access-badge').count(),role==='gm'?1:0);

   if(role==='gm'){
    await page.getByRole('button',{name:'Редактировать',exact:true}).click();await page.getByRole('button',{name:'Редактировать изображение',exact:true}).click();await page.locator('.wc-crop-source').waitFor({state:'visible'});
    await dialog.getByLabel('Изображение',{exact:true}).fill('/assets/icons/city.svg');await dialog.getByLabel('Изображение',{exact:true}).blur();await page.waitForFunction(()=>{const img=document.querySelector('.wc-crop-source');return img?.getAttribute('src')==='/assets/icons/city.svg'&&img.naturalWidth>0&&!img.hidden;});
    await dialog.getByRole('button',{name:'Применить',exact:true}).click();await dialog.waitFor({state:'detached'});await page.getByRole('button',{name:'Сохранить',exact:true}).click();await page.locator('.wc-image-open img').waitFor({state:'visible'});assert.equal(await page.locator('.wc-image-open img').getAttribute('src'),'/assets/icons/city.svg');
    const click=label=>page.getByRole('button',{name:label,exact:true}).click();
    await click('Редактировать');await click('Редактировать изображение');
    await dialog.locator('.wc-crop-source').waitFor({state:'visible'});
    await click('Панорама');
    const wide=await selection.boundingBox();assert(Math.abs(wide.width/wide.height-4)<0.01);
    await click('Применить');await click('Сохранить');
    await page.locator('[data-layout="panorama"] .wc-art[data-image-state="ready"]').waitFor();
    const cover=await page.locator('.wc-cover .wc-art').boundingBox();
    assert(Math.abs(cover.width/cover.height-4)<0.01);
    await click('Редактировать');await click('Редактировать изображение');
    assert.equal(await dialog.getByRole('button',{name:'Панорама'}).getAttribute('aria-pressed'),'true');
    await click('Убрать изображение');await click('Сохранить');
    await page.locator('[data-layout="plain"] .wc-facts').waitFor();
    assert.equal(await page.locator('.wc-art,.wc-aside').count(),0);
    assert.equal(await page.evaluate(()=>game.journal.get(fixture.heroId).getFlag('world-codex','data').image),'');
   }
   if(role==='gm'){
    await page.evaluate(async()=>{const store=await import('/scripts/store.js');const doc=await store.createRecord({name:'Full map',section:'maps',image:'/assets/demo-map.svg'},'');await game.modules.get('world-codex').api.open(doc.uuid);});
    await page.getByRole('button',{name:'Свойства',exact:true}).click();await checkReferenceButtons(page,await page.evaluate(()=>game.journal.find(d=>d.name==='Full map').uuid));assert(await page.getByLabel('Изображение карты',{exact:true}).isVisible());assert.equal(await page.locator('.wc-edit-image:visible').count(),0);
    await page.getByLabel('Изображение карты',{exact:true}).fill('/assets/icons/city.svg');await page.getByRole('button',{name:'Сохранить',exact:true}).click();await page.locator('.wc-map-image').waitFor({state:'visible'});assert.equal(await page.locator('.wc-map-image').getAttribute('src'),'/assets/icons/city.svg');
   }
   if(role!=='gm'){
    await checkIndependentEditing(page,role);await page.locator('.wc-diary-button').click();await page.getByRole('button',{name:'Редактировать',exact:true}).click();await checkReferenceButtons(page,await page.evaluate(()=>game.journal.find(d=>d.getFlag('world-codex','data')?.ownerId===game.user.id).pages[0].uuid));
    await page.getByRole('button',{name:'Отмена',exact:true}).click();await page.getByRole('button',{name:'Запись',exact:true}).click();assert(await page.getByRole('button',{name:'Скопировать UUID',exact:true}).isDisabled());assert(await page.getByRole('button',{name:'Скопировать ссылку Foundry',exact:true}).isDisabled());
   }else{
    await page.locator('.wc-heroes-button').click();await page.getByRole('button',{name:'Журнал',exact:true}).click();assert(await page.getByRole('button',{name:'Скопировать UUID',exact:true}).isDisabled());
   }
   assert.deepEqual(await page.evaluate(()=>errors),[]);results.push({browser:name,case:`fresh ${role}: launch, hide, typing, rebind, menus, GM-only access badges, heroes, separate image editor, crop controls, cancellation, save, native image opening, copy UUID/reference, unsaved record guards, nonblocking portraits and one request across five redraws, native offline edit/create and stale online GM guard`,passed:true});await ctx.close();
  }
  const atlas=await browser.newPage();
  await ready(atlas,base+'/?role=gm');
  await checkAtlas(atlas);
  results.push({browser:name,case:'atlas label links, permissions, pan during zoom and fixed pin size',passed:true});
  await atlas.close();
  const ctx=await browser.newContext(),failed=await ctx.newPage();let attempts=0;
  await failed.route('**/scripts/runtime.js?*',async route=>{attempts++;if(attempts<=2)await route.fulfill({status:429,body:'Too Many Requests',contentType:'text/plain'});else await route.continue();});
  await ready(failed,base+'/',false);assert(await failed.evaluate(()=>game.ready));
  await failed.waitForFunction(()=>game.modules.get('world-codex').api.loader.state==='retrying');assert.equal(attempts,1);
  await failed.keyboard.press('j');await failed.waitForFunction(()=>game.modules.get('world-codex').api.loader.state==='ready',{},{timeout:30000});await failed.waitForSelector('#world-codex');assert.equal(attempts,3);assert.equal(await failed.evaluate(()=>game.modules.get('world-codex').api.loadError),null);assert.deepEqual(await failed.evaluate(()=>errors),[]);
  results.push({browser:name,case:'ready remains available through two 429 failures, then runtime recovers without reload',passed:true});await ctx.close();

 }finally{await browser.close();}
}
console.log(JSON.stringify(results,null,2));assert(results.some(r=>r.passed),'No browser engine ran');
}finally{server.close();}
