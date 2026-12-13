/* global window, document */
// Module entry of the dashboard page. Draws the clock and the chart; the page's own classic
// script does the font check and the fetch, and hands the data over as 'dashboard:data' events.
import { drawChart } from './chart.js';

window.dashboardModule = 'ok';
const canvas = document.getElementById('chart');
const clock = document.getElementById('clock');

const tick = () => {
  clock.textContent = new Date().toLocaleTimeString();
};
tick();
setInterval(tick, 250);

const values = [];
const redraw = () => drawChart(canvas, values);
window.addEventListener('dashboard:data', (event) => {
  values.push(event.detail.value);
  if (values.length > 40) values.shift();
  redraw();
});
for (const point of window.dashboardData ?? []) values.push(point);
redraw();
document.getElementById('st-module').dataset.state = 'ok';
document.getElementById('st-module').textContent = 'OK: module and its import ran';
