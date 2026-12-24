import { themeColor } from './theme.js';
// Temporary main-sheet decoration; fixed world position (sized to default viewport), below every circuit object.
const DEFAULT_VIEW = { scale: 2, pan: { x: 100, y: 100 } };
const ART_BOX = { minX: 6, minY: 6, maxX: 124, maxY: 98 };
const ART_WIDTH = ART_BOX.maxX - ART_BOX.minX;
const ART_HEIGHT = ART_BOX.maxY - ART_BOX.minY;
const SIDEBAR_INSET = 64;
const TOOLBAR_INSET = 52;
const FILL_RATIO = 0.88;

export function getWelcomeWatermarkWorldBounds(width = 1280, height = 720) {
  const usableW = Math.max(240, width - SIDEBAR_INSET);
  const usableH = Math.max(200, height - TOOLBAR_INSET);
  const screenCenterX = SIDEBAR_INSET + usableW / 2;
  const screenCenterY = TOOLBAR_INSET + usableH / 2;
  const worldCenterX = (screenCenterX - DEFAULT_VIEW.pan.x) / DEFAULT_VIEW.scale;
  const worldCenterY = (screenCenterY - DEFAULT_VIEW.pan.y) / DEFAULT_VIEW.scale;
  const fitScaleScreen = Math.min((usableW * FILL_RATIO) / ART_WIDTH, (usableH * FILL_RATIO) / ART_HEIGHT);
  const worldUnit = fitScaleScreen / DEFAULT_VIEW.scale;
  const worldWidth = ART_WIDTH * worldUnit;
  const worldHeight = ART_HEIGHT * worldUnit;
  return {
    x: worldCenterX - worldWidth / 2,
    y: worldCenterY - worldHeight / 2,
    width: worldWidth,
    height: worldHeight,
    unit: worldUnit
  };
}

export function drawWelcomeWatermark(ctx, view, width = 1280, height = 720) {
  const bounds = getWelcomeWatermarkWorldBounds(width, height);
  const scale = view.scale;
  const px = (ax) => (bounds.x + (ax - ART_BOX.minX) * bounds.unit) * scale + view.pan.x;
  const py = (ay) => (bounds.y + (ay - ART_BOX.minY) * bounds.unit) * scale + view.pan.y;
  const pr = (ar) => ar * bounds.unit * scale;

  function strokePath(fn) {
    ctx.beginPath();
    fn();
    ctx.stroke();
  }

  function strokeRoundRect(x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    strokePath(() => {
      ctx.moveTo(px(x + rr), py(y));
      ctx.lineTo(px(x + w - rr), py(y));
      ctx.quadraticCurveTo(px(x + w), py(y), px(x + w), py(y + rr));
      ctx.lineTo(px(x + w), py(y + h - rr));
      ctx.quadraticCurveTo(px(x + w), py(y + h), px(x + w - rr), py(y + h));
      ctx.lineTo(px(x + rr), py(y + h));
      ctx.quadraticCurveTo(px(x), py(y + h), px(x), py(y + h - rr));
      ctx.lineTo(px(x), py(y + rr));
      ctx.quadraticCurveTo(px(x), py(y), px(x + rr), py(y));
    });
  }

  function strokeLine(x1, y1, x2, y2) {
    strokePath(() => {
      ctx.moveTo(px(x1), py(y1));
      ctx.lineTo(px(x2), py(y2));
    });
  }

  ctx.save();
  ctx.lineWidth = 1.8 * scale;
  ctx.setLineDash([4 * scale, 4 * scale]);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = themeColor('rgba(235, 240, 245, 0.13)', 'rgba(37, 48, 65, 0.14)', 'rgba(238, 232, 213, 0.13)');

  // 1. CRT Monitor outer shell & bezel
  strokeRoundRect(25, 6, 68, 48, 4.5);
  strokeRoundRect(31, 11, 56, 35, 3.5);

  // Subtle CRT top-right depth edge
  strokePath(() => {
    ctx.moveTo(px(90), py(7.2));
    ctx.lineTo(px(96), py(11.5));
    ctx.quadraticCurveTo(px(97.5), py(12.8), px(97.5), py(15.5));
    ctx.lineTo(px(97.5), py(46.5));
    ctx.quadraticCurveTo(px(97.5), py(49), px(95.5), py(50.5));
    ctx.lineTo(px(92.2), py(52.8));
  });

  // Monitor chin controls (power LED + two buttons + badge bar)
  strokeLine(32, 50, 44, 50);
  strokePath(() => { ctx.arc(px(84.5), py(50), pr(1.3), 0, Math.PI * 2); });
  strokeRoundRect(75.5, 48.8, 3, 2.4, 0.7);
  strokeRoundRect(79.5, 48.8, 3, 2.4, 0.7);

  // 2. Inside screen: command prompt ">_" + digital clock square wave
  // ">" chevron
  strokePath(() => {
    ctx.moveTo(px(37), py(17));
    ctx.lineTo(px(41), py(20));
    ctx.lineTo(px(37), py(23));
  });
  // "_" cursor
  strokeLine(43.5, 23, 48.5, 23);
  // Subtle code lines
  strokeLine(37, 27.5, 58, 27.5);
  strokeLine(37, 31.5, 51, 31.5);
  // Digital clock square wave along lower screen
  strokePath(() => {
    ctx.moveTo(px(37), py(41));
    ctx.lineTo(px(42), py(41));
    ctx.lineTo(px(42), py(36));
    ctx.lineTo(px(49), py(36));
    ctx.lineTo(px(49), py(41));
    ctx.lineTo(px(56), py(41));
    ctx.lineTo(px(56), py(36));
    ctx.lineTo(px(63), py(36));
    ctx.lineTo(px(63), py(41));
    ctx.lineTo(px(70), py(41));
    ctx.lineTo(px(70), py(36));
    ctx.lineTo(px(77), py(36));
    ctx.lineTo(px(77), py(41));
    ctx.lineTo(px(81), py(41));
  });

  // 3. Monitor pedestal neck
  strokePath(() => {
    ctx.moveTo(px(49), py(54));
    ctx.lineTo(px(46), py(60));
    ctx.moveTo(px(69), py(54));
    ctx.lineTo(px(72), py(60));
  });
  strokeLine(42, 60, 76, 60);

  // 4. Desktop System Unit / CPU case
  strokeRoundRect(16, 60, 86, 15.5, 2.5);
  // Left cooling vents
  for (let vx = 22; vx <= 36; vx += 3.5) {
    strokeLine(vx, 64, vx, 71.5);
  }
  // Floppy drive bay & slot
  strokeRoundRect(56, 63.5, 24, 8.5, 1.2);
  strokeLine(59.5, 67.5, 73.5, 67.5);
  strokeRoundRect(75, 66.3, 3, 2.4, 0.5);
  // Power button & LED on right
  strokeRoundRect(87, 64.5, 7, 6.5, 1.2);
  strokePath(() => { ctx.arc(px(97.5), py(67.8), pr(1.2), 0, Math.PI * 2); });

  // 5. Mechanical Keyboard (subtle perspective trapezoid)
  strokePath(() => {
    ctx.moveTo(px(18), py(80));
    ctx.lineTo(px(88), py(80));
    ctx.quadraticCurveTo(px(90), py(80), px(90.8), py(82));
    ctx.lineTo(px(94.5), py(92));
    ctx.quadraticCurveTo(px(95.2), py(94), px(93), py(94));
    ctx.lineTo(px(13), py(94));
    ctx.quadraticCurveTo(px(10.8), py(94), px(11.5), py(92));
    ctx.lineTo(px(15.2), py(82));
    ctx.quadraticCurveTo(px(16), py(80), px(18), py(80));
  });
  // Keyboard front thickness lip
  strokePath(() => {
    ctx.moveTo(px(12), py(94));
    ctx.lineTo(px(12), py(96));
    ctx.quadraticCurveTo(px(12), py(97), px(14), py(97));
    ctx.lineTo(px(92), py(97));
    ctx.quadraticCurveTo(px(94), py(97), px(94), py(96));
    ctx.lineTo(px(94), py(94));
  });
  // Keyboard key rows
  strokeLine(19, 83.2, 87, 83.2);
  strokeLine(17.5, 86.5, 88.5, 86.5);
  strokeLine(16, 89.8, 90, 89.8);
  // Key column separators (clean minimalist grid)
  for (let i = 1; i <= 8; i += 1) {
    const topX = 19 + i * (68 / 9);
    const botX = 16 + i * (74 / 9);
    strokeLine(topX, 83.2, botX, 89.8);
  }
  // Spacebar on bottom row
  strokeRoundRect(35, 90.8, 36, 2.2, 0.7);

  // 6. Classic Wired Mouse & Cord
  strokeRoundRect(104, 82, 13, 14.5, 5.5);
  strokeLine(104.5, 87.5, 116.5, 87.5);
  strokeLine(110.5, 82.2, 110.5, 87.5);
  // Curving mouse cord into CPU case
  strokePath(() => {
    ctx.moveTo(px(110.5), py(82));
    ctx.bezierCurveTo(px(110.5), py(76), px(118), py(73), px(114), py(69));
    ctx.bezierCurveTo(px(111), py(66), px(106), py(68), px(102), py(68));
  });

  // 7. Desk horizon line
  strokeLine(6, 97.5, 124, 97.5);

  ctx.restore();
}
