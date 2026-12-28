import type { DeliveryStatusView, DisplaySound, PlayerSoftware } from '@tinnox/contracts';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { LoadState } from '../../../hooks/useLoad.ts';
import { DEVICE_WITHOUT_SOUND, guidanceText } from '../../../lib/guidance.ts';
import {
  muteWords,
  ONE_ZONE_HEARD,
  soundIsOn,
  soundReport,
  VOLUME_WORDS,
} from '../../../lib/screenSound.ts';
import {
  Banner,
  ErrorNotice,
  Fact,
  Facts,
  Field,
  Skeleton,
  SkeletonGroup,
  Switch,
  WriteErrorNotice,
} from '../../../ui/index.ts';
import { ReadOnlyNote } from '../../shared/ReadOnlyNote.tsx';
import type { MuteForm, VolumeForm } from './useScreenDrafts.ts';

export interface SoundTabProps {
  readonly sound: DisplaySound;
  /** From when on a report proves the last change made here (`soundProvenFrom`). */
  readonly provenFrom: number | null;
  readonly status: LoadState<DeliveryStatusView>;
  readonly onReloadStatus: () => void;
  /** Kept by the page, so a save outlives the tab (FCX-03). The header's Mute uses `mute` too. */
  readonly mute: MuteForm;
  readonly volume: VolumeForm;
  /** The member may not turn sound on or change the volume: the setting is shown as facts. */
  readonly readOnly: boolean;
  /** The member may mute: also while the organisation is read-only. */
  readonly canMute: boolean;
}

/**
 * A screen's sound (docs/sound-on-screens-design.md): what its player reports first, so that nobody
 * takes the setting for what the screen does, then the setting. Both save as they are changed.
 */
export function SoundTab({
  sound,
  provenFrom,
  status,
  onReloadStatus,
  mute,
  volume,
  readOnly,
  canMute,
}: SoundTabProps) {
  const muted = mute.pending ? mute.draft : sound.muted;
  return (
    <div className="tx-screen-detail-sound" data-testid="screen-detail-sound">
      {readOnly &&
        (canMute && soundIsOn(sound) ? (
          <Banner tone="info">
            This organisation is read-only. Muting still works: use Mute at the top of this page.
          </Banner>
        ) : (
          <ReadOnlyNote>Editors change this screen’s sound.</ReadOnlyNote>
        ))}
      <PlayerSound
        sound={sound}
        provenFrom={provenFrom}
        status={status}
        onReload={onReloadStatus}
        canChange={!readOnly}
      />
      <WriteErrorNotice
        failure={mute.failure}
        {...muteWords(mute.draft)}
        onDismiss={mute.dismissFailure}
      />
      {readOnly ? (
        <Facts>
          <Fact label="Sound" testId="screen-detail-sound-fact">
            {sound.muted ? 'Muted' : 'On'}
          </Fact>
          <Fact label="Volume" testId="screen-detail-volume-fact">
            {sound.volume} of 100
          </Fact>
        </Facts>
      ) : (
        <>
          <Switch
            label="Play videos with sound"
            hint="Off on every new screen. A change needs no push."
            checked={!muted}
            aria-disabled={mute.locked || undefined}
            aria-busy={mute.pending || undefined}
            onChange={(on) => {
              if (mute.edit(!on)) mute.submit();
            }}
            data-testid="screen-detail-sound-on"
          />
          <VolumeField stored={sound.volume} form={volume} />
          <WriteErrorNotice
            failure={volume.failure}
            {...VOLUME_WORDS}
            onDismiss={volume.dismissFailure}
          />
        </>
      )}
      <p className="tx-screen-detail-note">{ONE_ZONE_HEARD}</p>
    </div>
  );
}

/** What the player reports of its sound, and what to do where its browser refuses it. */
function PlayerSound({
  sound,
  provenFrom,
  status,
  onReload,
  canChange,
}: {
  readonly sound: DisplaySound;
  readonly provenFrom: number | null;
  readonly status: LoadState<DeliveryStatusView>;
  readonly onReload: () => void;
  readonly canChange: boolean;
}) {
  if (status.status === 'loading') {
    return (
      <SkeletonGroup label="Loading what the player reports" className="tx-screen-detail-skeleton">
        <Skeleton width="50%" height="16px" />
        <Skeleton width="100%" />
      </SkeletonGroup>
    );
  }
  if (status.status === 'error') {
    return (
      <ErrorNotice
        error={status.error}
        title="What the player reports could not be loaded"
        onRetry={onReload}
      />
    );
  }
  const report = soundReport(sound, status.data, { provenFrom, mayAct: canChange });
  return (
    <>
      {status.refreshError !== null && (
        <ErrorNotice
          error={status.refreshError}
          title="The status could not be refreshed. What follows is the last answer."
          onRetry={onReload}
        />
      )}
      {/* Polite: the report follows a change by some seconds, while the person is elsewhere. */}
      <div role="status" data-testid="screen-detail-sound-report" data-case={report.case}>
        <Banner tone={report.tone} title={report.title}>
          <p>{report.text}</p>
        </Banner>
      </div>
      {report.case === 'blocked' && (
        <BlockedHelp player={status.data.playerSoftware} canChange={canChange} />
      )}
    </>
  );
}

/** Section 9 of the design. The steps are for whoever may turn the sound on. */
function BlockedHelp({
  player,
  canChange,
}: {
  readonly player: PlayerSoftware | null;
  readonly canChange: boolean;
}) {
  if (player?.kind === 'device') return <p>{guidanceText(DEVICE_WITHOUT_SOUND, canChange)}</p>;
  if (!canChange) return null;
  return (
    <section
      className="tx-screen-detail-section"
      aria-labelledby="screen-detail-sound-allow-title"
      data-testid="screen-detail-sound-allow"
    >
      <h3 id="screen-detail-sound-allow-title" className="tx-screen-detail-caption">
        Allow sound on the screen’s computer
      </h3>
      <ol className="tx-screen-detail-steps">
        <li>Open the site settings from the icon beside the player’s address.</li>
        <li>
          Set <strong>Sound</strong> to <strong>Allow</strong>.
        </li>
        <li>Reload the page.</li>
      </ol>
      <p className="tx-screen-detail-note">
        One click on the page also works, but should last only until the browser is closed. On
        managed computers, Chrome’s policy <span className="tx-code">AutoplayAllowlist</span> can
        allow it.
      </p>
      <p>A web page in a layout can then be heard too, and TINNOX CMS cannot mute it.</p>
    </section>
  );
}

/** How long the slider rests before its value is sent: arrow keys then make one save, not ten. */
const SETTLE_MS = 400;

/**
 * The volume. It is sent when the slider is let go, or a moment after the last arrow key, and at
 * once when the slider is left or its tab closes before that. After a failure it shows what is
 * stored.
 */
function VolumeField({ stored, form }: { readonly stored: number; readonly form: VolumeForm }) {
  /** Where the slider was moved to, until that is sent. */
  const [moved, setMoved] = useState<number | null>(null);
  const value = moved ?? (form.pending ? form.draft : stored);
  const slider = useRef<HTMLInputElement>(null);
  const send = useEffectEvent(() => {
    if (moved === null) return;
    setMoved(null);
    if (moved !== stored && form.edit(moved)) form.submit();
  });
  const forget = useEffectEvent(() => {
    setMoved(null);
  });
  useEffect(() => {
    const element = slider.current;
    if (element === null) return;
    let timer: number | undefined;
    const hold = () => {
      window.clearTimeout(timer);
    };
    const sendNow = () => {
      hold();
      send();
    };
    const sendSoon = () => {
      hold();
      timer = window.setTimeout(send, SETTLE_MS);
    };
    // A swipe that starts on the slider and turns out to scroll the page: the browser has moved
    // the slider to the finger already, and nobody meant it.
    const onScroll = () => {
      hold();
      forget();
    };
    // The browser's own `change`, which React does not give for a slider (its onChange is
    // `input`), comes after each arrow key and when a drag ends, but not when a drag ends where it
    // began: hence `pointerup` too. On `blur`, so that a click on a link finds the save on its way,
    // and the page asks before it is left.
    const listeners = {
      input: hold,
      change: sendSoon,
      pointerup: sendSoon,
      pointercancel: onScroll,
      blur: sendNow,
    };
    for (const [name, listener] of Object.entries(listeners)) {
      element.addEventListener(name, listener);
    }
    return () => {
      for (const [name, listener] of Object.entries(listeners)) {
        element.removeEventListener(name, listener);
      }
      sendNow();
    };
  }, []);

  return (
    <Field
      label="Volume"
      hint="0 is silent. 100 is the file’s own level: a screen can only play it quieter. The change is saved when you let go of the slider. Players do not report their volume."
    >
      {(control) => (
        <div className="tx-screen-detail-volume">
          <input
            {...control}
            ref={slider}
            type="range"
            min={0}
            max={100}
            step={1}
            value={value}
            aria-disabled={form.locked || undefined}
            aria-busy={form.pending || undefined}
            onChange={(event) => {
              if (!form.locked) setMoved(event.target.valueAsNumber);
            }}
            data-testid="screen-detail-volume"
          />
          <span className="tx-screen-detail-volume__value" aria-hidden="true">
            {value}
          </span>
        </div>
      )}
    </Field>
  );
}
