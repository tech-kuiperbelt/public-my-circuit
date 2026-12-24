import { currentTheme, themeColor } from './theme.js';
// 职责：激活元件/工具后，把画布光标替换成对应栏位图标。
// cursorSpec 是纯函数（可单测）；itemCursor 只在浏览器里生成 data URL。
import { itemLabel } from './toolbar.js';

// 点击热点位于瞳孔中心。
const eyeSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28"><path d="M1 14Q14-3 27 14Q14 31 1 14Z" fill="white" stroke="black" stroke-width="2"/><circle cx="14" cy="14" r="5"/></svg>';
export const inspectCursor = `url("data:image/svg+xml,${encodeURIComponent(eyeSvg)}") 14 14, crosshair`;

export function cursorSpec(mode, type) {
  if (mode === 'place' && type) {
    return { kind: 'tool', type };
  }
  if (mode === 'delete') {
    return { kind: 'tool', type: 'DELETE' };
  }
  if (mode === 'cut') {
    return { kind: 'tool', type: 'CUT' };
  }
  if (mode === 'wire') {
    return { kind: 'tool', type: type === 'WIRE4' ? 'WIRE4' : 'WIRE' };
  }
  if (mode === 'frame') {
    return { kind: 'tool', type: 'FRAME' };
  }
  if (mode === 'copy') {
    return { kind: 'tool', type: 'COPY' };
  }
  if (mode === 'erase-port') {
    return { kind: 'eraser' };
  }
  return { kind: 'default' };
}

const cache = new Map();

function roundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function withGlyph(ctx, draw) {
  ctx.save();
  ctx.translate(6, 6);
  ctx.scale(20 / 24, 20 / 24);
  ctx.strokeStyle = themeColor('#e8e8e8', '#253041', '#EEE8D5');
  ctx.fillStyle = themeColor('#e8e8e8', '#253041', '#EEE8D5');
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  draw(ctx);
  ctx.restore();
}

function drawComponentGlyph(type, ctx) {
  if (type === 'CONST1') {
    withGlyph(ctx, function (g) {
      roundedRect(g, 3, 3, 18, 18, 2);
      g.stroke();
      g.font = 'bold 13px system-ui, -apple-system, "Segoe UI", sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('1', 12, 12.5);
    });
    return true;
  }
  if (type === 'TOGGLE' || type === 'TOGGLE4') {
    withGlyph(ctx, function (g) {
      roundedRect(g, 3, 8, 18, 8, 4);
      g.stroke();
      g.beginPath();
      g.arc(16, 12, 2.5, 0, Math.PI * 2);
      g.stroke();
    });
    return true;
  }
  if (type === 'BUTTON') {
    withGlyph(ctx, function (g) {
      g.beginPath();
      g.arc(12, 10, 6, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.arc(12, 10, 2.5, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.moveTo(6, 19);
      g.lineTo(18, 19);
      g.stroke();
    });
    return true;
  }
  if (type === 'CLOCK') {
    withGlyph(ctx, function (g) {
      roundedRect(g, 3, 4, 18, 16, 2);
      g.stroke();
      g.beginPath();
      g.moveTo(5, 15);
      g.lineTo(8, 15);
      g.lineTo(8, 9);
      g.lineTo(12, 9);
      g.lineTo(12, 15);
      g.lineTo(16, 15);
      g.lineTo(16, 9);
      g.lineTo(19, 9);
      g.stroke();
    });
    return true;
  }
  if (type === 'NOT') {
    withGlyph(ctx, function (g) {
      g.beginPath();
      g.moveTo(5, 5);
      g.lineTo(5, 19);
      g.lineTo(17, 12);
      g.closePath();
      g.stroke();
      g.beginPath();
      g.arc(19, 12, 2, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.moveTo(2, 12);
      g.lineTo(5, 12);
      g.moveTo(21, 12);
      g.lineTo(22, 12);
      g.stroke();
    });
    return true;
  }
  if (type === 'DELAY') {
    withGlyph(ctx, function (g) {
      g.beginPath();
      g.moveTo(2, 12);
      g.lineTo(5, 12);
      g.moveTo(19, 12);
      g.lineTo(22, 12);
      g.stroke();
      roundedRect(g, 5, 5, 14, 14, 1);
      g.stroke();
      g.font = '12px Georgia, "Times New Roman", serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('τ', 12, 12.5);
    });
    return true;
  }
  if (type === 'AND') {
    withGlyph(ctx, function (g) {
      g.beginPath();
      g.moveTo(4, 4);
      g.lineTo(11, 4);
      g.quadraticCurveTo(19, 4, 19, 12);
      g.quadraticCurveTo(19, 20, 11, 20);
      g.lineTo(4, 20);
      g.closePath();
      g.stroke();
      g.beginPath();
      g.moveTo(2, 9);
      g.lineTo(4, 9);
      g.moveTo(2, 15);
      g.lineTo(4, 15);
      g.moveTo(19, 12);
      g.lineTo(22, 12);
      g.stroke();
    });
    return true;
  }
  if (type === 'OR') {
    withGlyph(ctx, function (g) {
      g.beginPath();
      g.moveTo(4, 4);
      g.quadraticCurveTo(7, 7, 7, 12);
      g.quadraticCurveTo(7, 17, 4, 20);
      g.quadraticCurveTo(11, 20, 20, 12);
      g.quadraticCurveTo(11, 4, 4, 4);
      g.closePath();
      g.stroke();
      g.beginPath();
      g.moveTo(2, 9);
      g.lineTo(5, 9);
      g.moveTo(2, 15);
      g.lineTo(5, 15);
      g.moveTo(20, 12);
      g.lineTo(22, 12);
      g.stroke();
    });
    return true;
  }
  if (type === 'WIRE' || type === 'WIRE4') {
    withGlyph(ctx, function (g) {
      if (type === 'WIRE4') {
        g.lineWidth = 4.5;
        g.beginPath();
        g.moveTo(4, 17);
        g.lineTo(11, 17);
        g.lineTo(11, 7);
        g.lineTo(20, 7);
        g.stroke();
        g.lineWidth = 1;
        g.strokeStyle = themeColor('#161616', '#fff', '#17191D');
        for (let x = 7; x <= 19; x += 3) {
          g.beginPath();
          g.moveTo(x, 5);
          g.lineTo(x, 9);
          g.stroke();
        }
        return;
      }
      g.beginPath();
      g.moveTo(3, 17);
      g.lineTo(11, 17);
      g.lineTo(11, 7);
      g.lineTo(21, 7);
      g.stroke();
      g.beginPath();
      g.arc(3, 17, 1.5, 0, Math.PI * 2);
      g.fill();
      g.beginPath();
      g.arc(21, 7, 1.5, 0, Math.PI * 2);
      g.fill();
    });
    return true;
  }
  if (type === 'LAMP' || type === 'LAMP4') {
    withGlyph(ctx, function (g) {
      g.beginPath();
      g.arc(12, 9.5, 5.5, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.moveTo(9, 14);
      g.lineTo(9, 18);
      g.lineTo(15, 18);
      g.lineTo(15, 14);
      g.stroke();
      g.beginPath();
      g.moveTo(10, 21);
      g.lineTo(14, 21);
      g.stroke();
    });
    return true;
  }
  if (type === '7SEG_DISPLAY' || type === 'HEX_DISPLAY') {
    withGlyph(ctx, function (g) {
      g.strokeRect(5, 3, 14, 18);
      g.beginPath();
      g.moveTo(8.5, 6);
      g.lineTo(14.8, 6);
      g.moveTo(8, 12);
      g.lineTo(14.3, 12);
      g.moveTo(7.5, 18);
      g.lineTo(13.8, 18);
      g.moveTo(15.2, 6.8);
      g.lineTo(14.6, 11.2);
      g.moveTo(14.4, 12.8);
      g.lineTo(13.8, 17.2);
      g.moveTo(8, 6.8);
      g.lineTo(7.4, 11.2);
      g.moveTo(7.2, 12.8);
      g.lineTo(6.6, 17.2);
      g.stroke();
      if (type === '7SEG_DISPLAY') {
        g.beginPath();
        g.arc(16.6, 17.8, 1.1, 0, Math.PI * 2);
        g.fill();
      }
    });
    return true;
  }
  if (type === 'PLUG4') {
    withGlyph(ctx, function (g) {
      g.beginPath();
      g.moveTo(5, 5);
      g.lineTo(18, 8);
      g.lineTo(18, 16);
      g.lineTo(5, 19);
      g.closePath();
      g.stroke();
      g.beginPath();
      g.moveTo(18, 10.5);
      g.lineTo(21, 10.5);
      g.lineTo(21, 13.5);
      g.lineTo(18, 13.5);
      g.stroke();
      for (const y of [6.5, 10.3, 14, 17.6]) {
        g.beginPath();
        g.arc(3, y, 1.4, 0, Math.PI * 2);
        g.stroke();
      }
    });
    return true;
  }
  if (type === 'DISPLAY_64x32' || type === 'DOT_MATRIX_64x32') {
    withGlyph(ctx, function (g) {
      roundedRect(g, 2, 4, 20, 14, 2);
      g.stroke();
      if (type === 'DOT_MATRIX_64x32') {
        for (const y of [7, 13]) {
          for (let x = 5; x < 20; x += 3) g.fillRect(x, y, 1.5, 1.5);
        }
        g.fillRect(5, 10, 14, 1.5);
      } else {
        g.fillRect(6, 11, 12, 3);
        g.fillRect(9, 8, 6, 3);
        g.fillRect(9, 20, 6, 2);
      }
    });
    return true;
  }
  if (type === 'ROM') {
    withGlyph(ctx, function (g) {
      roundedRect(g, 5, 4, 14, 16, 1.8);
      g.stroke();
      g.beginPath();
      for (const y of [7, 10.3, 13.7, 17]) {
        g.moveTo(2, y);
        g.lineTo(5, y);
        g.moveTo(19, y);
        g.lineTo(22, y);
      }
      g.stroke();
      g.font = 'bold 5.5px system-ui, -apple-system, "Segoe UI", sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('ROM', 12, 12.2);
    });
    return true;
  }
  if (type === 'TONE_GENERATOR') {
    withGlyph(ctx, function (g) {
      g.beginPath();
      g.roundRect ? g.roundRect(5, 2.5, 14, 19, 2.2) : g.rect(5, 2.5, 14, 19);
      g.stroke();
      g.beginPath();
      g.arc(12, 7.5, 2, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.arc(12, 15.2, 3.8, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.arc(12, 15.2, 1.1, 0, Math.PI * 2);
      g.fill();
    });
    return true;
  }
  if (type === 'BUZZER') {
    withGlyph(ctx, function (g) {
      g.beginPath();
      g.moveTo(4, 9.5);
      g.lineTo(8, 9.5);
      g.lineTo(13, 5.5);
      g.lineTo(13, 18.5);
      g.lineTo(8, 14.5);
      g.lineTo(4, 14.5);
      g.closePath();
      g.stroke();
      g.beginPath();
      g.arc(13.5, 12, 3.6, -0.75, 0.75);
      g.stroke();
      g.beginPath();
      g.arc(13.5, 12, 6.4, -0.75, 0.75);
      g.stroke();
    });
    return true;
  }
  if (type === 'FRAME') {
    withGlyph(ctx, function (g) {
      g.save();
      g.setLineDash([3, 2]);
      roundedRect(g, 3, 3, 18, 14, 1);
      g.stroke();
      g.restore();
      g.fillRect(13, 12, 8, 5);
    });
    return true;
  }
  return false;
}

function drawCopyGlyph(ctx) {
  ctx.save();
  ctx.translate(6, 6);
  ctx.scale(20 / 24, 20 / 24);
  ctx.strokeStyle = themeColor('#e8e8e8', '#253041', '#EEE8D5');
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  roundedRect(ctx, 8, 8, 12, 13, 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(16, 8);
  ctx.lineTo(16, 6);
  ctx.quadraticCurveTo(16, 4, 14, 4);
  ctx.lineTo(6, 4);
  ctx.quadraticCurveTo(4, 4, 4, 6);
  ctx.lineTo(4, 15);
  ctx.quadraticCurveTo(4, 17, 6, 17);
  ctx.lineTo(8, 17);
  ctx.stroke();
  ctx.restore();
}

function drawDeleteGlyph(ctx) {
  ctx.save();
  ctx.translate(6, 6);
  ctx.scale(20 / 24, 20 / 24);
  ctx.strokeStyle = themeColor('#e8e8e8', '#253041', '#EEE8D5');
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.beginPath();
  ctx.moveTo(4, 7);
  ctx.lineTo(20, 7);
  ctx.moveTo(10, 11);
  ctx.lineTo(10, 17);
  ctx.moveTo(14, 11);
  ctx.lineTo(14, 17);
  ctx.moveTo(6, 7);
  ctx.lineTo(7, 19);
  ctx.quadraticCurveTo(7.2, 21, 9, 21);
  ctx.lineTo(15, 21);
  ctx.quadraticCurveTo(16.8, 21, 17, 19);
  ctx.lineTo(18, 7);
  ctx.moveTo(9, 7);
  ctx.lineTo(9, 5);
  ctx.quadraticCurveTo(9, 3, 11, 3);
  ctx.lineTo(13, 3);
  ctx.quadraticCurveTo(15, 3, 15, 5);
  ctx.lineTo(15, 7);
  ctx.stroke();
  ctx.restore();
}

function drawCutGlyph(ctx) {
  withGlyph(ctx, function (g) {
    g.beginPath();
    g.arc(6, 6, 3, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.arc(6, 18, 3, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.moveTo(8.12, 8.12);
    g.lineTo(12, 12);
    g.moveTo(20, 4);
    g.lineTo(8.12, 15.88);
    g.moveTo(14.8, 14.8);
    g.lineTo(20, 20);
    g.stroke();
  });
}

export function eraserCursor() {
  const cacheKey = currentTheme() + ':' + '__eraser__';
  if (cache.has(cacheKey)) {
    return cache.get(cacheKey);
  }
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return 'default';
  }
  roundedRect(ctx, 1.5, 1.5, size - 3, size - 3, 6);
  ctx.fillStyle = themeColor('#2a2a2a', '#fff', '#1D222A');
  ctx.fill();
  ctx.strokeStyle = themeColor('#8a8a8a', '#8a8a8a', '#A1B2B8');
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.save();
  ctx.translate(size / 2, size / 2);
  ctx.rotate(-Math.PI / 4);
  roundedRect(ctx, -10, -5, 20, 10, 2);
  ctx.fillStyle = '#f2b8c6';
  ctx.fill();
  ctx.strokeStyle = themeColor('#e8e8e8', '#253041', '#EEE8D5');
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(1, -5);
  ctx.lineTo(1, 5);
  ctx.stroke();
  ctx.restore();

  const cursor = 'url(' + canvas.toDataURL('image/png') + ') 16 16, auto';
  cache.set(cacheKey, cursor);
  return cursor;
}

// 与栏位图标一致的样式，返回可直接赋给 style.cursor 的字符串。
export function itemCursor(type) {
  const label = itemLabel(type);
  if (!label) {
    return 'default';
  }
  const cacheKey = currentTheme() + ':' + (type || label);
  if (cache.has(cacheKey)) {
    return cache.get(cacheKey);
  }

  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return 'default';
  }

  roundedRect(ctx, 1.5, 1.5, size - 3, size - 3, 6);
  ctx.fillStyle = themeColor('#2a2a2a', '#fff', '#1D222A');
  ctx.fill();
  ctx.strokeStyle = themeColor('#8a8a8a', '#8a8a8a', '#A1B2B8');
  ctx.lineWidth = 1.5;
  ctx.stroke();

  if (type === 'COPY') {
    drawCopyGlyph(ctx);
  } else if (type === 'DELETE') {
    drawDeleteGlyph(ctx);
  } else if (type === 'CUT') {
    drawCutGlyph(ctx);
  } else if (!drawComponentGlyph(type, ctx)) {
    ctx.fillStyle = themeColor('#e8e8e8', '#253041', '#EEE8D5');
    ctx.font = 'bold ' + (label.length > 1 ? 12 : 17) + 'px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, size / 2, size / 2 + 1);
  }

  if (type === 'TOGGLE4' || type === 'LAMP4' || type === 'PLUG4' || type === 'HEX_DISPLAY') {
    const badge = type === 'HEX_DISPLAY' ? 'H' : '4';
    // 与自定义元件角标一致：右上角浅蓝底、描边和深色文字。
    ctx.save();
    roundedRect(ctx, 16, 2, 14, 14, 3);
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 4;
    ctx.fillStyle = '#7fd1ff';
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#d9f4ff';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#0b1c24';
    ctx.font = '800 9px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badge, 23, 9.5);
    ctx.restore();
  }

  const cursor = 'url(' + canvas.toDataURL('image/png') + ') 16 16, auto';
  cache.set(cacheKey, cursor);
  return cursor;
}
