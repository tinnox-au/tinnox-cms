import { WAYFINDING_V2_LIMITS } from '@tinnox/contracts';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { formatStepperValue, parseStepperValue } from '../../lib/stepper.ts';
import { alignFloorPlan, type PlanPosition, type Point } from '../../lib/wayfindingFloorPlan.ts';
import { Image as PictureIcon } from '../../ui/icons.ts';
import { Button, Field, Stepper } from '../../ui/index.ts';

interface LevelBox {
  readonly middle: Point;
  readonly wide: number;
  readonly high: number;
}

interface Picture extends PlanPosition {
  readonly url: string;
  readonly aspect: number;
  readonly opacity: number;
  readonly hidden: boolean;
}

interface Slot {
  readonly picture?: Picture;
  readonly reading?: string;
  readonly message?: string;
}

const UNREADABLE = 'This picture could not be read. Choose another PNG or JPEG.';
/** At the current zoom. Closer clicks make the size and turn too sensitive to a small miss. */
const MIN_GAP_PX = 8;
const STEPS = [
  '1 of 4. Click a point on the floor plan.',
  '2 of 4. Click the same spot on the map.',
  '3 of 4. Click a second point on the floor plan.',
  '4 of 4. Click the second spot on the map.',
];

function fit(level: LevelBox, aspect: number): PlanPosition {
  return { x: 0, y: 0, width: Math.min(level.wide, level.high * aspect), rotation: 0 };
}

/** A renamed file can have the right type. Check the signature before giving it to the browser. */
async function readPicture(
  file: File,
  url: string,
  live: ReadonlySet<string>,
): Promise<number | string> {
  const signature = file.type === 'image/png' ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255];
  const bytes = new Uint8Array(await file.slice(0, signature.length).arrayBuffer());
  if (!live.has(url) || !signature.every((byte, i) => bytes[i] === byte)) return UNREADABLE;

  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => {
      resolve();
    };
    image.onerror = () => {
      reject(new Error(UNREADABLE));
    };
    image.src = url;
  });
  const { naturalWidth: width, naturalHeight: height } = image;
  if (width > 8192 || height > 8192)
    return 'Choose a picture no more than 8192 pixels wide or high.';
  if (!width || !height) return UNREADABLE;
  await image.decode();
  return width / height;
}

const SPAN = WAYFINDING_V2_LIMITS.maxSiteSpanM;
const FIELDS = [
  { key: 'x', label: 'Right (m)', min: -SPAN, max: SPAN, step: 0.1 },
  { key: 'y', label: 'Down (m)', min: -SPAN, max: SPAN, step: 0.1 },
  { key: 'width', label: 'Width (m)', min: 0.1, max: SPAN, step: 0.1 },
  { key: 'rotation', label: 'Rotation (°)', min: -360, max: 360, step: 1 },
] as const;

function PositionFields({
  picture,
  onChange,
}: {
  readonly picture: Picture;
  readonly onChange: (picture: Picture) => void;
}) {
  const [typing, setTyping] = useState<{ key: string; text: string; at: number } | null>(null);
  return (
    <div className="tx-stack tx-stack--tight">
      <div className="tx-places__pair">
        {FIELDS.map(({ key, label, min, max, step }) => {
          // A step button can leave focus outside the input. Fit to level still replaces its text.
          const editing = typing?.key === key && typing.at === picture[key];
          const value = editing ? typing.text : formatStepperValue(picture[key], 0.001);
          const read = (text: string) => {
            const number = parseStepperValue(text);
            return number !== null && number >= min && number <= max ? number : null;
          };
          return (
            <Field
              key={key}
              label={label}
              error={
                editing && read(value) === null
                  ? `Use a number from ${String(min)} to ${String(max)}.`
                  : undefined
              }
            >
              {(control) => (
                <Stepper
                  {...control}
                  name={`plan-${key}`}
                  value={value}
                  min={min}
                  max={max}
                  step={step}
                  maxLength={12}
                  stepLabel={`picture ${label.toLowerCase()}`}
                  onChange={(text) => {
                    const next = read(text);
                    setTyping({ key, text, at: next ?? picture[key] });
                    if (next !== null) onChange({ ...picture, [key]: next });
                  }}
                  onBlur={() => {
                    setTyping(null);
                  }}
                />
              )}
            </Field>
          );
        })}
      </div>
      <p className="tx-small tx-muted">
        From the centre of the level. Use negative numbers for left or up. Rotation is clockwise.
      </p>
    </div>
  );
}

/** Local to the drawing. The editor's draft, checks and save never see a picture or a point. */
export function useFloorPlan(
  levelRef: string,
  level: LevelBox,
  placing: boolean,
  onMatchStart?: () => void,
) {
  const [levels, setLevels] = useState<ReadonlyMap<string, Slot>>(new Map());
  const { picture, reading, message } = levels.get(levelRef) ?? {};
  const change = (slot: Slot) => {
    setLevels((old) => new Map(old).set(levelRef, slot));
  };
  const [points, setPoints] = useState<readonly Point[] | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const note = useId();
  useLayoutEffect(() => {
    setPoints(null);
  }, [levelRef, placing]);

  // A URL belongs to the editor from the start of its read, including while another level is
  // shown. Once released, even a slow read finishing later cannot bring it back.
  const urls = useRef(new Set<string>());
  const release = (url: string | undefined) => {
    if (url !== undefined && urls.current.delete(url)) URL.revokeObjectURL(url);
  };
  useLayoutEffect(() => {
    const live = urls.current;
    const clear = () => {
      for (const url of live) URL.revokeObjectURL(url);
      live.clear();
    };
    const leave = () => {
      clear();
      setLevels(new Map());
      setPoints(null);
    };
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      clear();
    };
  }, []);

  const load = async (file: File) => {
    setPoints(null);
    release(reading);
    if (file.type !== 'image/png' && file.type !== 'image/jpeg') {
      change({
        picture,
        message: 'Choose a PNG or JPEG picture. Other file types cannot be used.',
      });
      return;
    }
    if (file.size > 20_000_000) {
      change({ picture, message: 'This file is too large. Choose a picture of 20 MB or less.' });
      return;
    }
    let url: string;
    try {
      url = URL.createObjectURL(file);
    } catch {
      change({ picture, message: UNREADABLE });
      return;
    }
    urls.current.add(url);
    change({ picture, reading: url });
    const aspect = await readPicture(file, url, urls.current).catch(() => UNREADABLE);
    if (!urls.current.has(url)) return;
    if (typeof aspect === 'string') {
      release(url);
      change({ picture, message: aspect });
      return;
    }
    release(picture?.url);
    change({ picture: { url, aspect, ...fit(level, aspect), opacity: 50, hidden: false } });
  };

  const shown = picture !== undefined && !picture.hidden;
  const matching = shown && !placing && points !== null;
  const pick = (at: Point, px: number) => {
    if (!matching) return;
    const point = { x: at.x - level.middle.x, y: at.y - level.middle.y };
    if (points.length % 2 === 0) {
      // Undo the picture's turn to check the click against its own edges.
      const angle = (picture.rotation * Math.PI) / 180;
      const dx = point.x - picture.x;
      const dy = point.y - picture.y;
      if (
        Math.abs(dx * Math.cos(angle) + dy * Math.sin(angle)) > picture.width / 2 ||
        Math.abs(dy * Math.cos(angle) - dx * Math.sin(angle)) > picture.width / picture.aspect / 2
      ) {
        change({ picture, message: 'Click inside the floor plan picture.' });
        return;
      }
    }
    const [first, target, second] = points;
    if (first === undefined || target === undefined || second === undefined) {
      setPoints([...points, point]);
      change({ picture });
      return;
    }
    const position = alignFloorPlan(picture, first, target, second, point, MIN_GAP_PX * px);
    if (position === null) {
      change({
        picture,
        message: 'Those points are too close together. Choose two spots further apart.',
      });
      setPoints([]);
      return;
    }
    setPoints(null);
    change({ picture: { ...picture, ...position }, message: 'Picture lined up.' });
  };

  const image = shown && (
    <image
      href={picture.url}
      pointerEvents="none"
      aria-hidden="true"
      transform={`translate(${String(level.middle.x + picture.x)} ${String(level.middle.y + picture.y)}) rotate(${String(picture.rotation)})`}
      x={-picture.width / 2}
      y={-picture.width / picture.aspect / 2}
      width={picture.width}
      height={picture.width / picture.aspect}
      opacity={picture.opacity / 100}
    />
  );

  const controls = (
    <div className="tx-places-plan tx-stack tx-stack--tight">
      <div className="tx-cluster tx-cluster--between">
        <h3>Floor plan</h3>
        <div className="tx-cluster">
          <input
            hidden
            ref={input}
            name="floor-plan"
            type="file"
            accept="image/png,image/jpeg"
            aria-label="Floor plan picture"
            data-testid="floor-plan-file"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file !== undefined) void load(file);
            }}
          />
          <Button
            size="sm"
            ref={choose}
            icon={PictureIcon}
            aria-label={picture === undefined ? 'Choose picture' : 'Replace picture'}
            aria-describedby={note}
            onClick={() => {
              input.current?.click();
            }}
          >
            {picture === undefined ? 'Choose picture' : 'Replace'}
          </Button>
          {picture !== undefined && (
            <>
              <Button
                size="sm"
                aria-label={picture.hidden ? 'Show picture' : 'Hide picture'}
                aria-disabled={reading !== undefined || undefined}
                onClick={() => {
                  setPoints(null);
                  change({ picture: { ...picture, hidden: !picture.hidden } });
                }}
              >
                {picture.hidden ? 'Show' : 'Hide'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label="Remove picture"
                onClick={() => {
                  release(picture.url);
                  release(reading);
                  change({});
                  setPoints(null);
                  choose.current?.focus();
                }}
              >
                Remove
              </Button>
            </>
          )}
        </div>
      </div>
      <p role="status" className="tx-small">
        {reading !== undefined ? 'Reading picture…' : !matching && message}
      </p>
      {shown && reading === undefined && (
        <>
          <div className="tx-cluster tx-cluster--between">
            <div className="tx-cluster">
              <Button
                size="sm"
                aria-disabled={placing || undefined}
                onClick={() => {
                  if (!matching) onMatchStart?.();
                  change({ picture });
                  setPoints(matching ? null : []);
                }}
              >
                {matching ? 'Cancel matching' : 'Match two points'}
              </Button>
              {!matching && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    change({ picture: { ...picture, ...fit(level, picture.aspect) } });
                  }}
                >
                  Fit to level
                </Button>
              )}
            </div>
            <label className="tx-places-plan__opacity tx-small">
              Opacity
              <input
                type="range"
                name="plan-opacity"
                autoComplete="off"
                aria-valuetext={`${String(picture.opacity)}%`}
                min={1}
                max={100}
                value={picture.opacity}
                onChange={(event) => {
                  change({ picture: { ...picture, opacity: event.target.valueAsNumber } });
                }}
              />
              <span aria-hidden="true">{picture.opacity}%</span>
            </label>
          </div>
          {!matching && (
            <PositionFields
              key={levelRef}
              picture={picture}
              onChange={(next) => {
                change({ picture: next });
              }}
            />
          )}
        </>
      )}
      <p className="tx-small tx-muted" id={note}>
        {picture === undefined && <>PNG or JPEG, up to 20&nbsp;MB and 8192 pixels on each side. </>}
        The picture stays in this browser. It is not saved or sent. Leaving or reloading clears it.
      </p>
    </div>
  );

  return {
    image,
    controls,
    matching,
    pick,
    marks: matching ? points : [],
    instruction: matching ? (
      <strong>
        {message} {STEPS[points.length]}
      </strong>
    ) : null,
  };
}
