import type { PreviewShapeOption } from '../../lib/apps.ts';
import { guidanceText, LAYOUT_ZONE_TOO_SMALL } from '../../lib/guidance.ts';
import { zoneInSentence, type ScreenZoneWarning, type ZoneSize } from '../../lib/layouts.ts';
import { Banner } from '../../ui/index.ts';

export interface LayoutSizeWarningsProps {
  /** The shape the preview shows. */
  readonly option: PreviewShapeOption | undefined;
  /** By zone: its size on `option`. */
  readonly sizes: readonly (ZoneSize | undefined)[];
  /** By zone: it is named as too small on `option`. */
  readonly tooSmall: readonly boolean[];
  /** The zones to name on the other screens that use the layout. */
  readonly onScreens: readonly ScreenZoneWarning[];
  readonly labels: readonly string[];
  readonly editable: boolean;
}

/** The zones under 16 px, on the shape of the preview and on the other screens that use the layout. */
export function LayoutSizeWarnings({
  option,
  sizes,
  tooSmall,
  onScreens,
  labels,
  editable,
}: LayoutSizeWarningsProps) {
  return (
    <>
      {option !== undefined && tooSmall.includes(true) && (
        <div data-testid="layout-preview-warning">
          <Banner tone="warn" live="polite">
            {sizes.map(
              (size, index) =>
                size !== undefined &&
                tooSmall[index] === true && (
                  <p key={index}>
                    {`On ${option.label}, ${zoneInSentence(labels[index] ?? '')} is ${String(size.rect.width)} × ${String(size.rect.height)} px.`}{' '}
                    {guidanceText(LAYOUT_ZONE_TOO_SMALL, editable)}
                  </p>
                ),
            )}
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
