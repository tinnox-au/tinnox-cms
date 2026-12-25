import type { ReactNode } from 'react';
import { publishHeight } from './publishHeight.ts';

/** The sticky page header below the strip starts under it (shell.css, `.tx-notice-strip`). */
const publishNoticeHeight = publishHeight('--tx-notice-h');

/**
 * The strip above the page header that stays in view while the page scrolls (FE-3 of the group E
 * review), so a reader far down a long editor still sees its notices. One strip holds them all:
 * the header starts under their joint height. It takes no room while it holds none.
 */
export function NoticeStrip({ children }: { readonly children: ReactNode }) {
  return (
    <div className="tx-notice-strip" ref={publishNoticeHeight}>
      {children}
    </div>
  );
}
