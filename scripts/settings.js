import {ID,CATALOGS,LEVELS} from "./model.js";
import {fullGM,policies,provisionDiaries} from "./store.js";
import {CodexBase} from "./base-app.js";
import {node,button,selectField,report} from "./dom.js";

export class CodexKeybindings extends foundry.applications.api.ApplicationV2 {
  render(){return new foundry.applications.sidebar.apps.ControlsConfig({initialCategory:ID}).render({force:true});}
}

export class CodexSettings extends CodexBase {
  static DEFAULT_OPTIONS={id:"world-codex-settings",position:{width:760,height:650},window:{title:"Кодекс мира — Доступ к новым журналам"}};
  async _renderHTML() {
    if(!fullGM())throw new Error("Настройки доступны только мастеру.");
    const root=node("div","wc-app wc-settings-view"),form=node("form","wc-editor");
    form.append(node("h1","","Доступ к новым журналам"),node("p","wc-note","Эти права назначаются новым журналам, которые создаёт мастер. Доступ к существующим журналам меняется через «Доступ» у конкретной записи. Фоновая перераздача владения отключена."));
    const rows=node("div","wc-policy-rows"),selects=[];
    for(const [section,name] of Object.entries(CATALOGS)){
      const row=node("div","wc-policy-row");row.append(node("h3","",name));
      for(const [role,label] of [[1,"Игрок"],[2,"Доверенный игрок"]]){
        const field=selectField(label,LEVELS,policies()[section][role]);field.input.dataset.section=section;field.input.dataset.role=String(role);selects.push(field.input);row.append(field.wrap);
      }rows.append(row);
    }
    form.append(rows,node("p","wc-note","Игрок создаёт журнал напрямую и сразу получает владение автора. Подключение мастера и его подтверждение не нужны. Владельцы редактируют существующие записи напрямую. Право «Наблюдатель» позволяет только читать."));
    form.append(node("p","wc-note","При первом входе мастера после обновления разрешение Foundry «Создание журналов» включается для игроков и доверенных игроков. Личные дневники остаются личными."));
    const actions=node("div","wc-actions");actions.append(button("Проверить личные дневники",()=>provisionDiaries(),{icon:"book"}),button("Отмена",()=>this.close()));
    const save=node("button","wc-button wc-primary","Сохранить");save.type="submit";actions.append(save);form.append(actions);
    form.addEventListener("submit",async e=>{
      e.preventDefault();if(!fullGM())return;save.disabled=true;
      try{
        const next=Object.fromEntries(Object.keys(CATALOGS).map(id=>[id,{}]));for(const s of selects)next[s.dataset.section][s.dataset.role]=Number(s.value);
        await game.settings.set(ID,"policies",next);
        ui.notifications.info("Кодекс: начальные права сохранены. Владение существующими записями не изменено.");
        await this.close();
      }catch(error){report(error);save.disabled=false;}
    });root.append(form);return root;
  }
}

