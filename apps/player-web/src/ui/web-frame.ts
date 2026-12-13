// The frame a third-party web page is shown in (CMS-18; docs/portal-v2/stage-c-web-pages.md,
// section 3.1). The page is assumed hostile. Every attribute that keeps it apart from the player
// is set here and nowhere else, so that the tests of web-hostile.process.test.ts, which load this
// very file into a real browser, prove each one:
//
//   - `src`, never `srcdoc`: the page keeps its own origin and never the player's;
//   - `sandbox="allow-scripts allow-same-origin"` and nothing else: no top navigation, pop-ups,
//     modals, forms, downloads, pointer lock or presentation. The page keeps its own origin
//     because most pages break without one; that is only safe while no frame ever holds a
//     document of the player's origin, which every response of that origin refuses
//     (`frame-ancestors 'none'` and `X-Frame-Options: DENY`, PLAYER_SECURITY_HEADERS);
//   - `allow`: every feature whose default reaches a frame of another site is set to none, and
//     the ones a sign must never give are named with it. Nothing is delegated;
//   - `referrerpolicy="no-referrer"`;
//   - no input: `inert`, `tabindex="-1"` and `pointer-events: none`.
//
// This file imports nothing at run time: the hostile-page tests compile it alone.
//
// The address is given to the frame and kept nowhere else: nothing here logs it or puts it into
// an error.

/** The sandbox tokens of the frame. Each one more is a control less (section 3.1). */
export const WEB_FRAME_SANDBOX = 'allow-scripts allow-same-origin';

export const WEB_FRAME_REFERRER_POLICY = 'no-referrer';

/**
 * The features the frame is refused by name. First the ones a sign must never give, whatever
 * their default: then every feature Chromium gives a frame of another site unless told otherwise
 * (a default of `*`). A name this Chromium does not know is ignored with a console warning.
 */
// shortcut: the list is the features known on 13 December 2026; a feature a later Chromium adds with a default of `*` reaches the frame until it is named here. Read the list again at each change of the image's Chromium, and prefer a Permissions-Policy response header once the supervisor and the production proxy send one.
export const WEB_FRAME_WITHHELD = [
  'camera',
  'microphone',
  'geolocation',
  'fullscreen',
  'autoplay',
  'display-capture',
  'local-network-access',
  'local-network',
  'loopback-network',
  'clipboard-read',
  'clipboard-write',
  'payment',
  'usb',
  'hid',
  'serial',
  'bluetooth',
  'midi',
  'screen-wake-lock',
  'keyboard-map',
  'window-management',
  'idle-detection',
  'publickey-credentials-get',
  'publickey-credentials-create',
  'identity-credentials-get',
  'otp-credentials',
  'storage-access',
  'top-level-storage-access',
  'encrypted-media',
  'web-share',
  'xr-spatial-tracking',
  'accelerometer',
  'gyroscope',
  'magnetometer',
  'ambient-light-sensor',
  'compute-pressure',
  'gamepad',
  // A default of `*`: these reach a frame of another site unless they are named.
  'picture-in-picture',
  'sync-xhr',
  'attribution-reporting',
  'browsing-topics',
  'interest-cohort',
  'join-ad-interest-group',
  'run-ad-auction',
  'private-aggregation',
  'private-state-token-issuance',
  'private-state-token-redemption',
  'shared-storage',
  'shared-storage-select-url',
  'deferred-fetch-minimal',
] as const;

/** The frame's `allow`: each withheld feature set to none. */
export const WEB_FRAME_ALLOW = WEB_FRAME_WITHHELD.map((feature) => `${feature} 'none'`).join('; ');

/** What a person using a screen reader on a Chrome-tab player hears for the frame, were it not inert. */
export const WEB_FRAME_TITLE = 'Web page';

export interface FrameBox {
  readonly width: number;
  readonly height: number;
}

export interface FrameGeometry {
  /** The frame's layout size in CSS pixels: the page width, and the height the box's shape gives it. */
  readonly width: number;
  readonly height: number;
  /** The scale that brings that size to the box. */
  readonly scale: number;
}

/**
 * The page is laid out as if the browser were `pageWidthPx` wide, with the height the box's
 * shape gives that width, then scaled to the box (section 3.1). Null while the box has no size.
 */
export function frameGeometry(box: FrameBox, pageWidthPx: number): FrameGeometry | null {
  if (!(box.width > 0) || !(box.height > 0) || !(pageWidthPx > 0)) return null;
  const scale = box.width / pageWidthPx;
  return { width: pageWidthPx, height: Math.max(1, Math.round(box.height / scale)), scale };
}

export interface WebFrame {
  readonly element: HTMLIFrameElement;
  /**
   * Resolves at the frame's first `load` event. It fires for a page that loaded and also for the
   * browser's own error page (a refusal to be framed, a DNS failure); it never fires for a server
   * that accepts the request and does not answer. The player cannot see inside the frame, so
   * this is all it knows (section 3.1, "What the player cannot know").
   */
  readonly loaded: Promise<void>;
  /** Lays the frame out for a box of this size (`frameGeometry`). */
  fit(box: FrameBox): void;
  /** Takes the frame out of the document, which ends the page. */
  remove(): void;
}

/** Builds the frame for the page at `url`. The page starts to load when `element` is put into the document. */
export function createWebFrame(url: string, pageWidthPx: number): WebFrame {
  const frame = document.createElement('iframe');
  // The sandbox before the address: it applies when the frame navigates.
  frame.setAttribute('sandbox', WEB_FRAME_SANDBOX);
  frame.setAttribute('allow', WEB_FRAME_ALLOW);
  frame.setAttribute('referrerpolicy', WEB_FRAME_REFERRER_POLICY);
  // No input: not in the tab order, not focusable or clickable, and nothing of it hit by a pointer.
  frame.setAttribute('tabindex', '-1');
  frame.inert = true;
  frame.style.pointerEvents = 'none';
  frame.setAttribute('title', WEB_FRAME_TITLE);
  frame.className = 'web-frame';
  frame.style.position = 'absolute';
  frame.style.left = '0';
  frame.style.top = '0';
  frame.style.border = '0';
  frame.style.transformOrigin = '0 0';
  frame.style.width = `${pageWidthPx}px`;
  const loaded = new Promise<void>((resolve) => {
    frame.addEventListener(
      'load',
      () => {
        resolve();
      },
      { once: true },
    );
  });
  frame.src = url;
  return {
    element: frame,
    loaded,
    fit: (box) => {
      const geometry = frameGeometry(box, pageWidthPx);
      if (geometry === null) return;
      frame.style.width = `${geometry.width}px`;
      frame.style.height = `${geometry.height}px`;
      frame.style.transform = `scale(${geometry.scale})`;
    },
    remove: () => {
      frame.remove();
    },
  };
}
