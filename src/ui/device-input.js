import { DEFAULT_MAPPING, validMapping } from '../core/devices.js';
import { active, terminalBytes, virtualKey, deviceHit, drawDevice, isDevice } from './device-layout.js';
import { t } from './i18n.js';

export function attachDevices(app,canvas,toast,options={}) {
  const { onWindowStateChange } = options || {};
  let focus=null, mapping=null, enabled=false, order=2000;
  const popups=new Map();
  // 映射归属于打开的实例，不随键帽焦点或窗口失焦切换。
  let mappedPath=null;
  const holds=new Map();
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const resolve=path=>app.resolveDevice?.(path);
  function redraw() {
    app.requestRender();
  }
  function mask(path) {
    let result=0;
    for(const targets of holds.values()) for(const t of targets) {
      if(same(t.path,path)) result|=1<<t.bit;
    }
    return result;
  }
  function set(source,targets=[]) {
    const old=holds.get(source)||[];
    const changed=new Map([...old,...targets].map(t=>[JSON.stringify(t.path),t.path]));
    const before=Array.from(changed.values(),path=>({path,mask:mask(path)}));
    if(targets.length) holds.set(source,targets);
    else holds.delete(source);
    const events=before.filter(t=>resolve(t.path)&&t.mask!==mask(t.path)).map(({path})=>({path,mask:mask(path)}));
    if(events.length) app.sendDevices(events);
  }
  function release(discard=false) {
    const paths=new Map();
    for(const targets of holds.values()) for(const {path} of targets) {
      if(resolve(path)) paths.set(JSON.stringify(path),{path,mask:0});
    }
    holds.clear();
    if(!discard&&paths.size) app.sendDevices([...paths.values()]);
  }
  function leave() {
    if(!focus) return;
    focus=null;
    Object.assign(active,{component:null,caps:false,shift:false,ctrl:false,alt:false,physicalCaps:false});
    active.pressed.clear();
    redraw();
  }
  function activate(path) {
    if(same(focus,path)) return;
    leave();
    focus=path;
    active.component=resolve(path)?.component;
    redraw();
  }
  function send(key,modifiers) {
    const bytes=terminalBytes(key,modifiers);
    if(!bytes.length || !focus) return;
    const current=resolve(focus);
    const queue=current?.evaluation?.devices?.[current.component.id]?.queue;
    if(!queue) return;
    // 一次按键只提交一个批次，避免残留半个转义序列。
    if(queue.length+bytes.length>16) {
      toast.show(t('键盘缓冲区空间不足，本次按键未写入'));
      return;
    }
    app.sendDevices(bytes.map(byte=>({path:focus,byte})));
    active.shift=active.ctrl=active.alt=false;
  }
  function modifiers(event) {
    return {
      ctrlKey:active.ctrl || event.ctrlKey || active.pressed.has('ControlLeft') || active.pressed.has('ControlRight'),
      altKey:active.alt || event.altKey || active.pressed.has('AltLeft') || active.pressed.has('AltRight')
    };
  }
  const touches=new Map();
  function press(path,k,event) {
    const c=resolve(path)?.component;
    if(!c) return false;
    enabled=true;
    // 点击浮窗键帽只输入字符，取消映射后不能悄悄重新接管物理键盘。
    if(c.type==='KEYBOARD8' && k) activate(path);
    else leave();
    if(!k) return false;
    event.preventDefault();
    try { event.target.setPointerCapture(event.pointerId); } catch {}
    if(c.type==='GAMEPAD8') set(event.pointerId,[{path,bit:k.i}]);
    else {
      touches.set(event.pointerId,k.code);
      active.pressed.add(k.code);
      if(k.code.startsWith('Control')) active.ctrl=!active.ctrl;
      else if(k.code.startsWith('Alt')) active.alt=!active.alt;
      else if(k.code.startsWith('Shift')) active.shift=!active.shift;
      else if(k.code==='CapsLock') active.caps=!active.caps;
      else {
        send(virtualKey(k,active.shift||active.pressed.has('ShiftLeft')||active.pressed.has('ShiftRight'),active.caps),modifiers(event));
      }
      redraw();
    }
    return true;
  }
  function up(event) {
    const id=event.pointerId;
    if(holds.has(id)) set(id);
    if(touches.has(id)) {
      active.pressed.delete(touches.get(id));
      touches.delete(id);
      redraw();
    }
  }
  function resetInput(discard=false) {
    enabled=false; touches.clear(); release(discard); leave();
  }
  function closePopup(popup) {
    if(same(mappedPath,popup.path)) mappedPath=null;
    if(same(focus,popup.path)) leave();
    const removed=popups.delete(JSON.stringify(popup.path));
    popup.element.remove();
    for(const [source,targets] of holds) {
      if(targets.some(t=>same(t.path,popup.path))) {
        set(source,targets.filter(t=>!same(t.path,popup.path)));
      }
    }
    if(removed) onWindowStateChange?.();
  }
  function cancel(discard=false) {
    resetInput(discard);
    if(!discard) return;
    mappedPath=null;
    for(const popup of popups.values()) popup.element.remove();
    popups.clear();
    mapping?.remove(); mapping=null;
  }
  let indexedComponents;
  const padIndex=new Map();
  function mappedPads(code) {
    const components=app.getState().components;
    if(indexedComponents!==components) {
      indexedComponents=components;
      padIndex.clear();
      for(const c of Object.values(components)) {
        if(c.type!=='GAMEPAD8') continue;
        (c.mapping||DEFAULT_MAPPING).forEach((key,bit)=>{
          if(!padIndex.has(key)) padIndex.set(key,[]);
          padIndex.get(key).push({path:[c.id],bit});
        });
      }
    }
    return padIndex.get(code)||[];
  }
  function key(e) {
    if(mapping) return true;
    if((!enabled && !mappedPath)||e.defaultPrevented||e.isComposing||e.target?.closest?.('input,select,textarea,[contenteditable=true],dialog')) return false;
    if(e.metaKey || e.getModifierState?.('AltGraph')) return false;
    if(!mappedPath && (e.ctrlKey || e.altKey)) return false;
    if(mappedPath) {
      if(!resolve(mappedPath)) return false;
      e.preventDefault();
      activate(mappedPath);
      active.physicalCaps=!!e.getModifierState?.('CapsLock');
      if(!e.repeat) {
        active.pressed.add(e.code);
        send(e.key,modifiers(e));
        redraw();
      }
      return true;
    }
    if(e.code==='Escape'||app.getMode()!=='select'||app.isDraftStructureLocked()) return false;
    const targets=[...mappedPads(e.code)];
    const paths=app.panelDevices?.()||[];
    for(const popup of popups.values()) paths.push(popup.path);
    for(const path of paths) {
      const c=resolve(path)?.component;
      if(c?.type!=='GAMEPAD8') continue;
      const bit=(c.mapping||DEFAULT_MAPPING).indexOf(e.code);
      if(bit>=0) targets.push({path,bit});
    }
    if(!targets.length) return false;
    e.preventDefault();
    if(!e.repeat) set(e.code,targets);
    return true;
  }
  function keyup(e) {
    if(holds.has(e.code)) set(e.code);
    if(active.pressed.delete(e.code)) redraw();
  }
  function button(parent,label,action) {
    const b=document.createElement('button');
    b.textContent=label; b.onclick=action; parent.append(b); return b;
  }
  app.editMapping=path=>{
    const c=resolve(path)?.component;
    if(!c) return;
    resetInput();
    const d=document.createElement('dialog');
    mapping=d;
    d.className='device-mapping';
    d.setAttribute('aria-label',t('Gamepad 8 按键映射'));
    const title=document.createElement('h3');
    title.textContent=t('Gamepad 8 · 按键映射');
    const instruction=document.createElement('p');
    instruction.textContent=t('点击要修改的按键，再按下新的键盘按键。');
    const grid=document.createElement('div');
    grid.className='mapping-grid';
    d.append(title,instruction,grid);
    let values=[...(c.mapping||DEFAULT_MAPPING)], capture=-1;
    const labels=['↑','↓','←','→','A','B','C','D'];
    function update() {
      buttons.forEach((b,i)=>{
        b.lastElementChild.textContent=i===capture?t('请按键'):values[i];
        b.setAttribute('aria-pressed',String(i===capture));
        b.title=labels[i]+' · '+values[i];
      });
      save.disabled=!validMapping(values)||values.includes('Escape');
      const shared=Object.values(app.getState().components).some(other=>other!==c&&other.type==='GAMEPAD8'&&(other.mapping||DEFAULT_MAPPING).some(v=>values.includes(v)));
      hint.textContent=save.disabled?t('按键重复或无效'):shared?t('与其他手柄共享按键'):'';
    }
    const buttons=labels.map((l,i)=>{
      const b=button(grid,l,()=>{ capture=i; update(); });
      b.append(document.createElement('kbd'));
      return b;
    });
    const hint=document.createElement('div');
    hint.setAttribute('role','status');
    const actions=document.createElement('footer');
    d.append(hint,actions);
    button(actions,t('恢复默认'),()=>{ values=[...DEFAULT_MAPPING];capture=-1;update(); });
    button(actions,t('取消'),()=>d.close());
    const save=button(actions,t('确定'),()=>{ app.mapDevice(path,values);d.close(); });
    save.className='primary';
    d.onkeydown=e=>{
      if(e.code==='Escape'||capture<0) return;
      e.preventDefault();
      if(!e.code||/^(Control|Meta|Alt)/.test(e.code)) return;
      values[capture]=e.code; capture=-1;update();
    };
    d.onclose=()=>{d.remove();if(mapping===d)mapping=null;};
    document.body.append(d); update();d.showModal();
  };
  app.openDevice=(path,placement)=>{
    const c=resolve(path)?.component;
    if(!isDevice(c)) return;
    enabled=true;
    const key=JSON.stringify(path);
    const existing=popups.get(key);
    if(existing) {
      existing.z=++order;
      existing.element.style.zIndex=String(existing.z);
      onWindowStateChange?.();
      return;
    }
    const element=document.createElement('div');
    element.style.cssText='position:fixed;left:50%;transform:translateX(-50%);bottom:6%;padding:10px;background:var(--ui-panel, #192534);border:1px solid #65778b;border-radius:10px;z-index:2000';
    const header=document.createElement('div');
    header.className='device-window-header';
    const title=document.createElement('span');
    title.textContent=c.type==='GAMEPAD8'?'Gamepad 8':'Keyboard 8';
    title.style.flex='1';
    header.append(title);
    element.append(header);
    let mapBtn=null;
    if(c.type==='GAMEPAD8') mapBtn=button(header,t('按键映射'),()=>app.editMapping(path));
    let toggle;
    if(c.type==='KEYBOARD8') {
      toggle=button(header,t('映射物理键盘'),()=>{
        enabled=true;
        leave();
        if(same(mappedPath,path)) mappedPath=null;
        else {
          release();
          mappedPath=path;
          activate(path);
        }
        toggle.blur();
        syncMapping();
      });
      toggle.className='keyboard-mapping-toggle';
    }
    function syncMapping() {
      if(!toggle) return;
      const mapped=same(mappedPath,path);
      const label=mapped?t('取消映射'):t('映射物理键盘');
      if(toggle.textContent===label && toggle.hasAttribute('aria-pressed')) return;
      toggle.textContent=label;
      toggle.title=mapped?t('取消映射物理键盘'):label;
      toggle.setAttribute('aria-pressed',String(mapped));
    }
    const close=button(header,'×',()=>closePopup(popup));
    close.className='device-close';
    close.title=t('关闭');
    close.setAttribute('aria-label',t('关闭'));
    const panel=document.createElement('canvas');
    panel.width=c.type==='GAMEPAD8'?600:1200;panel.height=c.type==='GAMEPAD8'?300:500;
    panel.style.cssText='display:block;touch-action:none;width:min(85vw,'+panel.width*.7+'px);height:auto';
    element.append(panel);document.body.append(element);
    const local={...c,sourceDevice:c,cx:0,cy:0,rotation:0};
    panel.onpointerdown=e=>{
      if(e.button!==0) return;
      const r=panel.getBoundingClientRect();
      press(path,deviceHit(local,{x:(e.clientX-r.left)*panel.width/r.width/5,y:(e.clientY-r.top)*panel.height/r.height/5}),e);
    };
    const popup={path:path.slice(),element,x:0,y:0,z:0,fit,refreshLocale(){
      if(mapBtn) mapBtn.textContent=t('按键映射');
      syncMapping();
      close.title=t('关闭');
      close.setAttribute('aria-label',t('关闭'));
    },paint(){
      syncMapping();
      const current=resolve(path);
      if(!current) return;
      const ctx=panel.getContext('2d');
      ctx.clearRect(0,0,panel.width,panel.height);
      drawDevice(ctx,{x:0,y:0,width:panel.width,height:panel.height},local,current.evaluation);
    }};
    function place(x,y) {
      element.style.transform='none';
      element.style.bottom='auto';
      const nx=Math.max(0,Math.min(x,window.innerWidth-element.offsetWidth));
      const ny=Math.max(0,Math.min(y,window.innerHeight-element.offsetHeight));
      element.style.left=nx+'px';
      element.style.top=ny+'px';
      popup.x=nx;
      popup.y=ny;
    }
    function fit() {
      const rect=element.getBoundingClientRect();
      place(rect.left,rect.top);
    }
    popup.z=++order;
    element.style.zIndex=String(popup.z);
    if(placement?.exact===true && Number.isFinite(placement.x) && Number.isFinite(placement.y)) {
      place(placement.x,placement.y);
    } else {
      fit();
      // 优先选择不遮挡已有窗口的位置，空间不足时错开标题栏。
      const others=Array.from(popups.values(),p=>p.element.getBoundingClientRect());
      const {width,height,left,top}=element.getBoundingClientRect();
      const candidates=[[left,top],[8,8],[window.innerWidth-width-8,8],
        [8,window.innerHeight-height-8],[window.innerWidth-width-8,window.innerHeight-height-8]];
      const free=candidates.find(([x,y])=>x>=0 && y>=0 && others.every(r=>
        x+width<=r.left || x>=r.right || y+height<=r.top || y>=r.bottom));
      const offset=8+32*(others.length%6);
      place(...(free || [offset,offset]));
    }
    let drag=null;
    header.onpointerdown=e=>{
      if(drag || e.button!==0 || e.target.closest('button')) return;
      e.preventDefault();
      const rect=element.getBoundingClientRect();
      drag={id:e.pointerId,dx:e.clientX-rect.left,dy:e.clientY-rect.top,startX:popup.x,startY:popup.y};
      // 合成事件可能没有可捕获的活动指针。
      try { header.setPointerCapture(e.pointerId); } catch {}
    };
    header.onpointermove=e=>{
      if(drag?.id===e.pointerId) place(e.clientX-drag.dx,e.clientY-drag.dy);
    };
    header.onlostpointercapture=header.onpointerup=header.onpointercancel=e=>{
      if(drag?.id===e.pointerId) {
        const finished=drag;
        drag=null;
        if(popup.x!==finished.startX || popup.y!==finished.startY) onWindowStateChange?.();
      }
    };
    popups.set(key,popup);
    popup.paint();
    onWindowStateChange?.();
  };
  function refreshLocale() {
    for(const popup of popups.values()) popup.refreshLocale();
  }
  app.refreshDeviceLocale=refreshLocale;
  app.closePanelDevice=path=>{
    for(const popup of popups.values()) {
      if(same(popup.path.slice(0,-1),path)) closePopup(popup);
    }
  };
  app.refreshDevice=()=>{
    if(focus) {
      const current=resolve(focus);
      if(!current) leave();
      else active.component=current.component;
    }
    for(const popup of popups.values()) {
      if(!resolve(popup.path)) closePopup(popup);
      else popup.paint();
    }
  };
  function closeAllDevices() {
    for(const popup of [...popups.values()]) closePopup(popup);
  }
  function exportDeviceWindows() {
    return Array.from(popups.values(), popup => ({
      type: 'device',
      path: popup.path.slice(),
      x: popup.x,
      y: popup.y,
      z: popup.z ?? 0
    }));
  }
  function restoreDeviceWindows(entries) {
    if(!Array.isArray(entries) || !entries.length) return;
    const sorted=entries.slice().sort((a,b)=>(a?.z??0)-(b?.z??0));
    for(const entry of sorted) {
      if(!entry || (entry.type && entry.type!=='device')) continue;
      if(!Array.isArray(entry.path) || !entry.path.length) continue;
      if(!resolve(entry.path)) continue;
      if(!Number.isFinite(entry.x) || !Number.isFinite(entry.y)) continue;
      app.openDevice(entry.path,{x:entry.x,y:entry.y,exact:true});
    }
  }
  app.closeAllDevices=closeAllDevices;
  app.exportDeviceWindows=exportDeviceWindows;
  app.restoreDeviceWindows=restoreDeviceWindows;
  window.addEventListener('pointerdown',e=>{
    const popup=Array.from(popups.values()).find(p=>p.element.contains(e.target));
    if(popup) {
      popup.z=++order;
      popup.element.style.zIndex=String(popup.z);
      onWindowStateChange?.();
    }
    enabled=e.target===canvas||!!popup;
    if(!enabled||e.button!==0) {leave();release();}
  },true);
  for(const type of ['pointerup','pointercancel','lostpointercapture']) window.addEventListener(type,up,true);
  window.addEventListener('resize',()=>{for(const popup of popups.values()) popup.fit();});
  window.addEventListener('blur',()=>resetInput());
  globalThis.document?.addEventListener?.('visibilitychange',()=>{if(document.hidden)resetInput();});
  return {key,keyup,cancel,leave,press,refreshLocale,closeAllDevices,exportDeviceWindows,restoreDeviceWindows};
}
