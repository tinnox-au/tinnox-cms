import type { DisplayDto, LayoutBox } from '@tinnox/contracts';
import type { PreviewShapeOption } from '../../lib/apps.ts';
import { guidanceText, LAYOUT_ZONE_TOO_SMALL } from '../../lib/guidance.ts';
import {
  assignedScreenWarnings,
  zoneInSentence,
  zoneSizes,
  type ScreenZoneWarning,
} from '../../lib/layouts.ts';
import { Banner } from '../../ui/index.ts';
import { useAfterTyping } from './useAfterTyping.ts';

export interface LayoutSizeWarningsProps {
  readonly layoutId: string;
  /** The shape the preview shows. */
  readonly option: PreviewShapeOption | undefined;
  readonly displays: readonly DisplayDto[];
  /** By zone: its box, or null while its edges do not read. */
  readonly boxes: readonly (LayoutBox | null)[];
  readonly labels: readonly string[];
  readonly editable: boolean;
  /** An edge is being typed: a zone that became too small with it waits (`useAfterTyping`). */
  readonly typing: boolean;
}

/** The zones under 16 px, on the shape of the preview and on the other screens that use the layout. */
export function LayoutSizeWarnings({
  layoutId,
  option,
  displays,
  boxes,
  labels,
  editable,
  typing,
}: LayoutSizeWarningsProps) {
  const smallNow =
    option === undefined
      ? []
      : boxes.flatMap((box, index) => {
          const size = box === null ? undefined : zoneSizes(option.shape, [box])[0];
          return size?.tooSmall === true ? [{ index, rect: size.rect }] : [];
        });
  // The chosen screen is left out: the chosen shape's own warning names it.
  const onScreensNow = assignedScreenWarnings(
    displays.filter((display) => display.id !== option?.value),
    layoutId,
    boxes,
    labels,
  );
  const keyOfSmall = ({ index }: (typeof smallNow)[number]) => String(index);
  // By the zone's position: the band becomes "Zone 2" with the first digit typed.
  const keyOnScreen = ({ screen, label }: ScreenZoneWarning) =>
    `${screen}:${String(labels.indexOf(label))}`;
  const smallShown = useAfterTyping(smallNow.map(keyOfSmall), typing);
  const onScreensShown = useAfterTyping(onScreensNow.map(keyOnScreen), typing);
  const small = smallNow.filter((one) => smallShown.includes(keyOfSmall(one)));
  const onScreens = onScreensNow.filter((one) => onScreensShown.includes(keyOnScreen(one)));
  return (
    <>
      {option !== undefined && small.length > 0 && (
        <div data-testid="layout-preview-warning">
          <Banner tone="warn" live="polite">
            {small.map(({ index, rect }) => (
              <p key={index}>
                {`On ${option.label}, ${zoneInSentence(labels[index] ?? '')} is ${String(rect.width)} × ${String(rect.height)} px.`}{' '}
                {guidanceText(LAYOUT_ZONE_TOO_SMALL, editable)}
              </p>
            ))}
          </Banner>
        </div>
      )}
      {onScreens.length > 0 && (
        <div data-testid="layout-screens-warning">
          <Banner tone="warn" live="polite">
            {onScreens.map(({ screen, label, rect }, index) => (
              <p key={index}>
                {`On ${screen}, ${zoneInSentence(label)} is ${String(rect.width)} × ${String(rect.height)} px.`}
              </p>
            ))}
            <p>{guidanceText(LAYOUT_ZONE_TOO_SMALL, editable)}</p>
          </Banner>
        </div>
      )}
    </>
  );
}
