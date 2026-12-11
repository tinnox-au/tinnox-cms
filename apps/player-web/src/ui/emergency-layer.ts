import { renderEmergency, type EmergencyView } from '@tinnox/app-render';
import type { EmergencyHeartbeatMessage, Manifest } from '@tinnox/contracts';
import { layoutBoxes } from '../core/layout-boxes.ts';

/**
 * The layer the emergency message is drawn on (CMS-14, docs/portal-v2/stage-c-emergency.md
 * section 1.2): `#emergency`, placed after `#screen` and before `#diagnostics`, so by document
 * order it covers the stage with all its zones and the slates, and the diagnostics overlay stays
 * on top. It only adds and removes its own children: the stage, the presenters and the slates are
 * never touched, so taking the message down shows exactly what plays underneath.
 *
 * Geometry: the content rectangle of the active manifest, with its canvas scale, placement and
 * rotation, as the stage lays the canvas out (`layoutBoxes`); with no active manifest, the whole window, not
 * rotated, as the slates are. The rest of the window is black.
 */
export class EmergencyLayer {
  readonly #root: HTMLElement;
  readonly #frame: HTMLDivElement;
  readonly #box: HTMLDivElement;
  #view: EmergencyView | null = null;
  #shownId: string | null = null;
  #manifest: Manifest | null = null;
  readonly #onResize = (): void => {
    this.#layout();
  };

  /** Inserts `#emergency` right after `screenRoot`. */
  constructor(screenRoot: HTMLElement) {
    this.#root = document.createElement('div');
    this.#root.id = 'emergency';
    this.#root.setAttribute('data-testid', 'emergency');
    this.#root.hidden = true;
    this.#frame = document.createElement('div');
    this.#frame.className = 'emergency-frame';
    this.#box = document.createElement('div');
    this.#box.className = 'emergency-box';
    this.#box.setAttribute('role', 'alert');
    this.#frame.append(this.#box);
    this.#root.append(this.#frame);
    screenRoot.after(this.#root);
    addEventListener('resize', this.#onResize);
  }

  /** The id of the message on the layer, or null. */
  get shownId(): string | null {
    return this.#shownId;
  }

  /**
   * Draws `message`, replacing any other. Never throws: a message that cannot be drawn leaves the
   * layer empty and hidden, and playback underneath carries on (returns false).
   */
  show(message: EmergencyHeartbeatMessage): boolean {
    this.#clearView();
    try {
      const view = renderEmergency({ severity: message.severity, content: message.content });
      this.#box.append(view.element);
      this.#view = view;
      this.#shownId = message.id;
      this.#root.hidden = false;
      this.#layout();
      return true;
    } catch (err) {
      console.error('player: the emergency message could not be drawn', err);
      this.#clearView();
      this.#root.hidden = true;
      return false;
    }
  }

  hide(): void {
    this.#clearView();
    this.#root.hidden = true;
  }

  /** The active manifest, whose content rectangle the message covers; null for the whole window. */
  setFrame(manifest: Manifest | null): void {
    this.#manifest = manifest;
    this.#layout();
  }

  dispose(): void {
    this.hide();
    removeEventListener('resize', this.#onResize);
  }

  #clearView(): void {
    this.#view?.dispose();
    this.#view = null;
    this.#shownId = null;
    this.#box.replaceChildren();
  }

  #layout(): void {
    if (this.#root.hidden) return;
    const px = (value: number): string => `${String(value)}px`;
    const window = { width: this.#root.clientWidth, height: this.#root.clientHeight };
    const manifest = this.#manifest;
    const layout =
      manifest === null
        ? null
        : layoutBoxes(manifest, new Map([[0, manifest]]), window, manifest.contentRect);
    const rect = layout?.boxes.get(0);
    const frame = this.#frame.style;
    const box = this.#box.style;
    if (layout === null || layout === undefined || rect === undefined) {
      frame.setProperty('left', '0px');
      frame.setProperty('top', '0px');
      frame.setProperty('transform', '');
      frame.setProperty('width', px(window.width));
      frame.setProperty('height', px(window.height));
      box.setProperty('left', '0px');
      box.setProperty('top', '0px');
      box.setProperty('width', px(window.width));
      box.setProperty('height', px(window.height));
      return;
    }
    const { canvas } = layout;
    if (layout.rotation === 0) {
      frame.setProperty('left', px(canvas.x));
      frame.setProperty('top', px(canvas.y));
      frame.setProperty('transform', '');
    } else {
      frame.setProperty('left', '0px');
      frame.setProperty('top', '0px');
      frame.setProperty('transform', `${layout.prefix} translate(${px(canvas.x)},${px(canvas.y)})`);
    }
    frame.setProperty('width', px(canvas.width));
    frame.setProperty('height', px(canvas.height));
    box.setProperty('left', px(rect.x));
    box.setProperty('top', px(rect.y));
    box.setProperty('width', px(rect.width));
    box.setProperty('height', px(rect.height));
  }
}
