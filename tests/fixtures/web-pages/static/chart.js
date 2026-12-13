// Second module of the dashboard's import chain (dashboard.js imports this file).
export function drawChart(canvas, values) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  ctx.fillStyle = '#10151c';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#2a3442';
  ctx.lineWidth = 1;
  for (let y = 0; y <= 100; y += 25) {
    const py = height - (y / 100) * height;
    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(width, py);
    ctx.stroke();
  }
  if (values.length < 2) return;
  ctx.strokeStyle = '#4fd1c5';
  ctx.lineWidth = 3;
  ctx.beginPath();
  values.forEach((v, i) => {
    const x = (i / (values.length - 1)) * width;
    const y = height - (Math.max(0, Math.min(100, v)) / 100) * height;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
}
