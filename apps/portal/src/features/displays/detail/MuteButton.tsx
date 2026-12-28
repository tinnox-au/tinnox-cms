import { useLayoutEffect, useRef } from 'react';
import { mainLandmark } from '../../../ui/focusReturn.ts';
import { VolumeX } from '../../../ui/icons.ts';
import { Button } from '../../../ui/index.ts';
import type { MuteForm } from './useScreenDrafts.ts';

/**
 * Mutes the screen from the page's header, on every tab, while its sound is on. It goes once the
 * screen is muted: focus that was on it moves to the header's next action, or to the page's `main`,
 * so it never falls to the document.
 */
export function MuteButton({ form }: { readonly form: MuteForm }) {
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = ref.current;
    // A layout effect's cleanup runs before React takes the button out, so it still has the focus.
    return () => {
      if (button === null || document.activeElement !== button) return;
      const next = button.nextElementSibling;
      (next instanceof HTMLElement ? next : mainLandmark())?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <Button
      ref={ref}
      icon={VolumeX}
      busy={form.pending}
      onClick={() => {
        if (form.edit(true)) form.submit();
      }}
      data-testid="screen-detail-mute"
    >
      Mute
      <span className="tx-visually-hidden"> this screen</span>
    </Button>
  );
}
