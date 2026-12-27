import {ID,SECTIONS,CATALOGS,ICONS,QUEST_STATES,OBJECTIVE_STATES,copy,uid,safeImagePath} from "./model.js";
import {meta,fullGM,readable,editable,visibleRecords,visibleDiaries,getBody,versionOf,createRecord,saveRecord,saveDiary,useSectionOwnership,sectionFolders,folderIdOf,folderLabel,saveFolder,moveFolder,moveRecord,setObjectiveState,importJournal,canCreateInSection,deleteRecord,deleteFolder} from "./store.js";
import {node,icon,button,field,selectField,richEditor,sanitizeHTML,enrichedBody,confirm,report,activateLinks,referenceButtons} from "./dom.js";
import {CodexBase} from "./base-app.js";
import {CodexSettings,CodexKeybindings} from "./settings.js";
import {CodexForm} from "./form-app.js";
import {MapView} from "./maps.js";
import {WindowMode,ViewHistory,searchRecords,accessSummary,fontControls} from "./experience.js";
import {portraitFrame} from "./portrait.js";
import {CodexImageEditor} from "./image-app.js";

const FOLDER_DRAG="application/x-world-codex-folder";

export class CodexApp extends CodexBase {
  static DEFAULT_OPTIONS={id:"world-codex",window:{title:"Кодекс мира"}};
  constructor(options={}){
    super(options);Object.assign(this,{mode:"codex",section:"quests",docId:null,diaryId:null,diaryPageId:null,folders:new Map(),lastSelection:{},editing:null,dirty:false,saving:false,conflict:false,editorElement:null,collapsed:false,currentFolder:null,mapStates:new Map(),returnMapId:null,scrolls:new Map(),query:"",recordPageId:null,history:new ViewHistory()});this.windowMode=new WindowMode(this);this.readerRevision=0;this.readerPortrait=null;
  }
  currentDoc(){return game.journal.get(this.mode==="diary"?this.diaryId:this.docId);}
  diaryPage(){return this.currentDoc()?.pages.get(this.diaryPageId);}
  canWriteDiary(doc=this.currentDoc()){return meta(doc)?.kind==="diary"&&meta(doc).ownerId===game.user.id&&editable(doc);}
  recordPage(){const doc=this.currentDoc();return doc?.pages.find(p=>p.id===this.recordPageId&&p.type==="text"&&readable(p))||doc?.pages.find(p=>p.type==="text"&&readable(p));}
  canWrite(){if(this.mode==="codex"&&this.currentDoc()?.pages.some(p=>p.type==="text")&&(!this.recordPage()||!editable(this.recordPage())))return false;return this.mode==="diary"?this.canWriteDiary():meta(this.currentDoc())?.kind==="record"&&editable(this.currentDoc());}
  async leaveEditor(){if(this.saving)return false;if(this.editing&&(this.dirty||this.editorElement?.isDirty?.())&&!await confirm("<p>Отменить несохранённые изменения?</p>"))return false;await this.imageEditor?.close();this.imageEditor=null;this.editing=null;this.editorElement=null;this.dirty=false;this.conflict=false;return true;}
  rememberScroll(){const article=this.element?.querySelector(".wc-copy");if(article&&this.currentDoc())this.scrolls.set(this.currentDoc().id,article.scrollTop);}
  viewState(){return Object.fromEntries(["mode","section","docId","diaryId","diaryPageId","recordPageId","currentFolder","returnMapId"].map(k=>[k,this[k]]));}
  allowedView(state){const doc=game.journal.get(state.mode==="diary"?state.diaryId:state.docId);return !state.docId&&state.mode!=="diary"||Boolean(doc&&(state.mode==="diary"?visibleDiaries().some(d=>d.id===doc.id):meta(doc)?.kind==="record"&&doc.testUserPermission(game.user,"LIMITED")));}
  updateHistoryButtons(){for(const [step,selector] of [[-1,".wc-back"],[1,".wc-forward"]]){const b=this.element?.querySelector(selector);if(b)b.disabled=this.history.target(step,s=>this.allowedView(s))<0;}}
  async historyStep(step){if(!await this.leaveEditor())return;const index=this.history.target(step,s=>this.allowedView(s));if(index<0)return;this.rememberScroll();this.history.index=index;Object.assign(this,this.history.items[index]);this.historyTravel=true;try{await this.render({force:true});}finally{this.historyTravel=false;}}
  async navigate(action){if(!await this.leaveEditor())return;this.history.push(this.viewState());this.rememberScroll();action();await this.render({force:true});this.history.push(this.viewState());this.updateHistoryButtons();}
  applyFont(value=game.settings.get(ID,"fontSize")){this.fontSize=Math.max(12,Math.min(22,Number(value)||17));this.element?.style.setProperty("--wc-body-size",`${this.fontSize}px`);}
  async changeFont(delta){const next=Math.max(12,Math.min(22,(this.fontSize||17)+delta));await game.settings.set(ID,"fontSize",next);this.applyFont(next);}

  async openRecord(uuid){const doc=await fromUuid(uuid);const entry=doc?.documentName==="JournalEntryPage"?doc.parent:doc;if(!entry||meta(entry)?.kind!=="record"||!readable(entry))throw new Error("Запись недоступна.");await this.navigate(()=>{this.mode="codex";this.section=meta(entry).section;this.docId=entry.id;this.recordPageId=doc.documentName==="JournalEntryPage"?doc.id:null;this.lastSelection[this.section]=entry.id;this.currentFolder=folderIdOf(entry);});}
  async openFromMap(uuid,id){if(!await this.leaveEditor())return;this.returnMapId=id;await this.openRecord(uuid);}
  async close(options={}){if(!await this.leaveEditor())return this;this.cancelWorldFrame();this.searchPages=null;this.readerRevision++;this.readerPortrait=null;this.rememberScroll();this.windowMode.detach();this.mapView?.destroy();return super.close(options);}
  openOwnership(doc=this.currentDoc()){
    if(!fullGM()||meta(doc)?.kind!=="record")throw new Error("Настраивать доступ к записи может только мастер.");
    return new foundry.applications.apps.DocumentOwnershipConfig({document:doc}).render({force:true});
  }
  async perform(action,{redraw=true}={}){if(this.saving)throw new Error("Дождитесь сохранения.");this.rememberScroll();this.saving=true;try{const result=await action();if(redraw)await this.render({force:true});return result;}finally{this.saving=false;}}
  onWorldChange(doc){if(!this.rendered||this.saving)return;if(this.editing){if(this.editing.doc?.id===doc?.id){if(!editable(doc)){this.imageEditor?.close().catch(report);this.imageEditor=null;this.editing=null;this.editorElement=null;this.render({force:true}).catch(report);return;}this.conflict=true;const message=this.element?.querySelector(".wc-conflict");if(message)message.hidden=false;}return;}
    // Group updates to a journal and its pages in the same frame.
    if(this.worldFrame!=null)return;
    this.worldFrame=requestAnimationFrame(()=>{
      this.worldFrame=null;
      if(!this.rendered||this.editing||this.saving)return;
      this.rememberScroll();this.render({force:true}).catch(report);
    });
  }
  cancelWorldFrame(){
    if(this.worldFrame!=null)cancelAnimationFrame(this.worldFrame);
    this.worldFrame=null;
  }
  async _onRender(context,options){await super._onRender(context,options);if(!this.element)return;const article=this.element.querySelector(".wc-copy");if(article)article.scrollTop=this.scrolls.get(this.currentDoc()?.id)||0;this.applyFont();this.windowMode.sync();if(this.historyTravel)this.history.items[this.history.index]=this.viewState();else this.history.push(this.viewState());this.updateHistoryButtons();this.mapView?.position();this.registerContextMenus();}
  toggleSidebar(){this.collapsed=!this.collapsed;this.element?.querySelector(".wc-app")?.classList.toggle("wc-collapsed",this.collapsed);const b=this.element?.querySelector(".wc-toggle-sidebar");b?.setAttribute("aria-expanded",String(!this.collapsed));b?.setAttribute("aria-label",this.collapsed?"Показать меню":"Скрыть меню");if(b){b.dataset.tooltip=this.collapsed?"Показать меню":"Скрыть меню";b.replaceChildren(icon(this.collapsed?"chevron-right":"chevron-left"));}this.mapView?.position();}
  async _renderHTML(){
    this.cancelWorldFrame();this.readerRevision++;
    this.mapView?.destroy();this.mapView=null;
    const records=this.mode==="codex"?visibleRecords():[],diaries=this.mode==="diary"?visibleDiaries():[];if(this.mode==="codex"){const available=records.filter(r=>r.meta.section===this.section);if(!available.some(r=>r.doc.id===this.docId))this.docId=available[0]?.doc.id||null;}else{if(!diaries.some(d=>d.id===this.diaryId)){this.diaryId=diaries[0]?.id||null;this.diaryPageId=null;}const doc=this.currentDoc();if(!doc?.pages.get(this.diaryPageId))this.diaryPageId=doc?.pages.find(p=>p.type==="text")?.id||null;}
    const root=node("div",`wc-app wc-journal ${this.collapsed?"wc-collapsed":""}`);
    const top=node("header","wc-top"),brand=node("div","wc-brand");
    brand.append(icon("book-open"),node("span","","Кодекс мира"));
    const tabs=this.catalogTabs();
    tabs.append(button("",()=>this.windowMode.toggle(),{icon:this.windowMode.expanded?"compress":"expand",title:"Кодекс на весь экран",cls:"wc-expand-codex"}));
    top.append(brand,tabs);root.append(top);
    const account=node("footer","wc-account");
    if(fullGM())account.append(button("",()=>new CodexSettings().render({force:true}),{icon:"gear",title:"Настройки"}));
    account.append(button("",()=>new CodexKeybindings().render(),{icon:"keyboard",title:"Выбрать клавишу открытия кодекса"}),fontControls(this));
    const shell=node("div","wc-shell"),sidebar=node("aside","wc-sidebar"),sideTop=node("div","wc-side-top");sideTop.append(node("h2","",this.mode==="diary"?(game.user.isGM?"Дневники игроков":"Мой дневник"):CATALOGS[this.section]));sidebar.append(sideTop);
    const create=node("div","wc-create");if(this.mode==="codex"&&canCreateInSection(this.section))create.append(button(this.section==="maps"?"Карта":"Журнал",()=>this.startEditor(true),{icon:"file-circle-plus"}),button("Папка",()=>this.folderEditor(),{icon:"folder-plus"}));if(this.mode==="diary"&&this.canWriteDiary())create.append(button("Запись",()=>this.startEditor(true),{icon:"plus"}));sideTop.append(create);
    for(const action of create.children){
      const label=action.textContent;
      action.setAttribute("aria-label",label);action.dataset.tooltip=label;
    }
    if(this.mode==="codex"){const search=field("Поиск по кодексу",this.query);search.wrap.classList.add("wc-search");search.input.type="search";search.input.placeholder="Поиск по кодексу";search.input.addEventListener("input",()=>{this.query=search.input.value;const tree=sidebar.querySelector(".wc-tree");tree.replaceChildren();this.drawNavigation(tree,visibleRecords(),[]);});sidebar.prepend(search.wrap);}
    const tree=node("nav","wc-tree");tree.setAttribute("aria-label","Папки и страницы");this.drawNavigation(tree,records,diaries);sidebar.append(tree);if(this.mode==="diary")sidebar.append(node("p","wc-side-note",game.user.isGM?"Дневники доступны для чтения.":"Ваш дневник виден вам и мастеру."));sidebar.append(account);this.importDropTarget(sidebar);shell.append(sidebar);const divider=button("",()=>this.toggleSidebar(),{icon:this.collapsed?"chevron-right":"chevron-left",title:this.collapsed?"Показать меню":"Скрыть меню",cls:"wc-toggle-sidebar wc-divider"});divider.setAttribute("aria-expanded",String(!this.collapsed));shell.append(divider);
    const reader=node("section","wc-reader");reader.setAttribute("aria-label","Содержимое страницы");if(this.editing)await this.buildEditor(reader);else await this.buildReader(reader);const history=node("div","wc-history");
    history.append(button("",()=>this.historyStep(-1),{icon:"arrow-left",title:"Назад",cls:"wc-back"}),button("",()=>this.historyStep(1),{icon:"arrow-right",title:"Вперёд",cls:"wc-forward"}));
    const toolbar=reader.querySelector(".wc-reader-tools");
    if(toolbar)toolbar.prepend(history);else reader.prepend(history);
    shell.append(reader);root.append(shell);return root;
  }
  openCatalog(section){
    if(!Object.hasOwn(CATALOGS,section))throw new Error("Неизвестный раздел кодекса.");
    return this.navigate(()=>{this.mode="codex";this.section=section;this.docId=this.lastSelection[section]||null;this.recordPageId=null;this.currentFolder=null;this.returnMapId=null;this.query="";});
  }
  catalogTabs(){
    const tabs=node("div","wc-tabs"),diary=button("",()=>this.navigate(()=>{this.mode="diary";this.returnMapId=null;}),{icon:"book-open",cls:"wc-diary-button",title:game.user.isGM?"Дневники игроков":"Мой дневник"});
    diary.setAttribute("aria-pressed",String(this.mode==="diary"));
    const heroes=button("",()=>this.openCatalog("heroes"),{icon:"medal",cls:"wc-heroes-button",title:"Герои"});
    heroes.setAttribute("aria-pressed",String(this.mode==="codex"&&this.section==="heroes"));tabs.append(diary,heroes);
    const nav=node("nav","wc-main-tabs");nav.setAttribute("aria-label","Разделы кодекса");
    for(const [id,name] of Object.entries(SECTIONS)){
      const b=button(name,()=>this.openCatalog(id));if(this.mode==="codex"&&this.section===id)b.setAttribute("aria-current","page");nav.append(b);
    }
    tabs.append(nav);return tabs;
  }
  drawNavigation(tree,records,diaries){
    if(this.mode==="diary")this.diaryTree(tree,diaries);
    else if(this.query.trim()){const scope=records.filter(r=>this.section==="heroes"?r.meta.section==="heroes":r.meta.section!=="heroes"),results=searchRecords(scope,this.query,this.searchPages??=new WeakMap());tree.append(node("p","wc-note",`Найдено: ${results.length}`));for(const {doc,meta:m} of results){const b=this.pageButton(doc);b.append(node("small","wc-search-section",CATALOGS[m.section]));tree.append(b);}}
    else this.recordTree(tree,records.filter(r=>r.meta.section===this.section));
    if(!tree.children.length)tree.append(node("p","wc-note",this.mode==="diary"?"Дневник появится после входа мастера.":"Пока нет доступных записей."));
  }
  importDropTarget(sidebar){
    if(!fullGM()||this.mode!=="codex")return;
    sidebar.addEventListener("dragover",event=>{if(this.editing||event.dataTransfer?.types.includes("application/x-world-codex")||event.dataTransfer?.types.includes(FOLDER_DRAG))return;event.preventDefault();sidebar.classList.add("wc-import-over");});
    sidebar.addEventListener("dragleave",event=>{if(!sidebar.contains(event.relatedTarget))sidebar.classList.remove("wc-import-over");});
    sidebar.addEventListener("drop",async event=>{
      sidebar.classList.remove("wc-import-over");if(this.editing||event.dataTransfer?.getData("application/x-world-codex")||event.dataTransfer?.getData(FOLDER_DRAG))return;
      let data;try{data=JSON.parse(event.dataTransfer.getData("text/plain"));}catch{return;}
      if(!["JournalEntry","JournalEntryPage"].includes(data?.type)||typeof data.uuid!=="string")return;
      event.preventDefault();event.stopPropagation();
      try{const target=await fromUuid(data.uuid),doc=target?.documentName==="JournalEntryPage"?target.parent:target;
        if(!doc||doc.documentName!=="JournalEntry"||game.journal.get(doc.id)!==doc)throw new Error("Перетащите журнал из списка журналов этого мира.");
        const folder=event.target.closest("[data-codex-folder]")?.dataset.codexFolder||null;
        if(meta(doc)?.kind==="record"){
          if(meta(doc).section!==this.section)throw new Error("Перемещение записи кодекса возможно внутри её раздела.");
          await this.perform(()=>moveRecord(doc,folder));return;
        }
        await this.perform(()=>importJournal(doc,this.section,folder));await this.openRecord(doc.uuid);
      }catch(error){report(error);}
    });
  }
  recordTree(container,records){
    const folders=sectionFolders(this.section),ids=new Set(folders.map(f=>f.id)),sectionRoot=game.folders.find(f=>f.getFlag(ID,"section")===this.section)?.id;const seen=new Set();
    const children=new Map(),pages=new Map(),occupied=new Set(),showEmpty=canCreateInSection(this.section);
    const add=(groups,id,item)=>{
      if(!groups.has(id))groups.set(id,[]);
      groups.get(id).push(item);
    };
    for(const f of folders)add(children,folderIdOf(f),f);
    for(const {doc} of records){
      let id=folderIdOf(doc);
      add(pages,id,doc);
      while(!showEmpty&&id&&!occupied.has(id)){
        occupied.add(id);
        id=folderIdOf(game.folders.get(id));
      }
    }
    const walk=(parent,target)=>{for(const f of children.get(parent)||[]){
      if(seen.has(f.id)||(!showEmpty&&!occupied.has(f.id)))continue;
      seen.add(f.id);const d=node("details","wc-folder");d.dataset.codexFolder=f.id;d.open=this.folders.get(f.id)??true;d.addEventListener("toggle",()=>this.folders.set(f.id,d.open));const summary=node("summary"),name=node("span","wc-folder-name",f.name);summary.dataset.codexFolder=f.id;summary.append(name);summary.addEventListener("click",()=>this.currentFolder=f.id);if(fullGM())summary.append(button("",e=>{e.stopPropagation();return this.folderEditor(f);},{icon:"pen",title:`Редактировать папку ${f.name}`,cls:"wc-folder-edit"}));this.dropTarget(summary,f.id);this.folderDragSource(summary,f);this.folderDropTarget(summary,f);d.append(summary);walk(f.id,d);pages.get(f.id)?.forEach(doc=>d.append(this.pageButton(doc)));target.append(d);}};
    walk(sectionRoot,container);for(const f of folders.filter(f=>!seen.has(f.id)&&!ids.has(folderIdOf(f)))){if(folderIdOf(f)!==sectionRoot)walk(folderIdOf(f),container);}
    records.filter(r=>!ids.has(folderIdOf(r.doc))).forEach(r=>container.append(this.pageButton(r.doc)));
    if(fullGM()||records.some(r=>editable(r.doc))){const drop=node("div","wc-root-drop","Перетащить в корень раздела");this.dropTarget(drop,sectionRoot||null);this.folderDropTarget(drop);container.append(drop);}
  }
  pageButton(doc){const b=button(doc.name,()=>this.navigate(()=>{this.mode="codex";this.section=meta(doc).section;this.recordPageId=null;this.docId=doc.id;this.lastSelection[this.section]=doc.id;this.currentFolder=folderIdOf(doc);}),{icon:meta(doc).section==="quests"?(meta(doc).quest?.status==="completed"?"circle-check":"diamond"):ICONS[meta(doc).section],cls:"wc-page"});b.dataset.record=doc.id;if(fullGM()){const access=accessSummary(doc);b.append(node("small","wc-access-badge",access.label));b.title=`ПКМ — доступ или удаление записи\n${access.title}`;b.setAttribute("aria-haspopup","menu");}if(doc.id===this.docId)b.setAttribute("aria-current","page");if(editable(doc)&&!this.editing){b.draggable=true;b.addEventListener("dragstart",e=>{e.dataTransfer.setData("application/x-world-codex",doc.id);e.dataTransfer.setData("text/plain",JSON.stringify({type:"JournalEntry",uuid:doc.uuid}));e.dataTransfer.effectAllowed="move";});this.dropTarget(b,folderIdOf(doc),doc.id);}return b;}
  dropTarget(target,folderId,before=null){const source=e=>game.journal.get(e.dataTransfer?.getData("application/x-world-codex"));target.addEventListener("dragover",e=>{if(this.editing||!e.dataTransfer?.types.includes("application/x-world-codex"))return;e.preventDefault();e.stopPropagation();target.classList.add("wc-drag-over");});target.addEventListener("dragleave",()=>target.classList.remove("wc-drag-over"));target.addEventListener("drop",async e=>{if(!e.dataTransfer?.getData("application/x-world-codex"))return;e.preventDefault();e.stopPropagation();target.classList.remove("wc-drag-over");const doc=source(e);if(!doc||this.editing||meta(doc)?.section!==this.section)return;try{const after=before&&e.clientY>target.getBoundingClientRect().top+target.getBoundingClientRect().height/2;await this.perform(()=>moveRecord(doc,folderId,before,after));}catch(error){report(error);}});}
  folderDragSource(summary,folder){
    if(!fullGM()||this.editing)return;
    summary.draggable=true;summary.title="Перетащите: верх/низ строки — изменить порядок, середина — вложить внутрь.";
    summary.addEventListener("dragstart",event=>{
      if(event.target.closest("button")){event.preventDefault();return;}
      event.stopPropagation();event.dataTransfer.setData(FOLDER_DRAG,folder.id);
      event.dataTransfer.setData("text/plain",JSON.stringify({type:"Folder",uuid:folder.uuid}));event.dataTransfer.effectAllowed="move";
    });
    summary.addEventListener("dragend",()=>this.clearFolderDropHints());
  }
  clearFolderDropHints(){for(const target of this.element?.querySelectorAll("[data-folder-drop]")||[])delete target.dataset.folderDrop;}
  folderDropTarget(target,folder=null){
    if(!fullGM())return;
    const placement=event=>{
      if(!folder)return "inside";
      const rect=target.getBoundingClientRect(),ratio=(event.clientY-rect.top)/Math.max(1,rect.height);
      return ratio<0.25?"before":ratio>0.75?"after":"inside";
    };
    target.addEventListener("dragover",event=>{
      if(this.editing||!fullGM()||!event.dataTransfer?.types.includes(FOLDER_DRAG))return;
      event.preventDefault();event.stopPropagation();this.clearFolderDropHints();target.dataset.folderDrop=placement(event);event.dataTransfer.dropEffect="move";
    });
    target.addEventListener("dragleave",event=>{if(!target.contains(event.relatedTarget))delete target.dataset.folderDrop;});
    target.addEventListener("drop",async event=>{
      const id=event.dataTransfer?.getData(FOLDER_DRAG);if(!id)return;
      event.preventDefault();event.stopPropagation();this.clearFolderDropHints();delete target.dataset.folderDrop;
      if(this.editing||!fullGM())return;
      try{
        const source=game.folders.get(id);if(source?.getFlag(ID,"folderSection")!==this.section)throw new Error("Перемещать папки можно только внутри текущего раздела.");
        const where=placement(event),inside=where==="inside";
        await this.perform(async()=>{
          await moveFolder(source,folder?(inside?folder.id:folderIdOf(folder)):null,inside?null:folder.id,where==="after");
          if(folder&&inside)this.folders.set(folder.id,true);
        });
      }catch(error){report(error);}
    });
  }
  folderEditor(folder=null){if(!canCreateInSection(this.section)||(folder&&!fullGM()))return;const section=this.section;
    new CodexForm({title:folder?"Редактировать папку":"Новая папка",position:{width:440,height:370},build:fields=>{const name=field("Название папки",folder?.name||"",{required:true});name.input.maxLength=80;const options={"":"В корне раздела"};for(const f of sectionFolders(section))if(f.id!==folder?.id)options[f.id]=folderLabel(f.id);const parent=selectField("Родительская папка",options,folder?folderIdOf(folder):this.currentFolder||"");fields.append(name.wrap,parent.wrap);return ()=>({name:name.input.value,parent:parent.input.value});},save:async d=>{const f=await this.perform(()=>saveFolder(section,d.name,d.parent||null,folder?.id));this.currentFolder=f.id;}}).render({force:true});
  }
  diaryTree(container,diaries){for(const doc of diaries){const d=node("details","wc-folder"),key=`diary:${doc.id}`;d.open=this.folders.get(key)??doc.id===this.diaryId;d.append(node("summary","",game.user.isGM?doc.name:"Записи"));d.addEventListener("toggle",()=>this.folders.set(key,d.open));if(!doc.pages.size)d.append(button("Пока нет записей",()=>this.navigate(()=>{this.diaryId=doc.id;this.diaryPageId=null;}),{cls:"wc-page"}));for(const page of doc.pages.filter(p=>p.type==="text").sort((a,b)=>a.sort-b.sort)){const b=button(page.name,()=>this.navigate(()=>{this.diaryId=doc.id;this.diaryPageId=page.id;}),{icon:"feather",cls:"wc-page"});b.dataset.diary=doc.id;b.dataset.diaryPage=page.id;if(doc.id===this.diaryId&&page.id===this.diaryPageId)b.setAttribute("aria-current","page");d.append(b);}container.append(d);}}
  async buildReader(reader){
    const doc=this.currentDoc();if(!doc){reader.append(node("div","wc-empty",this.mode==="diary"?"Здесь будет ваш личный дневник.":"Выберите журнал или создайте новую запись."));if(this.mode==="codex"&&canCreateInSection(this.section)){reader.append(button(this.section==="maps"?"Создать карту":"Создать журнал",()=>this.startEditor(true),{icon:"plus",cls:"wc-empty-action"}));if(fullGM()&&!game.journal.some(d=>meta(d)?.kind==="record"))reader.append(button("Создать демонстрационные записи",async()=>{const {createDemo}=await import("./demo.js");await this.perform(()=>createDemo());},{icon:"wand-magic-sparkles",cls:"wc-empty-action"}));}return;}
    if(!readable(doc)){reader.append(node("div","wc-empty","Для чтения нужен доступ «Наблюдатель» или «Владелец»."));return;}
    const m=meta(doc),tools=node("div","wc-reader-tools"),hint=node("span","wc-access");hint.append(icon(this.mode==="diary"?"lock":this.canWrite()?"pen":"eye"),node("span","",this.mode==="diary"?"Личный дневник":this.canWrite()?"Можно редактировать":"Только чтение"));if(this.mode==="codex"&&this.section!=="maps"){
      const folder=folderLabel(folderIdOf(doc));
      hint.title=hint.textContent;
      hint.replaceChildren(node("span","",folder||CATALOGS[this.section]));
      if(folder)hint.append(icon("chevron-right"),node("span","",CATALOGS[this.section]));
    }
    tools.append(hint);const actions=node("div","wc-actions");
    if(this.returnMapId&&this.section!=="maps")actions.append(button("К карте",()=>this.navigate(()=>{this.mode="codex";this.section="maps";this.docId=this.returnMapId;this.returnMapId=null;}),{icon:"arrow-left"}));
    if(this.canWrite()&&(this.mode!=="diary"||this.diaryPage()))actions.append(button(this.section==="maps"&&this.mode==="codex"?"Свойства":"Редактировать",()=>this.startEditor(),{icon:"pen"}));
    if(this.mode==="codex"){if(game.user.isGM)actions.append(button("",()=>doc.sheet.render({force:true}),{icon:"up-right-from-square",title:"Открыть штатный журнал Foundry"}));if(fullGM()){actions.append(button("",()=>this.openOwnership(doc),{icon:"key",title:"Доступ"}));actions.append(button("",()=>this.perform(()=>useSectionOwnership(doc)),{icon:"rotate-left",title:"Применить текущие права раздела к этой записи"}));}}tools.append(actions);reader.append(tools);

    if(this.mode==="codex"&&this.section==="maps"){const state=this.mapStates.get(doc.id)||{zoom:1,x:null,y:null};this.mapStates.set(doc.id,state);this.mapView=new MapView(this,doc,state);reader.append(this.mapView.root);return;}
    if(this.mode==="codex"){const pages=doc.pages.filter(p=>p.type==="text"&&readable(p));this.recordPageId=this.recordPage()?.id||null;if(pages.length>1){const pageTabs=node("nav","wc-record-pages");pageTabs.setAttribute("aria-label","Страницы журнала");for(const page of pages){const b=button(page.name,()=>this.navigate(()=>this.recordPageId=page.id));if(page.id===this.recordPageId)b.setAttribute("aria-current","page");pageTabs.append(b);}reader.append(pageTabs);}}
    const diary=this.mode==="diary",page=diary?this.diaryPage():this.recordPage();
    const layout=node("div",diary?"wc-layout wc-diary":"wc-layout wc-record"),article=node("article","wc-copy");
    const header=node("div","wc-heading"),label=node("div","wc-eyebrow");
    label.textContent=diary?(page?.getFlag(ID,"date")||doc.name):m.section==="quests"
      ?QUEST_STATES[m.quest?.status]||"В работе":folderLabel(folderIdOf(doc))||CATALOGS[m.section];
    header.append(label,node("h1","",diary?(page?.name||doc.name):doc.name));
    if(!diary&&m.subtitle)header.append(node("p","wc-subtitle",m.subtitle));
    const prose=node("div","wc-prose"),revision=this.readerRevision;
    prose.append(node("p","wc-note wc-body-loading","Загрузка текста…"));
    // Text enrichment may resolve compendium links or wait on other modules.
    // Mount the reader and selected portrait immediately, then fill only this render.
    enrichedBody(this.mode==="diary"?page?.text?.content||"":getBody(doc,this.recordPageId),page||doc).then(html=>{
      if(this.readerRevision!==revision||!readable(doc)||(page&&!readable(page)))return;prose.innerHTML=html;
      const scroll=this.scrolls.get(doc.id);if(scroll!==undefined&&article.scrollTop===0)article.scrollTop=scroll;
    }).catch(error=>{if(this.readerRevision!==revision)return;prose.replaceChildren(node("p","wc-error","Не удалось загрузить текст записи."));report(error);});activateLinks(prose,uuid=>this.openRecord(uuid));
    layout.append(article);
    if(diary){
      article.append(header,node("div","wc-ornament","◆"),prose);
      if(!page)article.append(node("p","wc-note","Автор ещё не добавил записей."));
    }else{
      const cover=node("div","wc-cover"),body=node("div","wc-story"),goals=node("section","wc-goals");
      const facts=this.recordFacts(m.facts),aside=node("aside","wc-aside");
      cover.append(header);article.append(cover,body,node("div","wc-ornament","✧"));
      body.append(prose);
      if(m.section==="quests"&&m.quest?.objectives?.length){this.appendGoals(goals,doc);body.append(goals);}
      const art=safeImagePath(m.image)?this.recordPortrait(doc,m):null;
      if(!art)this.readerPortrait=null;
      // Reuse the enriched body and the goal controls if an image becomes unavailable.
      const place=mode=>{
        layout.dataset.layout=mode;
        if(mode==="portrait"){
          const frame=node("div","wc-portrait");frame.append(art);aside.append(frame);
          if(facts)aside.append(facts);
          layout.append(aside);
        }else{
          if(mode==="panorama")cover.prepend(art);
          else{art?.remove();aside.remove();}
          if(facts)cover.after(facts);
        }
      };
      place(!art?"plain":m.imageMode==="panorama"?"panorama":"portrait");
      if(art){
        const fallback=()=>{if(revision===this.readerRevision)place("plain");};
        if(art.dataset.imageState==="error")fallback();
        else if(art.dataset.imageState==="loading")art.querySelector("img")?.addEventListener("error",fallback,{once:true});
      }
    }
    reader.append(layout);
  }
  recordFacts(facts){
    if(!facts?.length)return null;
    const box=node("section","wc-aside-box"),dl=node("dl","wc-facts");
    box.append(node("h2","wc-fact-heading","Основные сведения"),dl);
    for(const {label,value} of facts){
      const row=node("div");
      const symbol=/место|регион|город/i.test(label)?"location-dot":/наград|стоим/i.test(label)?"coins":/заказчик|владелец/i.test(label)?"user":"diamond";
      row.append(icon(symbol),node("dt","",label),node("dd","",value));dl.append(row);
    }
    return box;
  }
  recordPortrait(doc,m){
    const key=`${doc.uuid}:${m.section}:${m.imageMode||"portrait"}`;
    if(this.readerPortrait?.key!==key)this.readerPortrait={key,view:portraitFrame(m.image,m.imageFrame,{mode:m.imageMode,alt:doc.name,placeholder:ICONS[m.section],onOpen:src=>new foundry.applications.apps.ImagePopout({src,uuid:doc.uuid,window:{title:doc.name}}).render({force:true})})};
    const view=this.readerPortrait.view;view.setSource(m.image);view.setFrame(m.imageFrame);if(view.image)view.image.alt=doc.name;return view.element;
  }
  appendGoals(article,doc){const objectives=meta(doc).quest?.objectives||[];if(!objectives.length)return;const heading=node("h2","","Цели задания");
    heading.append(node("small","",objectives.filter(o=>o.state==="done").length+" / "+objectives.length));
    const next=objectives.findIndex(o=>o.state==="todo");
    article.append(heading);const list=node("ul","wc-objectives"),version=versionOf(doc);for(const [i,o] of objectives.entries()){const li=node("li");li.dataset.state=o.state;if(i===next)li.classList.add("wc-next");li.append(icon(o.state==="done"?"circle-check":o.state==="failed"?"circle-xmark":o.state==="skipped"?"circle-minus":"diamond"));const content=node("div");content.append(node("span","wc-objective-text",o.text));if(editable(doc)){const state=selectField(`Состояние цели: ${o.text}`,OBJECTIVE_STATES,o.state);state.input.addEventListener("change",async()=>{state.input.disabled=true;try{await this.perform(()=>setObjectiveState(doc,i,state.input.value,version));}catch(error){report(error);state.input.value=o.state;state.input.disabled=false;}});state.wrap.classList.add("wc-objective-state");state.wrap.title=OBJECTIVE_STATES[o.state];state.wrap.append(icon("chevron-down"));content.append(state.wrap);}li.append(content);list.append(li);}article.append(list);}
  async startEditor(isNew=false){if(!await this.leaveEditor())return;const diary=this.mode==="diary",doc=this.currentDoc();if(diary?!this.canWriteDiary(doc):isNew?!canCreateInSection(this.section):!this.canWrite())throw new Error("Нет права редактирования.");const m=diary?null:meta(doc),page=isNew?null:diary?this.diaryPage():this.recordPage();
    this.editing={doc:isNew&&!diary?null:doc,page,isNew,diary,version:versionOf(doc),draft:diary?{name:page?.name||"",date:page?.getFlag(ID,"date")||""}:isNew?{name:"",section:this.section,folderId:this.currentFolder,subtitle:"",image:"",facts:[],quest:{status:"active",objectives:[]},map:{pins:[],labels:[]}}:{...copy(m),name:doc.name,folderId:folderIdOf(doc)}};this.editing.body=diary?page?.text?.content||"":isNew?"":getBody(doc,page?.id);await this.render({force:true});}
  async buildEditor(reader){
    const edit=this.editing,draft=edit.draft,form=node("form","wc-editor");form.addEventListener("input",()=>this.dirty=true);form.addEventListener("change",()=>this.dirty=true);const heading=node("div","wc-editor-heading");heading.append(node("h2","",edit.diary?(edit.isNew?"Новая запись дневника":"Редактировать запись"):(edit.isNew?"Новый журнал":"Редактировать журнал")),referenceButtons(edit.diary?edit.page:edit.doc));form.append(heading);const conflict=node("p","wc-conflict","Запись изменена другим пользователем. Скопируйте свой текст и откройте редактор заново.");conflict.hidden=!this.conflict;form.append(conflict);
    const grid=node("div","wc-edit-grid"),main=node("div","wc-edit-main"),side=node("aside","wc-edit-side"),title=field("Название",draft.name,{required:true});title.input.maxLength=140;main.append(title.wrap);const inputs={};let framing,mapImage;
    const folderOptions=()=>{const values={"":"В корне раздела"};for(const f of sectionFolders(inputs.section?.input.value||draft.section))values[f.id]=folderLabel(f.id);return values;};
    if(edit.diary){inputs.date=field("Дата или пометка",draft.date);main.append(inputs.date.wrap);}else{
      if(fullGM()){inputs.section=selectField("Раздел",CATALOGS,draft.section);main.append(inputs.section.wrap);}inputs.folderId=selectField("Папка",folderOptions(),draft.folderId||"");main.append(inputs.folderId.wrap);inputs.subtitle=field("Краткое описание",draft.subtitle,{tag:"textarea",rows:2});main.append(inputs.subtitle.wrap);
      framing=button("Редактировать изображение",async()=>{
        if(this.imageEditor?.rendered){this.imageEditor.bringToFront();return;}
        this.imageEditor=new CodexImageEditor({path:draft.image,frame:draft.imageFrame,mode:draft.imageMode,apply:(path,frame,mode)=>{
          if(this.editing!==edit)return;draft.image=path;draft.imageFrame=frame;draft.imageMode=mode;inputs.mapImage.input.value=path;this.dirty=true;
        }});await this.imageEditor.render({force:true});
      },{icon:"crop-simple",cls:"wc-edit-image"});side.append(framing);
      // Maps use their full source and their own canvas, rather than a portrait crop.
      mapImage=node("div","wc-map-image-source");inputs.mapImage=field("Изображение карты",draft.image);inputs.mapImage.input.addEventListener("change",()=>draft.image=inputs.mapImage.input.value);
      mapImage.append(inputs.mapImage.wrap,button("Выбрать файл карты",()=>new foundry.applications.apps.FilePicker({type:"image",current:inputs.mapImage.input.value,callback:path=>{inputs.mapImage.input.value=path;draft.image=path;this.dirty=true;}}).render({force:true}),{icon:"image"}));side.append(mapImage);

    }
    const body=node("div","wc-field wc-body-editor");body.append(node("span","","Основной текст"));this.editorElement=richEditor(edit.body,edit.diary?edit.page||edit.doc:(edit.page||edit.doc));this.editorElement.setAttribute("aria-label","Основной текст");body.append(this.editorElement);main.append(body);
    const questBlock=node("section","wc-editor-section");let questSelect;
    if(!edit.diary){
      draft.facts??=[];side.append(node("h3","wc-fact-edit-title","Основные сведения"));const facts=node("div");const drawFacts=()=>{facts.replaceChildren();draft.facts.forEach((f,i)=>{const row=node("div","wc-fact-row"),label=field("Название сведения",f.label),value=field("Значение",f.value,{tag:"textarea",rows:2});label.input.maxLength=150;label.input.addEventListener("input",()=>f.label=label.input.value);value.input.addEventListener("input",()=>f.value=value.input.value);const controls=node("div","wc-actions");controls.append(button("Выше",()=>{[draft.facts[i-1],draft.facts[i]]=[f,draft.facts[i-1]];this.dirty=true;drawFacts();},{disabled:i===0}),button("Ниже",()=>{[draft.facts[i+1],draft.facts[i]]=[f,draft.facts[i+1]];this.dirty=true;drawFacts();},{disabled:i===draft.facts.length-1}),button("Убрать",()=>{draft.facts.splice(i,1);this.dirty=true;drawFacts();}));row.append(label.wrap,value.wrap,controls);facts.append(row);});};drawFacts();side.append(facts,button("Добавить сведение",()=>{draft.facts.push({label:"",value:""});this.dirty=true;drawFacts();facts.lastChild.querySelector("input").focus();},{icon:"plus"}));
      draft.quest??={status:"active",objectives:[]};draft.quest.objectives??=[];questSelect=selectField("Состояние задания",QUEST_STATES,draft.quest.status);questBlock.append(questSelect.wrap);const rows=node("div"),head=node("div","wc-editor-section-header");head.append(node("h3","","Цели задания"),button("Добавить цель",()=>{draft.quest.objectives.push({id:uid(),text:"",state:"todo"});this.dirty=true;drawGoals();rows.lastChild.querySelector("input").focus();},{icon:"plus"}));questBlock.append(head,rows);const drawGoals=()=>{rows.replaceChildren();draft.quest.objectives.forEach((o,i)=>{const row=node("div","wc-objective-row"),text=field(`Цель ${i+1}`,o.text),state=selectField("Состояние цели",OBJECTIVE_STATES,o.state);text.input.addEventListener("input",()=>o.text=text.input.value);state.input.addEventListener("change",()=>o.state=state.input.value);const controls=node("div","wc-actions");controls.append(button("Выше",()=>{[draft.quest.objectives[i-1],draft.quest.objectives[i]]=[o,draft.quest.objectives[i-1]];this.dirty=true;drawGoals();},{disabled:i===0}),button("Ниже",()=>{[draft.quest.objectives[i+1],draft.quest.objectives[i]]=[o,draft.quest.objectives[i+1]];this.dirty=true;drawGoals();},{disabled:i===draft.quest.objectives.length-1}),button("Удалить",()=>{draft.quest.objectives.splice(i,1);this.dirty=true;drawGoals();}));row.append(text.wrap,state.wrap,controls);rows.append(row);});};drawGoals();main.append(questBlock);
    }
    const visibility=()=>{const section=inputs.section?.input.value||draft.section;questBlock.hidden=edit.diary||section!=="quests";body.hidden=!edit.diary&&section==="maps";if(!edit.diary){framing.hidden=section==="maps";mapImage.hidden=section!=="maps";side.hidden=section==="maps";if(section==="maps"){side.hidden=false;side.querySelector(".wc-fact-edit-title").hidden=true;for(const el of [side.querySelector(".wc-fact-edit-title").nextSibling,side.lastChild])el.hidden=true;}else{side.querySelector(".wc-fact-edit-title").hidden=false;side.querySelector(".wc-fact-edit-title").nextSibling.hidden=false;side.lastChild.hidden=false;}}};visibility();inputs.section?.input.addEventListener("change",()=>{const select=inputs.folderId.input;select.replaceChildren();for(const [id,label] of Object.entries(folderOptions())){const o=node("option","",label);o.value=id;select.append(o);}visibility();});
    grid.append(main);if(!edit.diary)grid.append(side);else grid.classList.add("wc-diary-edit");form.append(grid);
    const actions=node("div","wc-actions wc-editor-actions");if((!edit.diary&&fullGM()&&edit.doc)||(edit.diary&&edit.page&&this.canWriteDiary(edit.doc)))actions.append(button("Удалить запись",()=>this.deleteCurrent(),{icon:"trash",cls:"wc-delete-inline"}));actions.append(button("Отмена",()=>this.navigate(()=>{})));const save=node("button","wc-button wc-primary","Сохранить");save.type="submit";actions.append(save);form.append(actions);
    form.addEventListener("submit",async event=>{event.preventDefault();if(this.saving)return;if(!title.input.value.trim()){title.input.setCustomValidity("Введите название");title.input.reportValidity();return;}if(this.conflict){report(new Error("Запись уже изменена. Скопируйте текст и откройте её заново."));return;}save.disabled=true;this.saving=true;
      try{this.editorElement.save();const body=sanitizeHTML(String(this.editorElement.value||""));draft.name=title.input.value.trim();if(edit.diary){draft.date=inputs.date.input.value;const page=await saveDiary(edit.doc,edit.page,draft,body,edit.version);this.diaryPageId=page.id;}else{for(const key of ["section","folderId","subtitle"])if(inputs[key])draft[key]=inputs[key].input.value;if(draft.section==="maps")draft.image=inputs.mapImage.input.value;if(safeImagePath(draft.image)!==draft.image.trim())throw new Error("Укажите путь к файлу изображения или HTTP(S). Если вы используете ссылку, проверьте её доступность.");if(draft.facts.some(f=>!f.label.trim()||!f.value.trim()))throw new Error("Заполните название и значение каждого сведения или удалите пустые поля.");if(draft.section==="quests"&&draft.quest.objectives.some(o=>!o.text.trim()))throw new Error("Заполните текст каждой цели или удалите пустые цели.");draft.quest.status=questSelect.input.value;const doc=edit.doc?await saveRecord(edit.doc,draft,body,edit.version,edit.page?.id):await createRecord(draft,body);this.docId=doc.id;this.section=meta(doc).section;this.lastSelection[this.section]=doc.id;this.currentFolder=folderIdOf(doc);}
        await this.imageEditor?.close();this.imageEditor=null;this.editing=null;this.editorElement=null;this.dirty=false;this.conflict=false;await this.render({force:true});
      }catch(error){report(error);save.disabled=false;}finally{this.saving=false;}
    });title.input.addEventListener("input",()=>title.input.setCustomValidity(""));reader.append(form);
  }
  registerContextMenus(){
    const run=action=>async(event,target)=>{event.preventDefault();try{await action(target);}catch(error){report(error);}};
    if(fullGM()){
      this._createContextMenu(()=>[
        {label:"Настроить доступ",icon:"fa-solid fa-key",onClick:run(target=>this.openOwnership(game.journal.get(target.dataset.record)))},
        {label:"Удалить запись",icon:"fa-solid fa-trash",onClick:run(target=>this.deleteRecordEntry(game.journal.get(target.dataset.record)))}
      ],".wc-page[data-record]");
      this._createContextMenu(()=>[
        {label:"Редактировать папку",icon:"fa-solid fa-pen",onClick:run(target=>this.folderEditor(game.folders.get(target.dataset.codexFolder)))},
        {label:"Удалить папку",icon:"fa-solid fa-trash",onClick:run(target=>this.deleteFolderEntry(game.folders.get(target.dataset.codexFolder)))}
      ],"summary[data-codex-folder]");
    }
    this._createContextMenu(()=>[
      {label:"Удалить запись дневника",icon:"fa-solid fa-trash",visible:target=>this.canWriteDiary(game.journal.get(target.dataset.diary)),onClick:run(target=>{
        const doc=game.journal.get(target.dataset.diary);return this.deleteDiaryEntry(doc,doc?.pages.get(target.dataset.diaryPage));
      })}
    ],".wc-page[data-diary-page]");
  }
  async deleteRecordEntry(doc){
    if(!fullGM()||meta(doc)?.kind!=="record")throw new Error("Удалять записи может только мастер.");
    if(this.saving||!await confirm("<p>Удалить эту запись? Это действие нельзя отменить.</p>"))return;
    if(!await this.leaveEditor())return;
    await this.perform(async()=>{await deleteRecord(doc);if(this.docId===doc.id)this.docId=null;});
  }
  async deleteFolderEntry(folder){
    if(!fullGM()||!folder?.getFlag(ID,"folderSection"))throw new Error("Удалять папки может только мастер.");
    if(this.saving||!await confirm("<p>Удалить эту папку? Записи и вложенные папки сохранятся и будут перенесены на уровень выше.</p>"))return;
    if(!await this.leaveEditor())return;
    await this.perform(async()=>{const parent=await deleteFolder(folder);if(this.currentFolder===folder.id)this.currentFolder=parent;this.folders.delete(folder.id);});
  }
  async deleteDiaryEntry(doc,page){
    if(!this.canWriteDiary(doc)||!page||doc.pages.get(page.id)!==page)throw new Error("Удалять записи дневника может только его автор.");
    if(this.saving||!await confirm("<p>Удалить эту запись дневника? Это действие нельзя отменить.</p>"))return;
    if(!await this.leaveEditor())return;
    await this.perform(async()=>{await doc.deleteEmbeddedDocuments("JournalEntryPage",[page.id]);if(this.diaryId===doc.id&&this.diaryPageId===page.id)this.diaryPageId=null;});
  }
  async deleteCurrent(){const edit=this.editing;if(!edit)return;return edit.diary?this.deleteDiaryEntry(edit.doc,edit.page):this.deleteRecordEntry(edit.doc);}
}

