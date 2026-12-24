import { currentTheme, blockPalette, themeColor } from './theme.js';

export const isDevice = c => c?.type === 'GAMEPAD8' || c?.type === 'KEYBOARD8';
const pad = ['↑','↓','←','→','A','B','C','D'].map((label,i) => ({
  label, i, x:[31,31,19,43,99,87,75,87][i], y:[18,42,30,30,30,42,30,18][i], w:11,h:11
}));
const rows = [
  'Esc:Escape 1! 2@ 3# 4$ 5% 6^ 7& 8* 9( 0) -_ =+ BS:Backspace:2',
  'Tab:Tab:1.5 Q W E R T Y U I O P [{ ]} \\|:Backslash:1.5',
  "Caps:CapsLock:1.8 A S D F G H J K L ;:SEM ':Quote Enter:Enter:2.2",
  'Shift:ShiftLeft:1.7 Z X C V B N M ,< .> /? Shift:ShiftRight:1.3 ↑:ArrowUp Del:Delete',
  'Ctrl:ControlLeft:1.5 Alt:AltLeft:1.5 Space:Space:7 Alt:AltRight Ctrl:ControlRight ←:ArrowLeft ↓:ArrowDown →:ArrowRight'
];
const punctuation = {'-':'Minus','=':'Equal','[':'BracketLeft',']':'BracketRight',',':'Comma','.':'Period','/':'Slash'};
const keyboard = rows.flatMap((row,index) => {
  let x=12;
  return row.split(' ').map(token => {
    let [label,code,width] = token.split(':');
    if(code==='SEM') { label=';:'; code='Semicolon'; }
    if(code==='Quote') label+='"';
    const w=14.4*Number(width||1);
    const key={label,code: code || punctuation[label[0]] || (label.length===1?'Key'+label:'Digit'+label[0]),
      x:x+w/2,y:18+14*index,w:w-1,h:13};
    x+=w;
    return key;
  });
});
function layout(c) {
  return c.type==='GAMEPAD8' ? [120,60,pad] : [240,100,keyboard];
}
// 操作窗口采用固定的正向键帽坐标，与图纸占位和旋转无关。
export function deviceHit(c,{x,y}) {
  const [,,keys]=layout(c);
  return keys.find(k=>Math.abs(k.x-x)<=k.w/2 && Math.abs(k.y-y)<=k.h/2);
}
const terminalKeys = new Map([
  ['Escape',27], ['Enter',13], ['Backspace',8], ['Tab',9], ['Delete',127]
]);
const cursorKeys = new Map([['ArrowUp',65],['ArrowDown',66],['ArrowRight',67],['ArrowLeft',68]]);

// VT100 普通光标模式使用 ESC [ A/B/C/D。Alt 采用 ESC 前缀。
export function terminalBytes(key,{ctrlKey=false,altKey=false}={}) {
  if(cursorKeys.has(key)) return [27,91,cursorKeys.get(key)];
  let byte=terminalKeys.get(key);
  if(byte===undefined && typeof key==='string' && /^[ -~]$/.test(key)) {
    if(ctrlKey && !/^[a-z]$/i.test(key)) return [];
    byte=ctrlKey ? key.toUpperCase().charCodeAt(0)-64 : key.charCodeAt(0);
  }
  if(byte===undefined) return [];
  return altKey ? [27,byte] : [byte];
}
const controlNames='NUL SOH STX ETX EOT ENQ ACK BEL BS TAB LF VT FF CR SO SI DLE DC1 DC2 DC3 DC4 NAK SYN ETB CAN EM SUB ESC FS GS RS US SP'.split(' ');
export function virtualKey(k,shift,caps) {
  if(k.code==='Space') return ' ';
  if(k.code.startsWith('Key')) return shift!==caps?k.label:k.label.toLowerCase();
  return k.label.length===2 && k.code!=='Backspace' ? k.label[Number(shift)] : k.code;
}
export const active = {component:null,pressed:new Set(),caps:false,shift:false,ctrl:false,alt:false,physicalCaps:false};
function box(ctx,x,y,w,h,r,color) {
  ctx.fillStyle=color;
  ctx.beginPath();
  if(ctx.roundRect) ctx.roundRect(x,y,w,h,r);
  else ctx.rect(x,y,w,h);
  ctx.fill();
}
function drawKey(ctx,k,game,lit) {
    box(ctx,k.x-k.w/2,k.y-k.h/2,k.w,k.h,game&&k.i>=4?6:2,lit?themeColor('#79f6ac', '#79f6ac', '#FFCB55'):themeColor('#101c28', '#fff', '#17191D'));
    ctx.fillStyle=lit?'#10231b':game&&k.i>=4?themeColor(['#ff888e','#ffc35c','#75c9ff','#8adead'], ['#a63439','#8c4e00','#166aa5','#17653a'])[k.i-4]:themeColor('#e1ebf5', '#253041', '#EEE8D5');
    ctx.font='bold '+(game?7:5.4)+'px sans-serif';
    ctx.fillText(k.label,k.x,k.y+.4,k.w-1);
}
const layers=new Map();
function keyLayer(ctx,w,h,keys,game) {
  if(!ctx.canvas?.ownerDocument?.createElement || !ctx.drawImage) return null;
  // 缩略图不需要逐帧对高分辨率键帽层做大比例缩小。
  const zoom = ctx.getTransform ? Math.hypot(ctx.getTransform().a, ctx.getTransform().b) : 1;
  const scale = zoom <= 1 ? 1 : zoom <= 3 ? 3 : 6;
  const cacheKey = currentTheme() + ':' + w + '/' + scale;
  if(!layers.has(cacheKey)) {
    const surface=ctx.canvas.ownerDocument.createElement('canvas');
    surface.width=w*scale; surface.height=h*scale;
    const layer=surface.getContext('2d');
    layer.scale(scale,scale); layer.textAlign='center'; layer.textBaseline='middle';
    for(const k of keys) drawKey(layer,k,game,false);
    layers.set(cacheKey,surface);
  }
  return layers.get(cacheKey);
}
// 图纸保留原占位和接线位置，只在操作窗口呈现完整键帽。
export function drawDeviceSymbol(ctx,rect,c,evaluation,drawCandyShell) {
  const w=120, h=60;
  const state=evaluation?.devices?.[c.id];
  const odd=c.rotation%2;
  const focused=active.component===c;
  const theme=currentTheme();
  const block=blockPalette(theme)?.input;
  // 外壳先按屏幕方向绘制，旋转时底边仍朝下。
  if (theme==='candy') drawCandyShell(ctx,rect,focused);
  const lit=state?.mask || state?.queue?.length;
  const ink=lit ? themeColor('#79f6ac', '#167642', '#FFCB55') : block?.ink ?? themeColor('#c3d5e6', '#253041');
  ctx.save();
  ctx.translate(rect.x+rect.width/2,rect.y+rect.height/2);
  ctx.rotate((c.rotation||0)*Math.PI/2);
  ctx.scale((odd?rect.height:rect.width)/w,(odd?rect.width:rect.height)/h);
  if (theme!=='candy') {
    box(ctx,-w/2+2,-h/2+2,w-4,h-4,6,focused?themeColor('#60d5ef', '#007c99', '#268BD2'):block?.edge ?? '#50647a');
    box(ctx,-w/2+3,-h/2+3,w-6,h-6,5,block?.fill ?? themeColor('#202e3c', '#fff'));
  }
  if(c.type==='GAMEPAD8') {
    ctx.lineWidth=2.5;
    ctx.strokeStyle=ink;
    ctx.beginPath();
    ctx.moveTo(-17,-12);
    ctx.lineTo(17,-12);
    ctx.bezierCurveTo(25,-12,26,-7,29,10);
    ctx.bezierCurveTo(30,17,23,18,16,9);
    ctx.lineTo(-16,9);
    ctx.bezierCurveTo(-23,18,-30,17,-29,10);
    ctx.bezierCurveTo(-26,-7,-25,-12,-17,-12);
    ctx.closePath();
    ctx.stroke();
    box(ctx,-20,-3,12,4,1,ink);
    box(ctx,-16,-7,4,12,1,ink);
    for(const [x,y] of [[14,-6],[19,-1],[14,4],[9,-1]]) box(ctx,x-2,y-2,4,4,2,ink);
  } else {
    box(ctx,-38,-19,76,38,5,ink);
    box(ctx,-35,-16,70,32,3,theme==='polar' ? block.fill : themeColor('#202e3c', '#fff'));
    for(let row=0;row<2;row++) {
      for(let i=0;i<8;i++) box(ctx,-31+i*8,-12+row*9,6,6,1,ink);
    }
    box(ctx,-19,7,38,5,1,ink);
  }
  ctx.restore();
}

export function drawDevice(ctx,rect,c,evaluation) {
  const [w,h,keys]=layout(c), state=evaluation?.devices?.[c.id];
  const focus=active.component===c || active.component===c.sourceDevice, game=keys===pad;
  const odd=c.rotation%2;
  ctx.save();
  ctx.translate(rect.x+rect.width/2,rect.y+rect.height/2);
  ctx.rotate((c.rotation||0)*Math.PI/2);
  ctx.scale((odd?rect.height:rect.width)/w,(odd?rect.width:rect.height)/h);
  ctx.translate(-w/2,-h/2);
  ctx.textAlign='center';
  ctx.textBaseline='middle';
  const body=themeColor('#293644', '#d6e0eb', '#1D222A');
  box(ctx,5,3,w-10,h-(game?15:6),game?21:4,focus?themeColor('#60d5ef', '#007c99', '#268BD2'):'#50647a');
  box(ctx,6,4,w-12,h-(game?17:8),game?20:3,body);
  if(game) {
    for(const x of [9,80]) box(ctx,x,25,31,32,14,body);
    ctx.fillStyle=themeColor('#a8bfd5', '#34475a', '#A1B2B8'); ctx.font='bold 4px sans-serif'; ctx.fillText('PAD 8',59,18);
  }
  const cached=keyLayer(ctx,w,h,keys,game);
  if(cached) ctx.drawImage(cached,0,0,w,h);
  for(const k of keys) {
    const lit=game ? (state?.mask>>k.i)&1 : focus && (active.pressed.has(k.code) ||
      (k.code==='ControlLeft'&&active.ctrl) || (k.code==='AltLeft'&&active.alt) ||
      (k.code==='ShiftLeft'&&active.shift) || (k.code==='CapsLock'&&(active.caps||active.physicalCaps)));
    if(!cached || lit) drawKey(ctx,k,game,lit);
  }
  if(!game) {
    const q=state?.queue||[], n=q[0]??0;
    const char=q.length?(controlNames[n] || (n===127?'DEL':String.fromCharCode(n))):'—';
    ctx.font='bold 5.5px monospace';
    ctx.fillStyle=themeColor('#c0d1e1', '#253041', '#EEE8D5');
    ctx.fillText('KEYBOARD 8',39,8);
    ctx.fillText('CHAR '+char+'    HEX 0x'+n.toString(16).toUpperCase().padStart(2,'0')+'    FIFO '+q.length+'/16',86,89);
    ctx.fillStyle=q.length?themeColor('#7bf0ac', '#16683e'):themeColor('#91a0ac', '#4b5968', '#A1B2B8');
    ctx.fillText('● READY '+Number(!!q.length),196,89);
    ctx.fillStyle=focus&&(active.caps||active.physicalCaps)?themeColor('#7bf0ac', '#16683e'):themeColor('#91a0ac', '#4b5968', '#A1B2B8');
    ctx.fillText('● CAPS',202,8);
  }
  ctx.restore();
}
