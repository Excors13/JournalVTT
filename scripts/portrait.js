import {cleanImageFrame,safeImagePath} from "./model.js";
import {node,icon,button,field,report} from "./dom.js";

// Source pixels and percentages use one aspect ratio in the editor and reader.
const aspect=mode=>mode==="panorama"?4:5/6;
export function frameGeometry(width,height,value,mode){
  width=Number(width);height=Number(height);if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)return null;
  const ratio=aspect(mode),frame=cleanImageFrame(value),scale=(frame.fit==="contain"?Math.min(ratio/width,1/height):Math.max(ratio/width,1/height))*frame.zoom;
  const w=width*scale/ratio*100,h=height*scale*100;
  return {width:w,height:h,left:(100-w)*frame.x,top:(100-h)*frame.y};
}
export function panImageFrame(value,geometry,dx,dy,width,height){
  const frame=cleanImageFrame(value),gapX=width*(1-geometry.width/100),gapY=height*(1-geometry.height/100);
  return cleanImageFrame({...frame,x:frame.x+(Math.abs(gapX)>0.5?dx/gapX:0),y:frame.y+(Math.abs(gapY)>0.5?dy/gapY:0)});
}
export function portraitFrame(path,value,{alt="",placeholder="image",mode="portrait",onStatus=()=>{},onOpen}={}){
  const element=node("div","wc-art");let frame=cleanImageFrame(value),source=null,image=null;
  element.dataset.mode=mode;
  const draw=()=>{
    if(!image)return;
    // Show the source immediately; use the saved exact crop once dimensions exist.
    const geometry=frameGeometry(image.naturalWidth,image.naturalHeight,frame,mode);
    if(geometry)Object.assign(image.style,{...Object.fromEntries(Object.entries(geometry).map(([key,value])=>[key,`${value}%`])),objectFit:"fill",objectPosition:"50% 50%"});
    else Object.assign(image.style,{width:`${frame.zoom*100}%`,height:`${frame.zoom*100}%`,left:`${(1-frame.zoom)*frame.x*100}%`,top:`${(1-frame.zoom)*frame.y*100}%`,objectFit:frame.fit,objectPosition:`${frame.x*100}% ${frame.y*100}%`});
  };
  const setSource=path=>{
    const next=safeImagePath(path);if(next===source&&(image||!next))return;source=next;image=null;element.replaceChildren();element.classList.remove("wc-image-loading");
    if(onOpen){if(next){element.classList.add("wc-image-open");element.setAttribute("role","button");element.tabIndex=0;element.setAttribute("aria-label","Открыть изображение в Foundry");}else{element.classList.remove("wc-image-open");element.removeAttribute("role");element.removeAttribute("aria-label");element.tabIndex=-1;}}
    if(!next){element.dataset.imageState="empty";element.append(icon(placeholder),node("span","","Изображение страницы"));onStatus("empty");return;}
    const img=node("img","wc-framed-image"),status=node("span","wc-image-state","Загрузка изображения…");image=img;img.alt=alt;img.draggable=false;img.decoding="async";img.loading="eager";img.fetchPriority="high";status.setAttribute("role","status");
    const ready=()=>{if(image!==img)return;draw();status.hidden=true;element.dataset.imageState="ready";element.classList.remove("wc-image-loading");onStatus("ready");};
    img.addEventListener("load",ready);
    img.addEventListener("error",()=>{if(image!==img)return;image=null;element.dataset.imageState="error";element.classList.remove("wc-image-loading");element.replaceChildren(icon(placeholder),node("span","wc-image-state","Не удалось загрузить изображение."));onStatus("error");});
    element.append(img,status);draw();element.dataset.imageState="loading";element.classList.add("wc-image-loading");onStatus("loading");img.src=next;if(img.complete&&img.naturalWidth)ready();
  };
  if(onOpen){
    const open=async()=>{if(source&&image?.naturalWidth)try{await onOpen(source);}catch(error){report(error);}};element.addEventListener("click",open);element.addEventListener("keydown",event=>{if(["Enter"," "].includes(event.key)){event.preventDefault();open();}});
  }
  setSource(path);
  return {element,setMode:next=>{mode=next;element.dataset.mode=mode;draw();},get image(){return image;},get source(){return source;},setSource,setFrame:value=>{frame=cleanImageFrame(value);draw();}};
}

// Inverse of the reader geometry: the selected rectangle in source pixels.
export function cropRectangle(width,height,value,mode){
  const geometry=frameGeometry(width,height,value,mode);if(!geometry)return null;
  return {x:-geometry.left/geometry.width*width,y:-geometry.top/geometry.height*height,width:100/geometry.width*width,height:100/geometry.height*height};
}
export function frameFromCrop(width,height,rect,value,mode){
  const previous=cleanImageFrame(value),base=cropRectangle(width,height,{...previous,zoom:1},mode);
  if(!base||!Number.isFinite(rect.width)||rect.width<=0)return previous;
  const zoom=Math.max(0.25,Math.min(4,base.width/rect.width)),w=base.width/zoom,h=w/aspect(mode);
  return cleanImageFrame({...previous,zoom,x:Math.abs(width-w)>0.000001?rect.x/(width-w):0.5,y:Math.abs(height-h)>0.000001?rect.y/(height-h):0.5});
}
export function imageCropEditor(path,value,onChange=()=>{},mode="portrait"){
  const element=node("section","wc-crop-editor"),stage=node("div","wc-crop-stage"),sourceImage=node("img","wc-crop-source"),selection=node("div","wc-crop-selection"),status=node("p","wc-frame-status");
  sourceImage.draggable=false;sourceImage.alt="Исходное изображение";selection.tabIndex=0;selection.setAttribute("role","group");status.setAttribute("aria-live","polite");
  let frame=cleanImageFrame(value),source=null,ready=false,drag=null,scene=null,observer;
  const preview=portraitFrame("",frame,{alt:"Предпросмотр кадра"});preview.element.classList.add("wc-frame-preview");
  const aside=node("aside","wc-crop-preview"),format=node("fieldset","wc-format");
  const frames={},choices=[];
  const defaultFrame=()=>cleanImageFrame({y:mode==="panorama"?0.2:0.5});
  format.append(node("legend","","Вид изображения"));
  aside.append(node("h3","","Результат"),preview.element,format);
  function choose(next){
    frames[mode]=frame;
    mode=next;
    frame=frames[mode]??defaultFrame();
    drag=null;
    preview.setMode(mode);
    const ratio=mode==="panorama"?"4:1":"5:6";
    selection.setAttribute("aria-label","Область кадра "+ratio+". Стрелки — переместить, плюс и минус — изменить размер.");
    for(const choice of choices)choice.setAttribute("aria-pressed",String(choice.dataset.mode===mode));
    update(frame);
  }
  for(const [key,text] of [["portrait","Обычное"],["panorama","Панорама"]]){
    const choice=button(text,()=>choose(key),{icon:key==="portrait"?"portrait":"panorama"});
    choice.dataset.mode=key;choices.push(choice);format.append(choice);
  }
  for(const corner of ["nw","ne","sw","se"]){const handle=node("span",`wc-crop-handle wc-crop-${corner}`);handle.dataset.corner=corner;selection.append(handle);}
  stage.append(sourceImage,selection);const workspace=node("div","wc-crop-workspace");workspace.append(stage,aside);element.append(workspace,status);
  const zoom=field("Масштаб изображения",frame.zoom);zoom.input.type="range";zoom.input.min="0.25";zoom.input.max="4";zoom.input.step="0.01";zoom.input.dataset.frameControl="zoom";
  const output=node("output");zoom.wrap.append(output);
  const draw=(refit=true)=>{
    zoom.input.value=String(frame.zoom);output.textContent=`${Math.round(frame.zoom*100)}%`;preview.setFrame(frame);selection.hidden=!ready;sourceImage.hidden=!ready;
    if(!ready)return;
    const width=sourceImage.naturalWidth,height=sourceImage.naturalHeight,rect=cropRectangle(width,height,frame,mode),box=stage.getBoundingClientRect();
    if(refit||!scene){const left=Math.min(0,rect.x),top=Math.min(0,rect.y),w=Math.max(width,rect.x+rect.width)-left,h=Math.max(height,rect.y+rect.height)-top,scale=Math.max(0.001,Math.min(Math.max(1,box.width-36)/w,Math.max(1,box.height-36)/h));scene={scale,x:(box.width-w*scale)/2-left*scale,y:(box.height-h*scale)/2-top*scale};}
    for(const [el,r] of [[sourceImage,{x:0,y:0,width,height}],[selection,rect]])Object.assign(el.style,{left:`${scene.x+r.x*scene.scale}px`,top:`${scene.y+r.y*scene.scale}px`,width:`${r.width*scene.scale}px`,height:`${r.height*scene.scale}px`});
  };
  const update=(next,refit=true)=>{frame=cleanImageFrame(next);draw(refit);onChange({...frame});};
  const resize=factor=>{const rect=cropRectangle(sourceImage.naturalWidth,sourceImage.naturalHeight,frame,mode);if(!ready||!rect)return;const next={...rect,width:rect.width*factor};next.x=rect.x+(rect.width-next.width)/2;next.y=rect.y+(rect.height-next.width/aspect(mode))/2;update(frameFromCrop(sourceImage.naturalWidth,sourceImage.naturalHeight,next,frame,mode));};
  zoom.input.addEventListener("input",()=>update({...frame,zoom:Number(zoom.input.value)}));
  const controls=node("div","wc-crop-controls");controls.append(zoom.wrap,button("Уменьшить рамку",()=>resize(0.9)),button("Увеличить рамку",()=>resize(1.1)),button("Заполнить рамку",()=>update(cleanImageFrame())),button("Показать целиком",()=>update({...cleanImageFrame(),fit:"contain"})));element.append(controls);
  selection.addEventListener("pointerdown",event=>{
    if(event.button!==0||!ready||drag)return;event.preventDefault();event.stopPropagation();selection.focus?.();
    drag={id:event.pointerId,x:event.clientX,y:event.clientY,rect:cropRectangle(sourceImage.naturalWidth,sourceImage.naturalHeight,frame,mode),frame:{...frame},scale:scene.scale,corner:event.target.dataset.corner};selection.setPointerCapture?.(event.pointerId);
  });
  selection.addEventListener("pointermove",event=>{
    if(!drag||event.pointerId!==drag.id)return;event.preventDefault();const dx=(event.clientX-drag.x)/drag.scale,dy=(event.clientY-drag.y)/drag.scale,rect={...drag.rect};
    if(drag.corner){const sx=drag.corner.includes("e")?1:-1,sy=drag.corner.includes("s")?1:-1,slope=1/aspect(mode),change=(sx*dx+sy*dy*slope)/(1+slope*slope),w=sourceImage.naturalWidth,h=sourceImage.naturalHeight,base=cropRectangle(w,h,{...drag.frame,zoom:1},mode);rect.width=Math.max(base.width/4,Math.min(base.width/0.25,rect.width+change));if(sx<0)rect.x=drag.rect.x+drag.rect.width-rect.width;if(sy<0)rect.y=drag.rect.y+drag.rect.height-rect.width/aspect(mode);
    }else{rect.x+=dx;rect.y+=dy;}
    update(frameFromCrop(sourceImage.naturalWidth,sourceImage.naturalHeight,rect,drag.frame,mode),false);
  });
  const stop=event=>{if(drag?.id!==event.pointerId)return;drag=null;draw();};for(const name of ["pointerup","pointercancel","lostpointercapture"])selection.addEventListener(name,stop);
  selection.addEventListener("keydown",event=>{
    const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];if(!delta&&!['+','-','='].includes(event.key))return;event.preventDefault();event.stopPropagation();
    if(!delta){resize(event.key==='-'?1.1:0.9);return;}if(!ready)return;const rect=cropRectangle(sourceImage.naturalWidth,sourceImage.naturalHeight,frame,mode),step=rect.width*(event.shiftKey?0.1:0.01);update(frameFromCrop(sourceImage.naturalWidth,sourceImage.naturalHeight,{...rect,x:rect.x+delta[0]*step,y:rect.y+delta[1]*step},frame,mode));
  });
  sourceImage.addEventListener("load",()=>{ready=true;status.textContent="Перемещайте рамку. Потяните за угол, чтобы изменить её размер.";draw();});
  sourceImage.addEventListener("error",()=>{ready=false;status.textContent="Не удалось загрузить изображение. Проверьте путь и доступ к файлу.";draw();});
  const setSource=path=>{const next=safeImagePath(path);if(next===source)return;source=next;ready=false;drag=null;scene=null;delete frames.portrait;delete frames.panorama;frame=defaultFrame();preview.setSource(next);status.textContent=next?"Загрузка изображения…":"Выберите изображение.";if(next)sourceImage.src=next;else sourceImage.removeAttribute("src");draw();};
  setSource(path);frame=cleanImageFrame(value);choose(mode);
  return {element,setSource,getMode:()=>mode,getFrame:()=>({...frame}),get ready(){return ready;},mount:()=>{if(typeof ResizeObserver!=="undefined"){observer=new ResizeObserver(()=>draw());observer.observe(stage);}draw();},destroy:()=>{observer?.disconnect();drag=null;}};
}
