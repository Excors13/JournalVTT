import {ID,copy,roleOwnership,sameOwnership,ownershipPatch} from "./model.js";
import {fullGM,managedRecords,meta,policies,canCreateInSection} from "./store.js";

export function collaborativePolicies(value){
  const next=copy(value);for(const rule of Object.values(next))for(const role of [1,2])if(rule[role]===2)rule[role]=3;return next;
}
function pageLevel(page,user){return Number(page.ownership?.[user.id]??page.ownership?.default??-1);}
function hasSecretText(doc){
  return doc.pages.some(page=>{
    const html=String(page.text?.content||"");if(!html)return false;
    const template=globalThis.document?.createElement?.("template");
    if(template?.content?.querySelector){template.innerHTML=html;return Boolean(template.content.querySelector(".secret:not(.revealed):not([data-revealed='true'])"));}
    // Conservative fallback for non-browser tooling. Encoded classes also need
    // review; an entity can encode the word 'secret' in an attribute.
    return /\bclass\s*=\s*(?:"[^"]*\bsecret\b|'[^']*\bsecret\b|[^\s>]*secret)/i.test(html)||/\bclass\s*=[^>]*&#/i.test(html);
  });
}
function canReadWholeJournal(doc,user,secret){return !secret&&doc.testUserPermission(user,"OBSERVER")&&doc.pages.every(page=>{const level=pageLevel(page,user);return (level<0||level>=2)&&page.testUserPermission(user,"OBSERVER");});}

/** One GM-run upgrade. Afterwards all edits and creates are native user writes. */
export async function migrateIndependentAccess(){
  if(!fullGM()||Number(game.settings.get(ID,"independentAccessVersion"))>=1)return {updated:0,restricted:0};
  const previous=game.settings.get("core","permissions")||game.permissions||{},permissions=copy(previous),roles=Array.isArray(permissions.JOURNAL_CREATE)?permissions.JOURNAL_CREATE:[];
  permissions.JOURNAL_CREATE=[...new Set([...roles,1,2])];
  if(JSON.stringify(permissions)!==JSON.stringify(previous))await game.settings.set("core","permissions",permissions);
  const rules=policies(),next=collaborativePolicies(rules);if(JSON.stringify(next)!==JSON.stringify(rules))await game.settings.set(ID,"policies",next);
  const collaborators=game.users.filter(u=>[1,2].includes(Number(u.role))),updates=[];let restricted=0;
  for(const doc of managedRecords()){
    const m=meta(doc),ownership=copy(doc.ownership),pendingAuthor=game.users.get(m.creatorId),secret=hasSecretText(doc);
    // Finish only legacy pending grants authorized by current GM policy. Never
    // trust an ownership map or role policy submitted in player-editable flags.
    if(m.accessMode==="section"&&m.ownershipPending&&pendingAuthor&&[1,2].includes(Number(pendingAuthor.role))&&doc.testUserPermission(pendingAuthor,"OWNER")&&canCreateInSection(m.section,pendingAuthor)){
      const target=roleOwnership(next,m.section,game.users.contents);
      for(const user of collaborators){
        if(target[user.id]!==3)continue;
        const restrictedContent=secret||doc.pages.some(page=>{const level=pageLevel(page,user);return level>=0&&level<2;});
        if(!restrictedContent)ownership[user.id]=3;else restricted++;
      }
    }
    for(const user of collaborators){
      if(doc.testUserPermission(user,"OWNER")||!doc.testUserPermission(user,"OBSERVER"))continue;
      if(canReadWholeJournal(doc,user,secret))ownership[user.id]=3;else restricted++;
    }
    const change={_id:doc.id,[`flags.${ID}.data.accessMode`]:"manual",[`flags.${ID}.data.ownershipPending`]:false,[`flags.${ID}.data.folderPending`]:false};
    if(!sameOwnership(doc.ownership,ownership))change.ownership=ownershipPatch(doc.ownership,ownership);
    // Visible pages of owners can have an old explicit OBSERVER grant. Repair
    // those grants, retaining NONE/LIMITED and inheriting pages as they are.
    const pages=[];
    for(const page of doc.pages){const grants={};for(const user of collaborators)if(Number(ownership[user.id]??ownership.default??0)===3&&pageLevel(page,user)===2){if(secret)restricted++;else grants[user.id]=3;}if(Object.keys(grants).length)pages.push({_id:page.id,ownership:grants});}
    if(pages.length)await doc.updateEmbeddedDocuments("JournalEntryPage",pages,{wcManaged:true});
    if(change.ownership||m.accessMode!=="manual"||m.ownershipPending||m.folderPending)updates.push(change);
  }
  if(updates.length)await CONFIG.JournalEntry.documentClass.updateDocuments(updates,{wcManaged:true});
  // Mark complete only after every operation succeeds; retries are idempotent.
  await game.settings.set(ID,"independentAccessVersion",1);
  ui.notifications.info?.("Кодекс: самостоятельная работа игроков настроена.");
  if(restricted)ui.notifications.warn(`Кодекс: ${restricted} назначений владения пропущено из-за закрытых страниц или секретных блоков. Их доступ сохранён.`);
  return {updated:updates.length,restricted};
}
