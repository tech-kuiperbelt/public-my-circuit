// Temporary main-sheet decoration; fixed world position, below every circuit object.
export function drawWelcomeWatermark(ctx, view) {
  const text = '欢迎老张莅临指导';
  const fontFamily = '"YouYuan", "幼圆", "Yuanti SC", "Hiragino Maru Gothic ProN", "Noto Sans CJK SC", sans-serif';
  const anchor = { x: 260, y: 180 };
  ctx.save();
  ctx.font = `900 ${64 * view.scale}px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 0.75 * view.scale;
  ctx.setLineDash([2 * view.scale, 2 * view.scale]);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(235, 240, 245, 0.12)';
  const letters = Array.from(text);
  const spacing = 10 * view.scale;
  const widths = letters.map(letter => ctx.measureText(letter).width);
  const totalWidth = widths.reduce((sum, width) => sum + width, 0) + spacing * (letters.length - 1);
  let left = anchor.x * view.scale + view.pan.x - totalWidth / 2;
  for (let i = 0; i < letters.length; i++) {
    ctx.strokeText(letters[i], left + widths[i] / 2, anchor.y * view.scale + view.pan.y);
    left += widths[i] + spacing;
  }
  ctx.restore();
}
