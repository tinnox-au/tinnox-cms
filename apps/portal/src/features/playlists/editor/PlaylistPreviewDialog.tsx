import { localWallClock, type Canvas, type FitMode } from '@tinnox/contracts';
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { api } from '../../../api/index.ts';
import { useLoad } from '../../../hooks/useLoad.ts';
import { previewShapes } from '../../../lib/apps.ts';
import { durationFieldText } from '../../../lib/duration.ts';
import { formatDurationMs } from '../../../lib/format.ts';
import { formatClock } from '../../../lib/mediaName.ts';
import type { DraftItem } from '../../../lib/playlistDraft.ts';
import { playlistPreviewPlan, shownFit, type PreviewStep } from '../../../lib/playlistPreview.ts';
import { useSession } from '../../../session/AuthenticatedSession.tsx';
import {
  Globe,
  MapPinned,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
} from '../../../ui/icons.ts';
import {
  Banner,
  Button,
  Dialog,
  ErrorNotice,
  Field,
  Icon,
  IconButton,
  Select,
  Spinner,
  Truncate,
  VisuallyHidden,
} from '../../../ui/index.ts';
import { AppPreview } from '../../apps/AppPreview.tsx';
import { CanvasFrame } from '../../displays/detail/CanvasFrame.tsx';
import './playlistEditor.css';

type Phase = 'loading' | 'ready' | 'failed';
type Move = 'next' | 'previous' | 'restart' | 'resize';

async function loadScreens(signal: AbortSignal) {
  const [screens, sites] = await Promise.all([api.listDisplays(signal), api.listSites(signal)]);
  const zones = new Map(sites.map((site) => [site.id, site.timezone]));
  return screens.map((screen) => ({ ...screen, zone: zones.get(screen.siteId) }));
}

export function PlaylistPreviewDialog({
  items,
  onClose,
}: {
  /** A snapshot from the editor, null when closed. */
  readonly items: readonly DraftItem[] | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog
      open={items !== null}
      onClose={onClose}
      title="Playlist preview"
      description="Plays in draft order with sound off. Nothing is sent to a screen. A real screen can differ slightly."
      size="lg"
      testId="playlist-preview"
    >
      {/* Stop immediately on close, before the dialog's exit transition. */}
      {items !== null && <Preview items={items} />}
    </Dialog>
  );
}

function Preview({ items }: { readonly items: readonly DraftItem[] }) {
  const { limits } = useSession();
  const screens = useLoad(loadScreens);
  const displays = screens.state.status === 'ready' ? screens.state.data : [];
  const shapes = previewShapes(displays);
  const [choice, setChoice] = useState('landscape');
  const shape = shapes.find((option) => option.value === choice)?.shape;
  const screen = displays.find((display) => display.id === choice);
  const [localZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const zone = screen?.zone ?? localZone;
  const [paused, setPaused] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const [phase, setPhase] = useState<Phase>('loading');
  const videoTime = useRef(0);

  const planAt = (stamp: string | null) => ({
    stamp,
    ...playlistPreviewPlan(items, limits, stamp),
  });
  const [turn, setTurn] = useState(() => ({
    plan: planAt(localWallClock(Date.now(), localZone)?.stamp ?? null),
    index: 0,
    visit: 0,
    failures: 0,
    lastError: '',
  }));
  const { plan, index, visit, failures, lastError } = turn;
  const { steps, skipped } = plan;
  const current = steps[index];
  const card = current?.kind === 'web' ? 'Web page' : current?.kind === 'wayfinding' ? 'Map' : null;
  const failed = phase === 'failed';
  const allFailed = failed && failures + 1 >= steps.length;
  const problem =
    failed && current
      ? `Could not load ${current.name}${current.page ? `, page ${current.page}` : ''}.`
      : lastError;

  function move(action: Move, timeZone = zone) {
    // Availability can change between turns. Find the neighbour by draft position and page
    // even if the item we just played is no longer in the plan.
    const stamp = localWallClock(Date.now(), timeZone)?.stamp ?? null;
    const nextPlan = stamp === plan.stamp ? plan : planAt(stamp);
    const list = nextPlan.steps;
    let target = 0;
    if (current && action !== 'restart') {
      const compare = (step: PreviewStep) =>
        step.position - current.position || (step.page ?? 0) - (current.page ?? 0);
      if (action === 'previous') {
        const before = list.findLastIndex((step) => compare(step) < 0);
        target = before < 0 ? Math.max(0, list.length - 1) : before;
      } else {
        target = Math.max(
          0,
          list.findIndex((step) => (action === 'resize' ? compare(step) >= 0 : compare(step) > 0)),
        );
        const selected = list[target];
        if (action === 'resize' && selected && compare(selected) === 0) {
          setTurn({ ...turn, plan: nextPlan, index: target });
          return;
        }
      }
    }
    // A forward step takes over the next element, already loading. A restart always mounts afresh.
    setTurn({
      plan: nextPlan,
      index: target,
      visit: visit + (action === 'next' ? 1 : 2),
      failures: failed && !allFailed && action === 'next' ? failures + 1 : 0,
      lastError: failed && action === 'next' ? problem : '',
    });
    videoTime.current = 0;
    setPhase('loading');
  }

  const advance = useEffectEvent(() => move('next'));
  useEffect(() => {
    if (paused) return;
    // As in the player, wait between failures and back off for a whole failed pass.
    const delay = !current && plan.waiting ? 5_000 : failed ? (allFailed ? 30_000 : 500) : null;
    if (delay === null) return;
    const timer = window.setTimeout(advance, delay);
    return () => window.clearTimeout(timer);
  }, [paused, current, plan.waiting, failed, allFailed, visit]);

  const next = steps.length > 1 && !allFailed ? steps[(index + 1) % steps.length] : undefined;
  const pixels = shape?.contentRect ?? shape?.canvas;
  return (
    <div className="tx-stack tx-playlist-preview">
      <Field label="Preview on">
        {(control) => (
          <Select
            {...control}
            name="previewShape"
            autoComplete="off"
            value={choice}
            onChange={(event) => {
              const value = event.target.value;
              setChoice(value);
              move('resize', displays.find((display) => display.id === value)?.zone ?? localZone);
            }}
          >
            {shapes.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {screens.state.status === 'error' && (
        <ErrorNotice
          title="Screens could not be loaded"
          error={screens.state.error}
          onRetry={screens.reload}
        />
      )}
      {screen && !screen.zone && (
        <Banner live="polite">The site time zone is unknown. This preview uses {localZone}.</Banner>
      )}
      {current ? (
        <>
          <CanvasFrame
            shape={shape ?? null}
            size="xl"
            description={
              card ? `${card} · ${current.name}. Not shown in the preview.` : current.name
            }
            testId="playlist-preview-frame"
          >
            {!card && phase === 'loading' && <Spinner />}
            {failed && <span className="tx-playlist-preview__card">Could not load</span>}
            {!failed && current.kind === 'app' && (
              <AppPreview
                content={current.content}
                pixels={pixels}
                timeZone={zone}
                paused={paused}
                onReady={() => setPhase('ready')}
                onError={() => setPhase('failed')}
                key={visit}
              />
            )}
            {card && (
              <div className="tx-playlist-preview__card">
                <Icon icon={current.kind === 'web' ? Globe : MapPinned} size={28} />
                <span>{card}</span>
                <Truncate as="strong">{current.name}</Truncate>
                <span>Not shown in the preview</span>
              </div>
            )}
            {[failed ? undefined : current, next].map((step, offset) =>
              step && 'src' in step ? (
                <PreviewMedia
                  key={`${visit + offset}-${step.position}-${step.src}`}
                  step={step}
                  pixels={pixels}
                  fit={shownFit(step.fit, screen)}
                  active={offset === 0}
                  paused={paused}
                  videoTime={videoTime}
                  onPhase={setPhase}
                  onEnd={() => move('next')}
                />
              ) : null,
            )}
          </CanvasFrame>
          <div className="tx-stack tx-stack--tight">
            <div className="tx-stack tx-stack--tight" role="status">
              <div className="tx-cluster tx-cluster--between tx-small tx-muted tx-num">
                <span>
                  Item {current.position} of {items.length}
                  {current.page && ` · Page ${current.page}`}
                  <VisuallyHidden>{', '}</VisuallyHidden>
                </span>
                <span>
                  {current.durationMs % 1000 === 0
                    ? formatDurationMs(current.durationMs)
                    : `${durationFieldText(current.durationMs)} s`}
                </span>
              </div>
              <Truncate as="strong">{current.name}</Truncate>
            </div>
            <ItemTime
              key={visit}
              step={current}
              paused={paused}
              phase={card ? 'ready' : phase}
              videoTime={videoTime}
              onEnd={() => move('next')}
              onError={() => setPhase('failed')}
            />
          </div>
        </>
      ) : (
        <p role="status">
          {items.length === 0 ? 'This playlist is empty.' : 'Nothing can play right now.'}
        </p>
      )}
      {(current || plan.waiting) && (
        <div className="tx-cluster tx-playlist-preview__controls">
          <IconButton label="Restart" size="lg" icon={RotateCcw} onClick={() => move('restart')} />
          <IconButton label="Previous" size="lg" icon={SkipBack} onClick={() => move('previous')} />
          <Button
            variant="primary"
            size="lg"
            icon={paused ? Play : Pause}
            data-autofocus=""
            onClick={() => setPaused(!paused)}
          >
            {paused ? 'Play' : 'Pause'}
          </Button>
          <IconButton label="Next" size="lg" icon={SkipForward} onClick={() => move('next')} />
        </div>
      )}
      {problem && (
        <Banner tone="warn" live="polite">
          <span className="tx-break">{problem}</span>{' '}
          {allFailed && 'Nothing loaded. Playback retries after 30 seconds.'}
        </Banner>
      )}
      {skipped.length > 0 && (
        <Banner title="Left out of the preview" live="polite">
          <ul>
            {skipped.map((reason) => (
              <li key={reason} className="tx-break">
                {reason}
              </li>
            ))}
          </ul>
        </Banner>
      )}
    </div>
  );
}

type MediaStep = Extract<PreviewStep, { src: string }>;

/** Both media elements can load, but only the one on screen may play or end a turn. */
function PreviewMedia({
  step,
  pixels,
  fit,
  active,
  paused,
  videoTime,
  onPhase,
  onEnd,
}: {
  readonly step: MediaStep;
  readonly pixels: Canvas | undefined;
  readonly fit: FitMode;
  readonly active: boolean;
  readonly paused: boolean;
  readonly videoTime: RefObject<number>;
  readonly onPhase: (phase: Phase) => void;
  readonly onEnd: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  // A preloaded turn can be ready (or have failed) before it becomes active.
  useLayoutEffect(() => {
    if (active) onPhase(phase);
  }, [active, phase, onPhase]);

  useEffect(() => {
    const player = video.current;
    const element = player ?? image.current;
    if (!element) return;
    element.src = step.src;
    return () => {
      player?.pause();
      element.removeAttribute('src');
      player?.load();
    };
  }, [step.src]);

  useEffect(() => {
    const player = video.current;
    if (!player || !active || paused) return;
    let stopped = false;
    void player.play().catch(() => {
      if (!stopped) setPhase('failed');
    });
    return () => {
      stopped = true;
      player.pause();
    };
  }, [active, paused]);

  const media = {
    className: 'tx-playlist-preview__media',
    'data-fit': fit,
    width: pixels?.width,
    height: pixels?.height,
    hidden: !active || phase !== 'ready',
    onError: () => setPhase('failed'),
  };
  return step.kind === 'video' ? (
    <video
      {...media}
      ref={video}
      muted
      playsInline
      disablePictureInPicture
      preload="auto"
      onCanPlay={() => setPhase('ready')}
      onEnded={active ? onEnd : undefined}
      onTimeUpdate={(event) => {
        if (active) videoTime.current = event.currentTarget.currentTime * 1000;
      }}
    />
  ) : (
    <img {...media} ref={image} alt="" draggable={false} onLoad={() => setPhase('ready')} />
  );
}

/** The clock starts at reveal, not at the request. Only a video's own end completes it. */
function ItemTime({
  step,
  paused,
  phase,
  videoTime,
  onEnd,
  onError,
}: {
  readonly step: PreviewStep;
  readonly paused: boolean;
  readonly phase: Phase;
  readonly videoTime: RefObject<number>;
  readonly onEnd: () => void;
  readonly onError: () => void;
}) {
  const held = useRef(0);
  const [elapsed, setElapsed] = useState(0);
  const video = step.kind === 'video';
  const limit = video ? Math.ceil(step.durationMs * 1.25) + 5_000 : step.durationMs;
  const timeout = useEffectEvent(() => {
    if (phase === 'loading' || video) onError();
    else onEnd();
  });
  useEffect(() => {
    if (paused || phase === 'failed') return;
    const started = performance.now();
    const loading = phase === 'loading';
    const timer = window.setTimeout(timeout, loading ? 15_000 : limit - held.current);
    const tick = () => {
      setElapsed(video ? videoTime.current : held.current + performance.now() - started);
    };
    const interval = loading ? undefined : window.setInterval(tick, 250);
    return () => {
      if (!loading) held.current += performance.now() - started;
      window.clearTimeout(timer);
      window.clearInterval(interval);
    };
  }, [limit, video, videoTime, paused, phase]);

  return (
    <div className="tx-cluster tx-small tx-muted tx-num">
      <progress
        className="tx-playlist-preview__progress"
        value={elapsed}
        max={step.durationMs}
        aria-label="Item progress"
      />
      <span>{formatClock(Math.floor(elapsed / 1000) * 1000)} elapsed</span>
    </div>
  );
}
