import {ID,LABEL_MIN_SIZE,PIN_GROUPS,PIN_TYPES,clamp,cleanMap,copy,uid} from "./model.js";
import {meta,readable,editable,saveMap,versionOf,getBody,textPage} from "./store.js";
import {node,icon,button,field,selectField,enrichedBody,activateLinks,report} from "./dom.js";
import {CodexForm} from "./form-app.js";

export function mapGlyph(type){
  const img=node("img","wc-map-glyph");
  const key=Object.hasOwn(PIN_TYPES,type)?type:"interest";
  img.src=`modules/${ID}/assets/icons/${key}.svg?v=2.0.5`;
  img.alt="";img.draggable=false;img.setAttribute("aria-hidden","true");return img;
}
// The static key never reads the journal, so it cannot disclose secret locations.
export function pinCatalogue(draft=null){
  const root=node("div",draft?"wc-pin-picker":"wc-legend-list"),choices=[];
  for(const [heading,types] of PIN_GROUPS){
    const group=node("section","wc-symbol-group");
    const list=node("div",draft?"wc-pin-types":"wc-legend-items");
    group.append(node("h3","",heading),list);
    for(const [key,title] of Object.entries(types)){
      if(!draft){
        const row=node("div","wc-legend-item");
        row.append(mapGlyph(key),node("span","",title));list.append(row);
        continue;
      }
      const option=button(title,()=>{
        draft.type=key;
        for(const other of choices)other.setAttribute("aria-pressed",String(other===option));
      },{cls:"wc-pin-type"});
      option.dataset.type=key;
      option.setAttribute("aria-pressed",String(draft.type===key));
      option.prepend(mapGlyph(key));choices.push(option);list.append(option);
    }
    root.append(group);
  }
  return root;
}

export async function journalTarget(uuid){
  if(typeof uuid!=="string"||!uuid||uuid.length>1000)return null;
  try{const doc=await fromUuid(uuid);if(!doc||!["JournalEntry","JournalEntryPage"].includes(doc.documentName)||!readable(doc))return null;return doc;}catch{return null;}
}
const isLabelTarget=doc=>Boolean(doc&&(doc.documentName==="JournalEntry"||doc.type==="text"));
const targetEntry=doc=>doc.documentName==="JournalEntryPage"?doc.parent:doc;
const targetBody=doc=>doc.documentName==="JournalEntryPage"?(doc.type==="text"?doc.text?.content||"":""):getBody(doc);

/** Coordinates are normalized to the image. Zoom/pan are local to each application. */
export class MapView {
  constructor(app,doc,state){this.app=app;this.doc=doc;this.state=state;this.data=cleanMap(meta(doc).map);this.editing=Boolean(state.editing&&editable(doc));this.placing=null;this.dead=false;this.previews=0;this.previewId=0;this.targets=new Map();this.roots=[];this.build();}
  build(){
    this.root=node("div","wc-map-view");const toolbar=node("div","wc-map-toolbar"),heading=node("h2","",this.doc.name),actions=node("div","wc-actions");toolbar.append(heading,actions);
    if(editable(this.doc)){this.editButton=button(this.editing?"Готово":"Редактировать карту",()=>{this.editing=!this.editing;this.state.editing=this.editing;this.placing=null;this.closePreview();this.syncEditing();if(this.editing)this.drawLabels();this.drawPins().catch(report);},{icon:"pen"});actions.append(this.editButton);}
    actions.append(button("",()=>this.fullscreen(),{icon:"expand",title:"Карта на весь экран"}));this.root.append(toolbar);
    this.stage=node("div","wc-map-stage");this.stage.setAttribute("aria-label",`Карта ${this.doc.name}. Масштаб — колесо или кнопки, перемещение — перетаскивание.`);
    this.image=node("img","wc-map-image");this.image.alt=this.doc.name;this.image.draggable=false;
    this.labels=node("div","wc-map-labels");this.pins=node("div","wc-map-pins");
    this.plane=node("div","wc-map-plane");
    this.plane.append(this.image,this.labels,this.pins);this.stage.append(this.plane);this.root.append(this.stage);
    this.bar=node("div","wc-map-addbar");this.hint=node("span","wc-note","Двойной щелчок по метке или подписи — свойства");
    this.addPin=button("Добавить метку",()=>this.place("pin"),{icon:"map-pin"});this.addLabel=button("Добавить подпись",()=>this.place("label"),{icon:"font"});this.settings=button("Свойства подписи",()=>this.editLabel(this.selection.item),{icon:"pen",title:"Свойства подписи"});
    this.settings.hidden=true;
    this.bar.append(this.hint,this.settings,this.addPin,this.addLabel);this.stage.append(this.bar);
    const zoom=node("div","wc-map-zoom");this.zoomText=node("span","","100%");zoom.append(button("",()=>this.zoom(1/1.25),{icon:"minus",title:"Уменьшить масштаб"}),this.zoomText,button("",()=>this.zoom(1.25),{icon:"plus",title:"Увеличить масштаб"}),button("",()=>this.fit(),{icon:"compress",title:"Вписать карту"}));this.stage.append(zoom);
    this.buildLegend();
    this.empty=node("div","wc-map-empty","Выберите изображение карты в свойствах страницы.");this.stage.append(this.empty);
    this.image.addEventListener("load",()=>{if(this.dead)return;this.w=this.image.naturalWidth;this.h=this.image.naturalHeight;this.empty.hidden=true;if(this.state.image!==meta(this.doc).image){this.state.image=meta(this.doc).image;this.state.zoom=1;this.state.x=null;this.state.y=null;}this.position();});
    this.image.addEventListener("error",()=>{this.empty.hidden=false;this.empty.textContent="Не удалось загрузить изображение. Проверьте путь и доступ к файлу.";});
    const path=meta(this.doc).image;if(path){this.image.src=path;this.empty.hidden=true;}else this.image.hidden=true;
    this.stage.addEventListener("pointerdown",e=>{
      if(!this.w||!e.isPrimary||e.button!==0||e.target.closest(".wc-map-preview,.wc-map-legend,.wc-map-zoom,.wc-map-addbar"))return;
      const link=!this.editing&&e.target.closest("button.wc-map-label");
      if(!link&&e.target.closest("button"))return;
      this.selectLabel(null);
      const {x,y}=this.local(e);
      if(this.placing){
        const point=this.point(x,y),kind=this.placing;
        this.placing=null;this.syncEditing();
        kind==="pin"?this.editPin(point):this.editLabel(point);return;
      }
      this.suppressClick=null;
      this.pan={id:e.pointerId,x,y,link};
      (link||this.stage).setPointerCapture(e.pointerId);
    });
    this.stage.addEventListener("pointermove",e=>{
      const pan=this.pan;
      if(!pan||pan.id!==e.pointerId)return;
      const {x,y}=this.local(e);
      if(pan.link&&!this.suppressClick){
        if(Math.hypot(x-pan.x,y-pan.y)<=4)return;
        this.suppressClick=pan.link;
      }
      // Apply deltas to the current camera, including any zoom since the last move.
      this.state.x+=x-pan.x;this.state.y+=y-pan.y;
      pan.x=x;pan.y=y;this.position();
    });
    for(const name of ["pointerup","pointercancel","lostpointercapture"])this.stage.addEventListener(name,e=>{
      if(this.pan?.id===e.pointerId)this.pan=null;
    });
    this.stage.addEventListener("wheel",e=>{
      if(e.target.closest(".wc-map-preview,.wc-map-legend,.wc-legend-toggle"))return;
      e.preventDefault();if(this.cancelTransform)return;
      const {x,y}=this.local(e);
      this.zoom(e.deltaY<0?1.12:1/1.12,x,y);
    },{passive:false});
    this.root.addEventListener("fullscreenchange",()=>{
      if(document.fullscreenElement!==this.root)this.releaseEditors();
    });
    this.root.addEventListener("keydown",e=>{
      if(e.target.closest(".world-codex-window")?.parentElement===this.root)return;
      if(e.key!=="Escape")return;
      if(this.cancelTransform||(this.selection&&this.legend.hidden)){
        e.stopPropagation();e.preventDefault();
        if(this.cancelTransform)this.cancelTransform();else this.selectLabel(null);
        return;
      }
      if(!this.legend.hidden){
        e.stopPropagation();e.preventDefault();this.toggleLegend(false);return;
      }
      this.placing=null;this.closePreview();this.syncEditing();
    });
    this.observer=new ResizeObserver(()=>this.position());this.observer.observe(this.stage);this.syncEditing();if(this.editing)this.drawLabels();this.drawPins().catch(report);
  }
  buildLegend(){
    const panel=this.legend=node("section","wc-map-legend");
    panel.id="wc-legend-"+uid();panel.hidden=true;
    panel.setAttribute("aria-label","Легенда карты");
    const toggle=this.legendButton=button("Легенда",()=>this.toggleLegend(panel.hidden),{
      cls:"wc-legend-toggle",icon:"map"
    });
    toggle.setAttribute("aria-expanded","false");
    toggle.setAttribute("aria-controls",panel.id);
    const header=node("header","wc-legend-header");
    this.legendClose=button("",()=>this.toggleLegend(false),{icon:"xmark",title:"Закрыть легенду"});
    header.append(node("h2","","Легенда карты"),this.legendClose);
    panel.append(header);this.stage.append(toggle,panel);
  }
  toggleLegend(open,restoreFocus=true){
    if(open){
      this.closePreview();
      if(!this.legendList){
        this.legendList=pinCatalogue();
        this.legendList.tabIndex=0;
        this.legend.append(this.legendList);
      }
    }
    this.legend.hidden=!open;
    this.legendButton.setAttribute("aria-expanded",String(open));
    if(open)this.legendClose.focus({preventScroll:true});
    else if(restoreFocus)this.legendButton.focus({preventScroll:true});
  }
  releaseEditors(){
    for(const el of this.root.querySelectorAll(":scope > .world-codex-window"))document.body.append(el);
  }
  destroy(){this.releaseEditors();this.cancelTransform?.();this.dead=true;this.previews++;this.observer?.disconnect();}
  fit(){this.state.zoom=1;this.state.x=null;this.state.y=null;this.position();}
  local(e){
    const r=this.stage.getBoundingClientRect();
    return {x:(e.clientX-r.left)*this.stage.clientWidth/r.width,y:(e.clientY-r.top)*this.stage.clientHeight/r.height};
  }
  fitScale(){return Math.max(this.stage.clientWidth/this.w,this.stage.clientHeight/this.h);}
  scale(){return this.fitScale()*(this.state.zoom||1);}
  position(){
    const sw=this.stage.clientWidth,sh=this.stage.clientHeight;
    if(!this.w||!this.h||!sw||!sh||this.dead)return;
    const fit=this.fitScale(),zoom=this.state.zoom||1,w=this.w*fit,h=this.h*fit;
    const clamp=(offset,space)=>space>=0?space/2:Math.min(0,Math.max(space,offset??space/2));
    this.state.x=clamp(this.state.x,sw-w*zoom);
    this.state.y=clamp(this.state.y,sh-h*zoom);
    // Lay out at 100%. A single transform keeps glyphs and image pixels registered.
    Object.assign(this.plane.style,{width:`${w}px`,height:`${h}px`,
      transform:`translate(${this.state.x}px,${this.state.y}px) scale(${zoom})`});
    // Label units refer to the image as fitted into a 1920 × 900 map viewport.
    // Scale the finished text block so wrapping, strokes and rotation stay in register.
    const labelFit=fit/Math.max(1920/this.w,900/this.h);
    if(this.labelFit!==labelFit){
      this.labelFit=labelFit;
      this.labels.style.setProperty("--wc-label-fit",String(labelFit));
    }
    if(this.drawnZoom!==zoom){
      this.drawnZoom=zoom;
      this.pins.style.setProperty("--wc-pin-scale",String(1/zoom));
      this.zoomText.textContent=`${Math.round(zoom*100)}%`;
    }
    this.positionFrame();
  }
  locate(n,p){n.style.left=`${p.x*100}%`;n.style.top=`${p.y*100}%`;}
  point(x,y){const s=this.scale();return {x:Math.max(0,Math.min(1,(x-this.state.x)/(this.w*s))),y:Math.max(0,Math.min(1,(y-this.state.y)/(this.h*s)))};}
  zoom(factor,x=this.stage.clientWidth/2,y=this.stage.clientHeight/2){if(!this.w)return;const old=this.state.zoom||1,next=Math.max(1,Math.min(5,old*factor));this.state.x=x-(x-this.state.x)*next/old;this.state.y=y-(y-this.state.y)*next/old;this.state.zoom=next;this.position();}
  syncEditing(){if(!this.editing||this.placing)this.selectLabel(null);this.bar.hidden=!this.editing;this.stage.dataset.editing=String(this.editing);this.stage.dataset.placing=String(Boolean(this.placing));if(this.editButton){this.editButton.querySelector("span").textContent=this.editing?"Готово":"Редактировать карту";this.editButton.setAttribute("aria-pressed",String(this.editing));}this.addPin.setAttribute("aria-pressed",String(this.placing==="pin"));this.addLabel.setAttribute("aria-pressed",String(this.placing==="label"));this.hint.textContent=this.placing==="label"?"Укажите точку для подписи":this.placing?"Укажите точку для метки":"Двойной щелчок по метке или подписи — свойства";}
  place(kind){if(!this.editing||!editable(this.doc))return;this.closePreview();this.toggleLegend(false,false);this.placing=this.placing===kind?null:kind;this.syncEditing();}
  drag(n,item,kind){
    let moved=false;
    n.addEventListener("pointerdown",e=>{
      if(!this.editing||this.app.saving||!editable(this.doc)||!this.w||e.button!==0||!e.isPrimary)return;
      e.stopPropagation();moved=false;
      if(kind==="label")this.selectLabel(n,item);
      else this.selectLabel(null);
      const original=copy(item),version=versionOf(this.doc),start=this.local(e),id=e.pointerId;
      const anchor=this.point(start.x,start.y);
      n.setPointerCapture(id);
      const move=e=>{
        if(e.pointerId!==id)return;
        const {x,y}=this.local(e);
        if(!moved&&Math.hypot(x-start.x,y-start.y)<=4)return;
        moved=true;
        const point=this.point(x,y);
        item.x=Math.max(0,Math.min(1,original.x+point.x-anchor.x));
        item.y=Math.max(0,Math.min(1,original.y+point.y-anchor.y));
        this.locate(n,item);if(kind==="label")this.positionFrame();
      };
      const end=async e=>{
        if(e.pointerId!==id)return;
        n.removeEventListener("pointermove",move);
        for(const name of ["pointerup","pointercancel","lostpointercapture"])n.removeEventListener(name,end);
        if(!moved)return;
        const restore=()=>{Object.assign(item,original);this.locate(n,item);if(kind==="label")this.positionFrame();};
        if(e.type!=="pointerup"){restore();return;}
        try{await this.persist(this.data,version,false);}catch(error){restore();report(error);}
      };
      n.addEventListener("pointermove",move);
      for(const name of ["pointerup","pointercancel","lostpointercapture"])n.addEventListener(name,end);
    });
    const edit=()=>{
      if(!this.editing||this.app.saving||this.dead)return;
      if(kind==="pin")this.editPin(item);
      else this.editLabel(item);
    };
    n.addEventListener("click",e=>{
      if(e.detail&&(moved||this.suppressClick===n)){this.suppressClick=null;return;}
      if(!this.editing){if(item.uuid)this.preview(item).catch(report);return;}
      if(!e.detail)edit(); // Keyboard activation
      else if(kind==="label")this.selectLabel(n,item);
    });
    n.addEventListener("dblclick",e=>{
      if(!this.editing||moved||e.button!==0)return;
      e.stopPropagation();
      edit();
    });
  }
  async drawPins(){
    const version=++this.previews;
    const links=[...this.data.pins,...this.data.labels].filter(p=>p.uuid&&(!p.hidden||game.user.isGM));
    const lookups=new Map();
    for(const {uuid} of links)if(!lookups.has(uuid))lookups.set(uuid,journalTarget(uuid));
    const resolved=await Promise.all(links.map(async p=>[p.id,await lookups.get(p.uuid)]));
    if(this.dead||version!==this.previews)return;
    this.targets=new Map(resolved);this.pins.replaceChildren();
    if(!this.editing)this.drawLabels();
    for(const p of this.data.pins){if(p.hidden&&!game.user.isGM)continue;if(p.uuid&&!this.targets.get(p.id)&&!this.editing)continue;
      const active=this.editing||Boolean(p.uuid);
      const b=node(active?"button":"span","wc-map-pin");
      if(active)b.type="button";else b.setAttribute("role","img");
      b.dataset.pin=p.id;if(p.hidden){b.classList.add("wc-map-hidden");}b.setAttribute("aria-label",p.name);b.dataset.tooltip=p.name;b.append(mapGlyph(p.type));this.locate(b,p);if(active)this.drag(b,p,"pin");this.pins.append(b);}this.position();
  }
  drawLabels(){
    this.labels.replaceChildren();
    this.selection=null;this.frame?.remove();this.frame=null;this.settings.hidden=true;
    for(const l of this.data.labels){
      if(l.hidden&&!game.user.isGM)continue;
      const active=this.editing||isLabelTarget(this.targets.get(l.id));
      const n=node(active?"button":"span","wc-map-label",l.text);
      if(active){
        n.type="button";
        n.setAttribute("aria-label",`${this.editing?"Редактировать подпись":"Открыть журнал"} · ${l.text}`);
        this.drag(n,l,"label");
      }
      if(l.hidden)n.classList.add("wc-map-hidden");
      n.dataset.label=l.id;this.locate(n,l);
      this.styleLabel(n,l);this.labels.append(n);
      if(this.editing&&this.state.selectedLabel===l.id)this.selectLabel(n,l);
    }
  }
  labelStyle(n,l){Object.assign(n.style,{fontFamily:"Georgia, 'Times New Roman', serif",fontSize:`${l.size}px`,fontWeight:l.bold?"700":"400",fontStyle:l.italic?"italic":"normal",textAlign:l.align,color:l.color,textShadow:l.outline?"-1px 0 #16130eb0,1px 0 #16130eb0,0 -1px #16130eb0,0 1px #16130eb0":"none"});}
  styleLabel(n,l){
    this.labelStyle(n,l);
    Object.assign(n.style,{
      transform:`translate(-50%,-50%) rotate(${l.angle}deg) scale(var(--wc-label-fit,1))`,
      width:l.width?`${l.width}px`:"max-content",
      whiteSpace:l.width?"pre-wrap":"pre",overflowWrap:"anywhere"
    });
  }
  selectLabel(n,item){
    if(n&&this.selection?.n===n)return;
    this.cancelTransform?.();
    this.frame?.remove();this.frame=null;
    this.selection=null;this.state.selectedLabel=null;this.settings.hidden=true;
    this.hint.textContent="Двойной щелчок по метке или подписи — свойства";
    if(!n||!this.editing)return;
    this.selection={n,item};this.state.selectedLabel=item.id;
    this.settings.hidden=false;
    this.hint.textContent="Углы — размер, бока — ширина, круг — поворот";
    const frame=this.frame=node("div","wc-label-frame");
    for(const key of ["nw","ne","se","sw","w","e","rotate"]){
      const handle=node("span","wc-label-handle");
      handle.dataset.handle=key;
      handle.title=key==="rotate"?"Повернуть · Shift — шаг 15°":key.length===1?"Изменить ширину":"Изменить размер текста";
      if(key==="rotate")handle.textContent="↻";
      handle.addEventListener("pointerdown",e=>this.transformLabel(e,key));
      frame.append(handle);
    }
    frame.hidden=true;this.stage.append(frame);this.positionFrame();
  }
  // Keep the controls in screen pixels and the actual text in the map plane.
  labelZoom(){return (this.labelFit||1)*(this.state.zoom||1);}
  positionFrame(){
    if(!this.frame||!this.w||!this.stage.clientWidth)return;
    this.frame.hidden=false;
    const {n,item}=this.selection,zoom=this.labelZoom();
    const x=this.state.x+item.x*this.w*this.scale(),y=this.state.y+item.y*this.h*this.scale();
    Object.assign(this.frame.style,{
      left:x+"px",top:y+"px",width:Math.max(42,n.offsetWidth*zoom+8)+"px",
      height:Math.max(42,n.offsetHeight*zoom+8)+"px",
      transform:`translate(-50%,-50%) rotate(${item.angle}deg)`
    });
  }
  transformLabel(e,key){
    e.stopPropagation();
    if(!e.isPrimary||e.button!==0||!this.editing||!editable(this.doc)||this.cancelTransform||this.app.saving)return;
    e.preventDefault();
    const {n,item}=this.selection,handle=e.currentTarget,id=e.pointerId;
    const version=versionOf(this.doc),origin=copy(item),start=this.local(e);
    const cx=this.state.x+origin.x*this.w*this.scale(),cy=this.state.y+origin.y*this.h*this.scale();
    const zoom=this.labelZoom(),width=n.offsetWidth,rad=origin.angle*Math.PI/180;
    const distance=p=>Math.hypot(p.x-cx,p.y-cy);
    const direction=p=>Math.atan2(p.y-cy,p.x-cx)*180/Math.PI;
    const update=()=>{this.styleLabel(n,item);this.positionFrame();};
    const restore=()=>{delete item.width;Object.assign(item,origin);update();};
    let moved=false;
    const move=ev=>{
      if(ev.pointerId!==id)return;
      const p=this.local(ev),dx=p.x-start.x,dy=p.y-start.y;
      if(!moved&&Math.hypot(dx,dy)<2)return;
      moved=true;
      if(key==="rotate"){
        const step=ev.shiftKey?15:1;
        const angle=Math.round((origin.angle+direction(p)-direction(start))/step)*step;
        item.angle=(angle+540)%360-180;
      }else if(key.length===1){
        // Project pointer travel onto the local baseline, even with vertical text.
        const delta=(dx*Math.cos(rad)+dy*Math.sin(rad))/zoom;
        item.width=clamp(Math.round(width+(key==="e"?2:-2)*delta),36,4096);
      }else{
        item.size=clamp(Math.round(origin.size*distance(p)/Math.max(1,distance(start))),LABEL_MIN_SIZE,64);
        if(origin.width)item.width=clamp(Math.round(origin.width*item.size/origin.size),36,4096);
      }
      update();
      this.hint.textContent=`${item.size} px · ${item.angle}°`+(item.width?` · ширина ${item.width} px`:"");
    };
    const events=["pointerup","pointercancel","lostpointercapture"];
    const end=async ev=>{
      if(ev&&ev.pointerId!==id)return;
      this.cancelTransform=null;
      handle.removeEventListener("pointermove",move);
      for(const type of events)handle.removeEventListener(type,end);
      if(handle.hasPointerCapture(id))handle.releasePointerCapture(id);
      this.hint.textContent="Углы — размер, бока — ширина, круг — поворот";
      if(!moved)return;
      if(ev?.type!=="pointerup"){restore();return;}
      if(["angle","size","width"].every(k=>origin[k]===item[k]))return;
      try{await this.persist(this.data,version,false);}catch(error){restore();report(error);}
    };
    n.focus({preventScroll:true});
    this.cancelTransform=()=>end();
    handle.setPointerCapture(id);
    handle.addEventListener("pointermove",move);
    for(const type of events)handle.addEventListener(type,end);
  }
  // Pointer gestures already updated the live elements. Keep the viewport, focus
  // and fullscreen root in place when committing their new geometry.
  async persist(data,version,redraw=true){
    const inPlace=redraw&&document.fullscreenElement===this.root;
    await this.app.perform(()=>saveMap(this.doc,data,version),{redraw:redraw&&!inPlace});
    if(inPlace&&!this.dead){
      this.data=cleanMap(meta(this.doc).map);
      if(this.editing)this.drawLabels();
      await this.drawPins();
    }
  }
  journalFields(fields,value,name=null){
    const choices={"":"Без привязки"};
    for(const d of game.journal.filter(d=>readable(d)&&meta(d)?.section!=="maps"))choices[d.uuid]=d.name;
    const journal=selectField("Журнал",choices,value);
    const uuid=field("UUID журнала или текстовой страницы",value);
    uuid.input.maxLength=1000;
    const custom=node("option","","По UUID");
    const sync=()=>{
      const id=uuid.input.value.trim();
      custom.remove();
      if(!Object.hasOwn(choices,id)){custom.value=id;journal.input.append(custom);}
      journal.input.value=id;
    };
    sync();
    journal.input.addEventListener("change",()=>{
      uuid.input.value=journal.input.value;
      if(name&&!name.value.trim())name.value=game.journal.find(d=>d.uuid===journal.input.value)?.name||"";
      sync();
    });
    uuid.input.addEventListener("input",sync);
    uuid.input.addEventListener("dragover",e=>e.preventDefault());
    uuid.input.addEventListener("drop",e=>{
      e.preventDefault();e.stopPropagation();
      let data;
      try{data=JSON.parse(e.dataTransfer.getData("text/plain"));}catch{return;}
      if(typeof data?.uuid==="string"){
        uuid.input.value=data.uuid;
        uuid.input.dispatchEvent(new Event("input",{bubbles:true}));
      }
    });
    fields.append(journal.wrap,uuid.wrap,node("p","wc-note","В поле UUID можно перетащить журнал или текстовую страницу из Foundry."));
    return uuid.input;
  }
  openEditor(options){
    const form=new CodexForm(options);
    form.render({force:true}).then(()=>{
      // Foundry places windows under body, behind the browser fullscreen layer.
      const el=form.element;
      if(document.fullscreenElement!==this.root||!el?.isConnected||this.root.contains(el))return;
      this.root.append(el);
    }).catch(report);
  }
  editPin(pin){if(!editable(this.doc)||(pin.hidden&&!game.user.isGM))return;const data=copy(this.data),version=versionOf(this.doc),draft={id:pin.id||uid(),type:"interest",name:"",uuid:"",...pin};
    this.openEditor({title:pin.id?"Редактировать метку":"Новая метка",position:{width:540,height:Math.min(740,Math.max(420,(globalThis.innerHeight||780)-40))},build:fields=>{
      this.visibilityField(fields,draft);const name=field("Название",draft.name,{required:true});name.input.maxLength=150;fields.append(name.wrap);
      fields.append(pinCatalogue(draft));
      const uuid=this.journalFields(fields,draft.uuid,name.input);
      return ()=>({...draft,name:name.input.value.trim(),uuid:uuid.value.trim()});
    },save:async p=>{if(p.uuid&&!await journalTarget(p.uuid))throw new Error("Выберите доступный журнал или текстовую страницу.");if(!p.name)throw new Error("Введите название.");const i=data.pins.findIndex(x=>x.id===p.id);if(i<0)data.pins.push(p);else data.pins[i]=p;await this.persist(data,version);},remove:pin.id?()=>this.persist({...data,pins:data.pins.filter(p=>p.id!==pin.id)},version):undefined});
  }
  editLabel(label){if(!editable(this.doc)||(label.hidden&&!game.user.isGM))return;const data=copy(this.data),version=versionOf(this.doc),draft={id:label.id||uid(),text:"",uuid:"",size:22,bold:false,italic:false,align:"center",angle:0,color:"#f0e8d4",outline:true,...label};
    this.openEditor({title:label.id?"Редактировать подпись":"Новая подпись",position:{width:500,height:Math.min(760,Math.max(420,(globalThis.innerHeight||800)-40))},build:fields=>{
      this.visibilityField(fields,draft);fields.append(node("p","wc-note","Georgia · Размер и ширина указаны для области карты 1920 × 900 при масштабе 100%."));const text=field("Текст подписи",draft.text,{tag:"textarea",rows:2,required:true});text.input.maxLength=500;fields.append(text.wrap);
      const format=node("div","wc-actions wc-label-format");for(const [key,title,glyph] of [["bold","Жирный","bold"],["italic","Курсив","italic"]]){const b=button(title,()=>{draft[key]=!draft[key];b.setAttribute("aria-pressed",String(draft[key]));preview();},{icon:glyph});b.setAttribute("aria-pressed",String(draft[key]));format.append(b);}fields.append(format);
      const size=field("Размер, px при 100%",draft.size),angle=field("Поворот, °",draft.angle),color=field("Цвет текста",draft.color),align=selectField("Выравнивание",{left:"Слева",center:"По центру",right:"Справа"},draft.align);size.input.type="number";size.input.min=LABEL_MIN_SIZE;size.input.max=64;size.input.step=1;size.input.required=true;angle.input.type="number";angle.input.min=-180;angle.input.max=180;angle.input.required=true;color.input.type="color";
      const grid=node("div","wc-label-grid");grid.append(size.wrap,align.wrap,angle.wrap,color.wrap);
      const width=field("Ширина, px при 100%",draft.width??"");
      Object.assign(width.input,{type:"number",min:"36",max:"4096",placeholder:"Авто"});
      grid.append(width.wrap);fields.append(grid);
      const check=node("label","wc-checkline"),outline=node("input");outline.type="checkbox";outline.checked=draft.outline;check.append(outline,node("span","","Обводка для читаемости"));fields.append(check);
      const sample=node("div","wc-label-sample");fields.append(sample);
      const uuid=this.journalFields(fields,draft.uuid);
      const read=()=>({...draft,uuid:uuid.value.trim(),text:text.input.value.trim(),size:Number(size.input.value),width:width.input.value?Number(width.input.value):undefined,angle:Number(angle.input.value),color:color.input.value,align:align.input.value,outline:outline.checked});const preview=()=>{sample.textContent=text.input.value||"Название на карте";this.labelStyle(sample,read());};fields.addEventListener("input",preview);fields.addEventListener("change",preview);preview();return read;
    },save:async l=>{if(!l.text)throw new Error("Введите подпись.");
      if(l.uuid&&l.uuid!==label.uuid&&!isLabelTarget(await journalTarget(l.uuid)))throw new Error("Выберите доступный журнал или текстовую страницу либо уберите привязку.");
      const i=data.labels.findIndex(x=>x.id===l.id);if(i<0)data.labels.push(l);else data.labels[i]=l;
      const previous=this.state.selectedLabel;
      this.state.selectedLabel=l.id;
      try{await this.persist(data,version);}catch(error){this.state.selectedLabel=previous;throw error;}},remove:label.id?()=>this.persist({...data,labels:data.labels.filter(l=>l.id!==label.id)},version):undefined});
  }
  closePreview(){this.previewId++;this.previewRoot?.remove();this.previewRoot=null;}
  async preview(item){
    this.closePreview();
    const id=this.previewId,doc=await journalTarget(item.uuid);
    if(this.dead||this.editing||id!==this.previewId)return;
    if(!doc||(!item.type&&!isLabelTarget(doc)))throw new Error("Журнал недоступен.");
    const entry=targetEntry(doc),m=meta(entry),wrap=node("section","wc-map-preview"),header=node("header"),article=node("article","wc-prose");wrap.setAttribute("role","dialog");wrap.setAttribute("aria-label",doc.name);header.append(node("span","wc-note",PIN_TYPES[item.type]||"Журнал"),button("",()=>this.closePreview(),{icon:"xmark",title:"Закрыть просмотр"}));article.append(node("h2","",doc.name));if(m?.subtitle)article.append(node("p","wc-subtitle",m.subtitle));const body=node("div");body.innerHTML=await enrichedBody(targetBody(doc),doc);article.append(body);
    if(m?.section==="quests"&&m.quest?.objectives?.length){article.append(node("h3","","Цели задания"));const list=node("ul","wc-objectives");for(const o of m.quest.objectives){const li=node("li");li.dataset.state=o.state;li.append(icon(o.state==="done"?"circle-check":o.state==="failed"?"circle-xmark":"circle"),node("span","",o.text));list.append(li);}article.append(list);}
    activateLinks(body,uuid=>this.openFull(uuid));const footer=node("footer","wc-actions");footer.append(button("К карте",()=>this.closePreview()),button("Открыть журнал",()=>this.openFull(doc.uuid),{cls:"wc-primary"}));wrap.append(header,article,footer);if(this.dead||this.editing||id!==this.previewId)return;this.toggleLegend(false,false);this.stage.append(wrap);this.previewRoot=wrap;header.querySelector("button").focus({preventScroll:true});
  }
  async openFull(uuid){if(document.fullscreenElement===this.root)await document.exitFullscreen();const doc=await journalTarget(uuid);if(!doc)throw new Error("Журнал недоступен.");const entry=targetEntry(doc);if(meta(entry)?.kind==="record")await this.app.openFromMap(doc.uuid,this.doc.id);else await (doc.sheet||entry.sheet).render({force:true});}
  visibilityField(fields,draft){if(!game.user.isGM)return;const wrap=node("label","wc-checkline"),input=node("input");input.type="checkbox";input.checked=Boolean(draft.hidden);input.setAttribute("aria-label","Скрыть от игроков");input.addEventListener("change",()=>draft.hidden=input.checked);wrap.append(input,node("span","","Скрыть от игроков"));fields.append(wrap);}
  async fullscreen(){if(document.fullscreenElement===this.root){await document.exitFullscreen();return;}try{if(this.root.requestFullscreen)await this.root.requestFullscreen();else throw new Error("unsupported");}catch{this.app.windowMode.toggle();}}
}
