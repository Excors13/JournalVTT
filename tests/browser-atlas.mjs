import assert from "node:assert/strict";

export async function checkAtlas(page){
  // Check repeated searches and permission changes using the same cached page.
  const access=await page.evaluate(async()=>{
    const {searchRecords}=await import("/scripts/experience.js");
    const {MockDocument}=await import("/tests/fixtures.mjs");
    const doc=new MockDocument({name:"Test",ownership:{p:2},pages:[{name:"Text",text:{
      content:'<p>публичное</p><section class="secret">тайное</section><section class="secret revealed">раскрыто</section><script>скрипт</script>'
    }}]});
    const cache=new WeakMap(),original=game.user;
    const find=query=>searchRecords([{doc,meta:{section:"quests"}}],query,cache).length;
    try{
      const values=[find("тайное"),find("скрипт")];
      game.user=game.users.get("p");
      values.push(find("тайное"),find("раскрыто"),find("публичное"));
      doc.pages[0].ownership.p=0;values.push(find("публичное"));
      doc.pages[0].ownership.p=2;doc.pages[0].text.content="<p>замена</p>";
      values.push(find("публичное"),find("замена"));
      doc.ownership.p=1;values.push(find("замена"));
      return values;
    }finally{game.user=original;}
  });
  assert.deepEqual(access,[1,0,0,1,1,0,0,1,0]);
  const [uuid,pageUuid]=await page.evaluate(async()=>{
    const store=await import("/scripts/store.js");
    const doc=await store.createRecord({name:"Atlas",section:"maps",image:"/assets/demo-map.svg"},"");
    const target=game.journal.get(fixture.recordId),uuid=target.uuid;
    const secret=await JournalEntry.create({name:"Private",ownership:{default:0},pages:[]});
    await store.saveMap(doc,{
      labels:[
        {id:"main",x:.5,y:.5,text:"Сильвермир\nОзеро",angle:25},
        {id:"secret",x:.3,y:.3,text:"Forest",uuid:secret.uuid},
        {id:"hidden",x:.3,y:.7,text:"Hidden",hidden:true,uuid},
        {id:"lost",x:.7,y:.3,text:"Missing",uuid:"JournalEntry.missing"}
      ],
      pins:[{id:"pin",name:"City",type:"city",uuid,x:.64,y:.5}]
    },store.versionOf(doc));
    await game.modules.get("world-codex").api.open(doc.uuid);
    return [uuid,target.pages[0].uuid];
  });
  const button=name=>page.getByRole("button",{name,exact:true});
  const label=page.locator('[data-label="main"]'),pin=page.locator('[data-pin="pin"]');
  const journal=page.locator('.wc-modal-fields select[aria-label="Журнал"]');
  const uuidField=page.getByLabel("UUID журнала или текстовой страницы",{exact:true});
  const preview=page.locator(".wc-map-preview"),image=page.locator(".wc-map-image");
  await pin.waitFor();await image.waitFor();
  assert.equal(await label.evaluate(n=>n.tagName),"SPAN");
  assert.equal(await pin.getAttribute("data-tooltip"),"City");
  const viewport=page.viewportSize();
  await page.setViewportSize({width:1920,height:1080});
  const measure=async()=>{
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const a=await image.boundingBox(),b=await label.boundingBox();
    return {image:a.width,width:b.width/a.width,height:b.height/a.height,pin:(await pin.boundingBox()).width};
  };
  const small=await measure();
  await button("Кодекс на весь экран").click();
  const expanded=await measure();
  await button("Карта на весь экран").click();
  await page.waitForFunction(()=>document.fullscreenElement);
  const full=await measure();
  assert(small.image<expanded.image&&expanded.image<full.image);
  for(const sample of [expanded,full]){
    assert(Math.abs(sample.width-small.width)<.00001,"constant label width relative to image");
    assert(Math.abs(sample.height-small.height)<.00001,"constant label height relative to image");
    assert(Math.abs(sample.pin-small.pin)<.1,"constant screen size for pin");
  }
  await button("Редактировать карту").click();
  await pin.click();
  assert.equal(await journal.count(),0);
  await pin.dblclick();
  assert.equal(await page.getByLabel("Название",{exact:true}).inputValue(),"City");
  await page.getByLabel("Название",{exact:true}).fill("Анбенкост");
  await button("Сохранить").click();
  await journal.waitFor({state:"detached"});
  assert.equal(await pin.getAttribute("data-tooltip"),"Анбенкост");
  assert(await page.evaluate(()=>Boolean(document.fullscreenElement)));
  await label.dblclick();
  assert.equal(await page.getByLabel("Размер, px при 100%").getAttribute("min"),"4");
  await button("Отмена").click();
  await button("Готово").click();
  await page.evaluate(()=>document.exitFullscreen());
  await button("Вернуть размер окна").click();
  await page.setViewportSize(viewport);
  await measure();
  const edit=async()=>{
    await button("Редактировать карту").click();
    await label.click();
    await button("Свойства подписи").click();
  };
  const save=async()=>{
    await button("Сохранить").click();
    await journal.waitFor({state:"detached"});
    await button("Готово").click();
    await pin.waitFor();
  };
  await edit();
  await journal.selectOption(uuid);
  assert.equal(await uuidField.inputValue(),uuid);
  await save();
  assert.equal(await label.evaluate(n=>n.tagName),"BUTTON");
  await label.click();
  assert.match(await preview.innerText(),/Find the camp/);
  await button("Открыть журнал").click();
  await button("К карте").click();
  await pin.waitFor();
  await pin.click();
  assert.match(await preview.innerText(),/Find the camp/);
  await button("К карте").click();
  const pinWidth=(await pin.boundingBox()).width;
  const aligned=async()=>{
    const a=await image.boundingBox(),b=await label.boundingBox(),p=await pin.boundingBox();
    assert(Math.abs(a.x+a.width*.5-b.x-b.width/2)<.3);
    assert(Math.abs(a.y+a.height*.5-b.y-b.height/2)<.3);
    assert(Math.abs(a.x+a.width*.64-p.x-p.width/2)<.3);
    assert(Math.abs(p.width-pinWidth)<.3);
  };
  for(let i=0;i<8;i++){await button("Увеличить масштаб").click();await aligned();}
  await button("Вписать карту").click();
  await button("Увеличить масштаб").click();
  const {x,y,width,height}=await label.boundingBox(),mx=x+width/2,my=y+height/2;
  await page.mouse.move(mx,my);await page.mouse.down();
  await page.mouse.move(mx+30,my+15,{steps:4});
  await label.evaluate(n=>{
    const r=n.getBoundingClientRect();
    n.dispatchEvent(new WheelEvent("wheel",{bubbles:true,cancelable:true,clientX:r.x+r.width/2,clientY:r.y+r.height/2,deltaY:-90}));
  });
  const before=await image.boundingBox();
  await page.mouse.move(mx+40,my+15);await page.mouse.up();
  const after=await image.boundingBox();
  assert(Math.abs(after.x-before.x-10)<1,"pan must continue from zoomed coordinates");
  await aligned();
  assert.equal(await preview.count(),0);
  await button("Вписать карту").click();
  await edit();
  await uuidField.evaluate((n,uuid)=>{
    const dataTransfer=new DataTransfer();
    dataTransfer.setData("text/plain",JSON.stringify({uuid}));
    n.dispatchEvent(new DragEvent("drop",{dataTransfer,bubbles:true,cancelable:true}));
  },pageUuid);
  assert.equal(await journal.inputValue(),pageUuid);
  await save();
  await label.click();
  assert.match(await preview.innerText(),/Find the camp/);
  await button("К карте").click();
  await edit();await journal.selectOption("");
  assert.equal(await uuidField.inputValue(),"");
  await save();
  assert.equal(await label.evaluate(n=>n.tagName),"SPAN");
  await button("Легенда").click();
  assert.equal(await page.locator(".wc-legend-item").count(),21);
  await button("Закрыть легенду").click();
  await button("Редактировать карту").click();
  const original=await label.boundingBox();
  await page.mouse.move(original.x+original.width/2,original.y+original.height/2);
  await page.mouse.down();
  await page.mouse.move(original.x+original.width/2-30,original.y+original.height/2+20,{steps:5});
  await page.mouse.up();
  await page.waitForFunction(()=>game.journal.find(d=>d.name==="Atlas").getFlag("world-codex","data").map.labels[0].x<.5);
  await button("Готово").click();
  await image.waitFor();
  const shifted=await label.boundingBox();
  assert(Math.abs(shifted.x-original.x+30)<1&&Math.abs(shifted.y-original.y-20)<1);
  assert.equal(await journal.count(),0);
  await button("Редактировать карту").click();
  await button("Добавить метку").click();
  const stage=page.locator(".wc-map-stage");
  await stage.click({position:{x:105,y:195}});
  await page.getByLabel("Название",{exact:true}).fill("Брод");
  assert.equal(await uuidField.inputValue(),"");
  await save();
  const ford=page.locator('.wc-map-pin[aria-label^="Брод"]');
  await ford.waitFor();
  assert.equal(await ford.evaluate(n=>n.tagName),"SPAN");
  assert.equal(await ford.getAttribute("data-tooltip"),"Брод");
  await ford.click();
  assert.equal(await preview.count(),0);
  await button("Редактировать карту").click();
  await button("Увеличить масштаб").click();
  await label.click();
  const frame=page.locator(".wc-label-frame");
  await frame.waitFor();
  const center=async loc=>{
    const b=await loc.boundingBox();
    return [b.x+b.width/2,b.y+b.height/2];
  };
  const initial=await center(label);
  const gesture=async(key,scale,turn=0,cancel=false)=>{
    const [x,y]=await center(label),[hx,hy]=await center(frame.locator('[data-handle="'+key+'"]'));
    const dx=hx-x,dy=hy-y;
    await page.mouse.move(hx,hy);await page.mouse.down();
    await page.mouse.move(x+scale*(dx*Math.cos(turn)-dy*Math.sin(turn)),y+scale*(dy*Math.cos(turn)+dx*Math.sin(turn)),{steps:8});
    if(cancel)await page.keyboard.press("Escape");
    await page.mouse.up();
    await frame.waitFor();
    const [ax,ay]=await center(label);
    assert(Math.hypot(ax-initial[0],ay-initial[1])<1,"stable centre "+JSON.stringify({initial,ax,ay,key}));
  };
  const saved=()=>page.evaluate(()=>game.journal.find(d=>d.name==="Atlas").getFlag("world-codex","data").map.labels[0]);
  const orig=await saved();
  const plane=await image.elementHandle();
  await gesture("rotate",1,Math.PI/2);
  assert(Math.abs((await saved()).angle-orig.angle-90)<=1);
  await gesture("se",1.5);
  assert(Math.abs((await saved()).size-orig.size*1.5)<=1);
  await gesture("e",.75);
  const adjusted=await saved();
  assert(await plane.evaluate(n=>n.isConnected),"transform should preserve map viewport");
  assert(adjusted.width>36);
  await gesture("rotate",1,-1,true);
  assert.deepEqual(await saved(),adjusted);
  await label.dblclick();
  assert.equal(await page.getByLabel("Ширина, px при 100%").inputValue(),String(adjusted.width));
  await button("Отмена").click();
  await gesture("se",.05);
  assert.equal((await saved()).size,4);
  await label.dblclick();
  assert.equal(await page.getByLabel("Размер, px при 100%").inputValue(),"4");
  await page.getByLabel("Размер, px при 100%").fill("6");
  await save();
  assert.equal((await saved()).size,6);
  assert.equal(await frame.count(),0);
  assert.equal(await label.evaluate(n=>n.style.width),(await saved()).width+"px");
  await page.evaluate(async()=>{
    const doc=game.journal.find(d=>d.name==="Atlas");
    await doc.update({ownership:{p:2}});
    game.user=game.users.get("p");
    await game.modules.get("world-codex").api.open(doc.uuid);
  });
  await page.locator('span[data-label="secret"]').waitFor();
  await ford.waitFor();
  assert.equal(await page.locator('[data-label="hidden"]').count(),0);
  assert.equal(await page.locator('span[data-label="lost"]').count(),1);
  assert.deepEqual(await page.evaluate(()=>errors),[]);
}
