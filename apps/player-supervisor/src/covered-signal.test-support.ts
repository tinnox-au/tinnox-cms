// Preloaded only for the test that main.ts gives the watchdog the page's facts. It turns the restart
// of a covered page on, as line 20 of the escape list may one day, and runs the process's clock
// twenty times as fast, so that two reports ten seconds apart are half a second apart.
import { IN_FRONT_SIGNALS, type InFrontSignal } from './watchdog.ts';

(IN_FRONT_SIGNALS as InFrontSignal[]).push('visible');
const now = performance.now.bind(performance);
performance.now = () => now() * 20;
