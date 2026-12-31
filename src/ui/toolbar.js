import { iconMarkupWithBadge } from './component-icons.js';
import { t } from './i18n.js';
// 职责：顶部工具栏（工具）与左侧元件栏（元件定义图标）。
// 顶部 = 工具：点击产生动作或切换模式（删除等）。
// 左侧 = meta 元件/工具：系统内建定义的图标；线也是元件（特殊：点击进入画线/接线模式）。
// 元件拖到图纸上创建真实实例；元件栏只显示已固定项，完整集合由箱子管理。
const SETTINGS_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linejoin="round" aria-hidden="true" focusable="false">
  <path d="M10 2h4l.6 2.6 2 .9 2.4-1.3 2 3.5-2 1.9v4.8l2 1.9-2 3.5-2.4-1.3-2 .9L14 22h-4l-.6-2.6-2-.9L5 19.8l-2-3.5 2-1.9V9.6L3 7.7l2-3.5 2.4 1.3 2-.9Z"></path>
  <circle cx="12" cy="12" r="3.5"></circle>
</svg>`.trim();

const NEW_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <path d="M12 5v14M5 12h14"></path>
</svg>`.trim();

const EXPORT_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <path d="M12 3v12"></path>
  <path d="M7 8l5-5 5 5"></path>
  <path d="M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"></path>
</svg>`.trim();

const IMPORT_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <path d="M12 15V3"></path>
  <path d="M7 10l5 5 5-5"></path>
  <path d="M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"></path>
</svg>`.trim();

const COPY_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <rect x="8" y="8" width="12" height="13" rx="2"></rect>
  <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h2"></path>
</svg>`.trim();

const DELETE_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <path d="M4 7h16"></path>
  <path d="M10 11v6M14 11v6"></path>
  <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12"></path>
  <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"></path>
</svg>`.trim();

const CUT_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <circle cx="6" cy="6" r="3"></circle>
  <circle cx="6" cy="18" r="3"></circle>
  <path d="M8.12 8.12 12 12"></path>
  <path d="M20 4 8.12 15.88"></path>
  <path d="M14.8 14.8 20 20"></path>
</svg>`.trim();

const CONST1_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <rect x="3" y="3" width="18" height="18" rx="2"></rect>
  <text x="12" y="16.5" text-anchor="middle" font-family="system-ui, sans-serif"
        font-size="13" font-weight="700" fill="currentColor" stroke="none">1</text>
</svg>`.trim();

const TOGGLE_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <rect x="3" y="8" width="18" height="8" rx="4"></rect>
  <circle cx="16" cy="12" r="2.5"></circle>
</svg>`.trim();

const BUTTON_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <circle cx="12" cy="10" r="6"></circle>
  <circle cx="12" cy="10" r="2.5"></circle>
  <path d="M6 19h12"></path>
</svg>`.trim();

const CLOCK_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <rect x="3" y="4" width="18" height="16" rx="2"></rect>
  <path d="M5 15h3v-6h4v6h4V9h3"></path>
</svg>`.trim();

const NOT_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <path d="M5 5v14l12-7z"></path>
  <circle cx="19" cy="12" r="2"></circle>
  <path d="M2 12h3M21 12h1"></path>
</svg>`.trim();

// Internal type is DELAY; the player-facing name is “delay 门”.
const DELAY_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <path d="M2 12h3M19 12h3"></path>
  <rect x="5" y="5" width="14" height="14" rx="1"></rect>
  <text x="12" y="16" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif"
        font-size="12" fill="currentColor" stroke="none">τ</text>
</svg>`.trim();

const AND_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <path d="M4 4h7a8 8 0 0 1 0 16H4z"></path>
  <path d="M2 9h2M2 15h2M19 12h3"></path>
</svg>`.trim();

const OR_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <path d="M4 4c3 3 3 13 0 16 5 0 11-3 16-8-5-5-11-8-16-8z"></path>
  <path d="M2 9h3M2 15h3M20 12h2"></path>
</svg>`.trim();

const WIRE_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <path d="M3 17h8V7h10"></path>
  <circle cx="3" cy="17" r="1.5" fill="currentColor"></circle>
  <circle cx="21" cy="7" r="1.5" fill="currentColor"></circle>
</svg>`.trim();

const LAMP_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <path d="M9 18h6M10 21h4"></path>
  <path d="M8.5 14a5.5 5.5 0 1 1 7 0c-.8.9-1.2 2-1.2 3H9.7c0-1-.4-2.1-1.2-3z"></path>
</svg>`.trim();

const PAUSE_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <rect x="6" y="5" width="4" height="14" rx="1"></rect>
  <rect x="14" y="5" width="4" height="14" rx="1"></rect>
</svg>`.trim();

const RESET_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <path d="M4 10a8 8 0 1 1 2.3 7.5"></path>
  <path d="M4 4v6h6"></path>
</svg>`.trim();

const FRAME_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <rect x="3" y="3" width="18" height="14" rx="1" stroke-dasharray="3 2"></rect>
  <rect x="13" y="12" width="8" height="5" rx="1" fill="currentColor" stroke="none"></rect>
</svg>`.trim();

const INSPECT_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <rect x="5" y="5" width="14" height="14" rx="2"></rect>
  <path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3"></path>
  <path d="M7 12q5-7 10 0-5 7-10 0Z" stroke-width="1.5"></path>
  <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"></circle>
</svg>`.trim();

export const TOOL_SLOTS = Object.freeze([
  Object.freeze({ type: 'NEW', label: '新建', title: '新建（清空当前工作现场）', icon: NEW_ICON }),
  Object.freeze({ type: 'COPY', label: '复制', title: '复制', icon: COPY_ICON }),
  Object.freeze({ type: 'DELETE', label: '删', title: '删除', icon: DELETE_ICON }),
  Object.freeze({ type: 'CUT', label: '剪', title: '剪刀（点击导线剪断，支持普通线和 4 位数据线）', icon: CUT_ICON }),
  Object.freeze({ type: 'SIM_PAUSE', label: '暂停', title: '暂停 / 继续自动时钟（手动时钟仍可运行）', icon: PAUSE_ICON }),
  Object.freeze({ type: 'SIM_RESET', label: '重置', title: '重置仿真时间与所有 CLOCK 输出', icon: RESET_ICON }),
  Object.freeze({ type: 'FLOATING_SIGNALS', label: '管脚状态', title: '管脚状态：关闭（点击切换1档：悬空）', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 12h10"/><circle cx="16" cy="12" r="3"/><path d="m20 4-2 3M22 12h-1m-1 8-2-3"/></svg>' }),
  Object.freeze({ type: 'NET_COLORS', label: 'Net 颜色', title: '显示 net 颜色：关闭', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18"/><circle cx="8" cy="6" r="2" fill="#ff9033"/><circle cx="16" cy="12" r="2" fill="#b967ff"/><circle cx="10" cy="18" r="2" fill="#ff70c5"/></svg>' }),
  Object.freeze({ type: 'GIF_RECORD', label: '录像', title: '开始 GIF 录像', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="12" cy="12" r="4" fill="currentColor"/></svg>' }),
  Object.freeze({ type: 'EXPORT', label: '导出', title: '导出到文件', icon: EXPORT_ICON }),
  Object.freeze({ type: 'IMPORT', label: '导入', title: '从文件导入', icon: IMPORT_ICON }),
  Object.freeze({ type: 'UNDO', label: '后退', title: '后退（最近 10 步）', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5 3 11l6 6M3 11h10a7 7 0 0 1 7 7"/></svg>' }),
  Object.freeze({ type: 'REDO', label: '前进', title: '前进', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 5 6 6-6 6m6-6H11a7 7 0 0 0-7 7"/></svg>' }),
  Object.freeze({ type: 'INSPECT', label: '查看', title: '查看内部电路（点击自定义元件打开，Esc 退出）', icon: INSPECT_ICON }),
  Object.freeze({ type: 'PERF_METRICS', label: '性能指标', title: '性能指标：关闭', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 17a8 8 0 1 1 16 0"/><path d="M12 13l4-4"/><circle cx="12" cy="13" r="1.5" fill="currentColor" stroke="none"/></svg>' }),
  Object.freeze({ type: 'SEARCH', label: '搜索', title: '按 Label 或 ID 搜索图纸对象', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>' }),
  Object.freeze({ type: 'SETTINGS', label: '设置', title: '设置', icon: SETTINGS_ICON })
]);

const TOGGLE4_ICON = iconMarkupWithBadge(TOGGLE_ICON, '4');
const LAMP4_ICON = iconMarkupWithBadge(LAMP_ICON, '4');
const WIRE4_ICON = iconMarkupWithBadge(WIRE_ICON, '4');
const PLUG4_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <path d="M5 8.5h4l9-3v13l-9-3H5z"></path>
  <path d="M18 10h2.5v4H18"></path>
  <circle cx="3" cy="7" r="1.4"></circle>
  <circle cx="3" cy="10.3" r="1.4"></circle>
  <circle cx="3" cy="13.7" r="1.4"></circle>
  <circle cx="3" cy="17" r="1.4"></circle>
</svg>`.trim();
const SEVEN_SEG_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <rect x="4" y="2.5" width="16" height="19" rx="1.6" stroke-width="1.4"></rect>
  <path d="M8.5 6h6.5M8 12h6.5M7.5 18H14M15.4 6.8l-.6 4.4M14.6 12.8l-.6 4.4M8 6.8l-.6 4.4M7.2 12.8l-.6 4.4"></path>
  <circle cx="17.2" cy="17.8" r="1.1" fill="currentColor" stroke="none"></circle>
</svg>`.trim();
const HEX_DISPLAY_ICON = iconMarkupWithBadge(SEVEN_SEG_ICON, 'H');
function displayIcon(matrix) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"
      stroke-linecap="round" aria-hidden="true" focusable="false">
    <rect x="2" y="4" width="20" height="14" rx="2"/>
    ${matrix
      ? '<path d="M5 8h14M5 11h14M5 14h14" stroke-dasharray=".5 3"/><path d="M5 11h14"/>'
      : '<path d="M6 14v-3h3V8h6v3h3v3z" fill="currentColor"/><path d="M9 21h6M12 18v3"/>'}
  </svg>`;
}
const ROM_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <rect x="5" y="4" width="14" height="16" rx="1.8"></rect>
  <path d="M2 7h3M2 10.3h3M2 13.7h3M2 17h3M19 7h3M19 10.3h3M19 13.7h3M19 17h3"></path>
  <text x="12" y="13.8" text-anchor="middle" font-family="system-ui, sans-serif"
        font-size="5.5" font-weight="700" fill="currentColor" stroke="none">ROM</text>
</svg>`.trim();
const TONE_GENERATOR_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <rect x="5" y="2.5" width="14" height="19" rx="2.2"></rect>
  <circle cx="12" cy="7.5" r="2"></circle>
  <circle cx="12" cy="15.2" r="3.8"></circle>
  <circle cx="12" cy="15.2" r="1.1" fill="currentColor" stroke="none"></circle>
</svg>`.trim();
const BUZZER_ICON = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"
     stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <path d="M4 9.5h4l5-4v13l-5-4H4z"></path>
  <path d="M16 9a4.5 4.5 0 0 1 0 6"></path>
  <path d="M18.8 6.5a8 8 0 0 1 0 11"></path>
</svg>`.trim();

export const COMPONENT_SLOTS = Object.freeze([
  Object.freeze({ type: 'CONST1', label: '1', title: '常量 1', icon: CONST1_ICON }),
  Object.freeze({ type: 'TOGGLE', label: 'T', title: 'toggle', icon: TOGGLE_ICON }),
  Object.freeze({ type: 'BUTTON', label: 'B', title: 'button（按住为 1，松开为 0）', icon: BUTTON_ICON }),
  Object.freeze({ type: 'CLOCK', label: 'CLK', title: '时钟（右键打开自动/手动，双击默认设置周期）', icon: CLOCK_ICON }),
  Object.freeze({ type: 'NOT', label: 'NOT', title: 'NOT', icon: NOT_ICON }),
  Object.freeze({ type: 'AND', label: 'AND', title: 'AND', icon: AND_ICON }),
  Object.freeze({ type: 'OR', label: 'OR', title: 'OR', icon: OR_ICON }),
  Object.freeze({ type: 'WIRE', label: '线', title: '电线', icon: WIRE_ICON }),
  Object.freeze({ type: 'WIRE4', label: '线4', title: '4 位数据线（只能和 4 位数据线连接，支持 T）', icon: WIRE4_ICON, badge: '4', defaultPinned: false }),
  Object.freeze({ type: 'LAMP', label: '灯', title: '灯泡', icon: LAMP_ICON }),
  Object.freeze({ type: 'FRAME', label: '框', title: '分组框', icon: FRAME_ICON }),
  Object.freeze({ type: 'DELAY', label: 'DELAY', title: 'delay 门', icon: DELAY_ICON }),
  Object.freeze({ type: 'GAMEPAD8', label: 'G8', title: 'Gamepad 8 游戏手柄', defaultPinned: false,
    icon: '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12Q5 7 11 9H21Q27 7 28 12L30 23Q29 28 22 21H10Q3 28 2 23Z"/><path d="M6 15h8m-4-4v8M20 15h2m2 0h2m-4-3h2m-2 6h2"/></svg>' }),
  Object.freeze({ type: 'KEYBOARD8', label: 'K8', title: 'Keyboard 8 键盘', defaultPinned: false,
    icon: '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="7" width="28" height="18" rx="3"/><path stroke-dasharray="2 2" d="M5 12h22M5 16h22"/><path d="M9 20h14"/></svg>' }),
  Object.freeze({ type: 'TOGGLE4' , label: 'T4', title: '4-bit 输入（从上到下 bit 0～3）', icon: TOGGLE4_ICON, badge: '4', defaultPinned: false }),
  Object.freeze({ type: 'LAMP4', label: '灯4', title: '4-bit 灯泡（从上到下 bit 0～3）', icon: LAMP4_ICON, badge: '4', defaultPinned: false }),
  Object.freeze({ type: '7SEG_DISPLAY', label: '7SEG', title: '七段数码管（左侧 A～G、DP，高电平点亮）', icon: SEVEN_SEG_ICON, defaultPinned: false }),
  Object.freeze({ type: 'HEX_DISPLAY', label: 'HEX', title: '十六进制数码管（左侧 D0～D3，自动显示 0～F）', icon: HEX_DISPLAY_ICON, badge: 'H', defaultPinned: false }),
  Object.freeze({ type: 'PLUG4', label: '插4', title: '4-bit 插头（左侧四脚对应 bit 0～3，右侧接 4 位数据线）', icon: PLUG4_ICON, badge: '4', defaultPinned: false }),
  Object.freeze({ type: 'ROM', label: 'ROM', title: '只读存储器（256×8，左侧 A0～A7，右侧 D0～D7）', icon: ROM_ICON, defaultPinned: false }),
  Object.freeze({ type: 'DISPLAY_64x32', label: '显存屏', title: '64×32 显存屏（WE 高时 CLK 上升沿写入 8 点，D7 在左，CLR 高时清屏）', icon: displayIcon(false), defaultPinned: false }),
  Object.freeze({ type: 'DOT_MATRIX_64x32', label: '裸点阵', title: '64×32 裸点阵（SCLK 移位，LAT 锁存，OE 高时显示 R0～R4 选中行）', icon: displayIcon(true), defaultPinned: false }),
  Object.freeze({ type: 'TONE_GENERATOR', label: '音', title: 'Tone Generator 可编程音调发生器（左 DATA 8-bit，右 TONE/VOL 4-bit，双击打开声音设置）', icon: TONE_GENERATOR_ICON, defaultPinned: false }),
  Object.freeze({ type: 'BUZZER', label: '蜂', title: 'Buzzer 有源蜂鸣器（EN=1 发声、悬空静音，双击打开蜂鸣器设置）', icon: BUZZER_ICON, defaultPinned: false })
]);

export const COMPONENT_TYPES = Object.freeze(
  COMPONENT_SLOTS.filter(Boolean).map(function (slot) {
    return slot.type;
  })
);

export const TOOL_TYPES = Object.freeze(
  TOOL_SLOTS.filter(Boolean).map(function (slot) {
    return slot.type;
  })
);

// 元件图标或工具按钮的显示文字。
export function itemLabel(type) {
  const slots = COMPONENT_SLOTS.concat(TOOL_SLOTS);
  for (const slot of slots) {
    if (slot && slot.type === type) {
      return slot.label;
    }
  }
  return '';
}

// 点击栏位后的模式切换；元件进入 place，工具进入 wire/delete。
export function nextMode(current, clicked) {
  const now = current || { mode: 'select', type: null };
  if (clicked === 'FRAME') {
    if (now.mode === 'frame') {
      return { mode: 'select', type: null };
    }
    return { mode: 'frame', type: 'FRAME' };
  }
  if (clicked === 'WIRE' || clicked === 'WIRE4') {
    if (now.mode === 'wire' && now.type === clicked) {
      return { mode: 'select', type: null };
    }
    return { mode: 'wire', type: clicked };
  }
  if (clicked === 'DELETE') {
    if (now.mode === 'delete') {
      return { mode: 'select', type: null };
    }
    return { mode: 'delete', type: 'DELETE' };
  }
  if (clicked === 'CUT') {
    if (now.mode === 'cut') {
      return { mode: 'select', type: null };
    }
    return { mode: 'cut', type: 'CUT' };
  }
  if (clicked === 'INSPECT') {
    if (now.mode === 'inspect') {
      return { mode: 'select', type: null };
    }
    return { mode: 'inspect', type: 'INSPECT' };
  }
  if (now.mode === 'place' && now.type === clicked) {
    return { mode: 'select', type: null };
  }
  return { mode: 'place', type: clicked };
}

// 在浏览器中构建栏位 DOM；测试不会调用。
function buildCells(container, slots, options) {
  const handlers = options || {};
  const toolActions = new Map([
    ['NEW', handlers.onNewSession], ['COPY', handlers.onCopyTool],
    ['DELETE', handlers.onDeleteTool], ['CUT', handlers.onCutTool],
    ['SIM_PAUSE', handlers.onToggleSimulation], ['SIM_RESET', handlers.onResetSimulation],
    ['FLOATING_SIGNALS', handlers.onToggleFloatingSignals], ['NET_COLORS', handlers.onToggleNetColors],
    ['GIF_RECORD', handlers.onGifRecord], ['EXPORT', handlers.onExport],
    ['IMPORT', handlers.onImport], ['UNDO', handlers.onUndo], ['REDO', handlers.onRedo],
    ['INSPECT', handlers.onInspectTool], ['PERF_METRICS', handlers.onTogglePerfMetrics], ['SEARCH', handlers.onSearch], ['SETTINGS', handlers.onSettings]
  ]);
  function activateTool(type) {
    const cell = cells.find(item => item.dataset.type === type);
    if (cell && cell.getAttribute('aria-disabled') !== 'true') toolActions.get(type)?.();
  }

  container.textContent = '';
  const cells = [];
  const cellSlots = new Map();

  function cellTitle(slot) {
    const base = slot.definitionId ? slot.title : t(slot.title);
    const suffix = handlers.titleSuffix ? t(handlers.titleSuffix) : '';
    return base + suffix;
  }

  for (const slot of slots) {
    const cell = document.createElement('div');
    cell.className = 'bar-item';
    if (!slot) {
      cell.classList.add('bar-empty');
      cell.setAttribute('aria-hidden', 'true');
      container.appendChild(cell);
      cells.push(cell);
      continue;
    }

    cellSlots.set(cell, slot);
    cell.dataset.type = slot.type;
    if (slot.key) {
      cell.dataset.itemKey = slot.key;
    }
    if (slot.definitionId) {
      cell.dataset.definitionId = slot.definitionId;
      cell.classList.add('bar-custom');
    }
    if (slot.icon) {
      cell.innerHTML = slot.icon;
      cell.classList.add('bar-icon');
    } else {
      cell.textContent = slot.definitionId ? slot.label : t(slot.label);
    }
    // 元件、导线、分组框都支持 Ctrl/Cmd 连续创建，悬停提示里补一句。
    cell.title = cellTitle(slot);
    cell.setAttribute('role', 'button');
    if (['FLOATING_SIGNALS', 'NET_COLORS', 'PERF_METRICS', 'GIF_RECORD'].includes(slot.type)) cell.setAttribute('aria-pressed', 'false');
    cell.setAttribute('aria-label', cell.title);
    cell.draggable = false;

    cell.addEventListener('pointerdown', function (event) {
      event.preventDefault();
      if (cell.getAttribute('aria-disabled') === 'true') return;
      if (toolActions.has(slot.type)) {
        activateTool(slot.type);
      } else if (slot.type === 'WIRE' || slot.type === 'WIRE4') {
        handlers.onWireToggle?.(slot.type);
      } else if (slot.type === 'FRAME') {
        handlers.onFrameToggle?.();
      } else if (handlers.onComponentDragStart) {
        handlers.onComponentDragStart(slot.type, event, slot.definitionId);
      }
    });

    if (slot.type === 'CUSTOM' && handlers.onDefinitionDoubleClick) {
      cell.addEventListener('dblclick', function (event) {
        event.preventDefault();
        handlers.onDefinitionDoubleClick(slot.definitionId);
      });
    }

    if (handlers.onItemContextMenu) {
      cell.addEventListener('contextmenu', function (event) {
        event.preventDefault();
        handlers.onItemContextMenu(slot, event);
      });
    } else if (slot.type === 'CUSTOM') {
      cell.addEventListener('contextmenu', function (event) {
        event.preventDefault();
        if (handlers.onDefinitionContextMenu) {
          handlers.onDefinitionContextMenu(slot.definitionId, event);
        }
      });
    }

    container.appendChild(cell);
    cells.push(cell);
  }

  function setActive(type, definitionId) {
    for (const cell of cells) {
      // Signal display is an independent preference, not an editing tool.
      if (['FLOATING_SIGNALS', 'NET_COLORS', 'PERF_METRICS'].includes(cell.dataset.type)) continue;
      const isActive = Boolean(type) && cell.dataset.type === type &&
        (!definitionId || cell.dataset.definitionId === definitionId);
      cell.classList.toggle('active', isActive);
    }
  }

  function setItemActive(type, active) {
    const next = Boolean(active);
    const hasAriaPressed = type === 'FLOATING_SIGNALS' || type === 'NET_COLORS' || type === 'PERF_METRICS' || type === 'GIF_RECORD';
    for (const cell of cells) {
      if (cell.dataset.type !== type) continue;
      if (cell.classList.contains('active') !== next) {
        cell.classList.toggle('active', next);
      }
      if (hasAriaPressed) {
        const pressed = String(next);
        if (cell.getAttribute('aria-pressed') !== pressed) {
          cell.setAttribute('aria-pressed', pressed);
        }
      }
    }
  }

  function setSignalDisplayLevel(level) {
    const ranges = [
      t('关闭', null, 'signal-level'),
      t('悬空管脚与端点'),
      t('全部 OUT＋悬空'),
      t('全部管脚＋悬空'),
      t('全部管脚＋悬空＋高电平导线与接点')
    ];
    setItemActive('FLOATING_SIGNALS', level > 0);
    const nextLabel = level === ranges.length - 1 ? t('关闭', null, 'signal-level') : t('{level}档', { level: level + 1 });
    for (const cell of cells) {
      if (cell.dataset.type !== 'FLOATING_SIGNALS') continue;
      cell.dataset.level = String(level);
      cell.title = level
        ? t('管脚状态：{level}档 · {range}（点击切换{next}）', { level, range: ranges[level], next: nextLabel })
        : t('管脚状态：{range}（点击切换{next}）', { range: ranges[0], next: nextLabel });
      cell.setAttribute('aria-label', cell.title);
      let badge = cell.querySelector('.signal-level');
      if (level) {
        if (!badge) { badge = document.createElement('span'); badge.className = 'signal-level'; cell.append(badge); }
        badge.textContent = String(level);
      } else badge?.remove();
    }
  }

  function setNetColorsVisible(visible) {
    setItemActive('NET_COLORS', visible);
    for (const cell of cells) {
      if (cell.dataset.type !== 'NET_COLORS') continue;
      cell.title = visible ? t('显示 net 颜色：开启') : t('显示 net 颜色：关闭');
      cell.setAttribute('aria-label', cell.title);
    }
  }

  function setPerfMetricsEnabled(enabled) {
    setItemActive('PERF_METRICS', enabled);
    for (const cell of cells) {
      if (cell.dataset.type !== 'PERF_METRICS') continue;
      cell.title = enabled ? t('性能指标：开启') : t('性能指标：关闭');
      cell.setAttribute('aria-label', cell.title);
    }
  }

  function refreshLocale() {
    for (const [cell, slot] of cellSlots) {
      if (!slot.icon && !slot.definitionId) {
        cell.textContent = t(slot.label);
      }
      cell.title = cellTitle(slot);
      cell.setAttribute('aria-label', cell.title);
    }
  }

  function setItemDisabled(type, disabled) {
    const next = Boolean(disabled);
    const aria = String(next);
    const opacity = next ? '0.35' : '';
    const cursor = next ? 'default' : '';
    for (const cell of cells) {
      if (cell.dataset.type !== type) continue;
      if (cell.getAttribute('aria-disabled') === aria &&
          cell.style.opacity === opacity &&
          cell.style.cursor === cursor) {
        continue;
      }
      cell.setAttribute('aria-disabled', aria);
      cell.style.opacity = opacity;
      cell.style.cursor = cursor;
    }
  }

  return { activateTool, setActive, setItemActive, setItemDisabled, setSignalDisplayLevel, setNetColorsVisible, setPerfMetricsEnabled, refreshLocale };
}

export function createComponentBar(container, options) {
  const handlers = options || {};
  let items = [];
  let activeType = null;
  let activeDefinitionId = null;
  function measureCapacity() {
    const style = getComputedStyle(container);
    const itemHeight = parseFloat(style.getPropertyValue('--component-bar-item-height'));
    const gap = parseFloat(style.rowGap);
    const height = container.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    return Math.max(0, Math.floor((height + gap) / (itemHeight + gap)));
  }

  let capacity = measureCapacity();
  let bar = null;
  function render() {
    bar = buildCells(container, items.slice(0, capacity), Object.assign({}, handlers, {
      titleSuffix: '（按住 Ctrl/Cmd 可连续放置；右键可移出元件栏）'
    }));
    if (bar) bar.setActive(activeType, activeDefinitionId);
  }

  render();
  return {
    getCapacity: () => capacity,
    refreshCapacity() {
      const next = measureCapacity();
      if (capacity !== next) {
        capacity = next;
        render();
      }
      return capacity;
    },
    setActive(type, definitionId) {
      activeType = type || null;
      activeDefinitionId = definitionId || null;
      if (bar) bar.setActive(activeType, activeDefinitionId);
    },
    setItems(nextItems) {
      items = nextItems;
      render();
    },
    refreshLocale() {
      if (bar) bar.refreshLocale();
    }
  };
}

export function createToolBar(container, options) {
  return buildCells(container, TOOL_SLOTS, options);
}
