import { FIT_MODES, ROTATIONS, type DisplayDto } from '@tinnox/contracts';
import { useRef, useState, type FormEvent } from 'react';
import {
  isLedWallLayout,
  previewShape,
  withCanvasSize,
  withLedWallLayout,
  validateDisplayForm,
  type DisplayFormErrors,
  type DisplayFormField,
  type DisplayFormValues,
} from '../../../lib/displayForm.ts';
import {
  CANVAS_RECT_HINT,
  guidanceLine,
  guidanceText,
  LED_WALL_HINT,
} from '../../../lib/guidance.ts';
import {
  attentionTitle,
  CANVAS_PRESETS,
  canvasErrorItems,
  canvasFieldsOf,
  canvasFormForValidation,
  canvasShapeCaption,
  CONTENT_RECT_OUT_OF_BOUNDS,
  DEFAULT_FIT_OPTION_LABELS,
  defaultFitHint,
  LED_WALL_PRESET,
  ROTATION_LABELS,
} from '../../../lib/screenDetailCanvas.ts';
import { useSession } from '../../../session/AuthenticatedSession.tsx';
import { savedWords } from '../../../lib/writeFailure.ts';
import { Check } from '../../../ui/icons.ts';
import {
  Banner,
  Button,
  Checkbox,
  WriteErrorNotice,
  Field,
  FieldGroup,
  Select,
  TextInput,
} from '../../../ui/index.ts';
import { ReadOnlyNote } from '../../shared/ReadOnlyNote.tsx';
import { focusSaveOnDiscard } from './focusSaveOnDiscard.ts';
import { CanvasFrame } from './CanvasFrame.tsx';
import type { CanvasForm } from './useScreenDrafts.ts';

type PixelField = 'width' | 'height' | 'rectX' | 'rectY' | 'rectWidth' | 'rectHeight';

const RECT_FIELDS: readonly (readonly [PixelField, string])[] = [
  ['rectX', 'Left offset (px)'],
  ['rectY', 'Top offset (px)'],
  ['rectWidth', 'Content width (px)'],
  ['rectHeight', 'Content height (px)'],
];
const RECT_PROBLEMS = [...RECT_FIELDS.map(([field]) => field), 'contentRect'] as const;

/** The control an entry of the error summary moves focus to. Name and site are not on this tab. */
const FOCUS_TARGET: Partial<Record<DisplayFormField, DisplayFormField>> = {
  width: 'width',
  height: 'height',
  rectX: 'rectX',
  rectY: 'rectY',
  rectWidth: 'rectWidth',
  rectHeight: 'rectHeight',
  contentRect: 'rectX',
  defaultFit: 'defaultFit',
};

export interface CanvasTabProps {
  readonly display: DisplayDto;
  /**
   * The form and its save, kept by the page so both outlive the tab (FCX-03). Read-only for a
   * role that may not set the screen up: the form shows the canvas and sends nothing.
   */
  readonly form: CanvasForm;
}

/**
 * The M0 canvas form: canvas size with presets, the optional content rectangle and the
 * default fit, with the M0 validation rules and messages (`lib/displayForm.ts`). The name and
 * the site are not part of it: the name is edited above and the site cannot change.
 */
export function CanvasTab({ display, form }: CanvasTabProps) {
  const { limits } = useSession();
  const { values, rotation } = form.draft;
  const ledWall = isLedWallLayout(values);
  const { dirty, locked, readOnly } = form;
  const saving = form.pending;
  const [errors, setErrors] = useState<DisplayFormErrors>({});
  const summaryRef = useRef<HTMLDivElement>(null);
  const controls = useRef<Partial<Record<DisplayFormField, HTMLElement | null>>>({});

  // While a save runs the form takes no changes (`form.edit` refuses): its answer replaces the
  // draft, so anything changed meanwhile would be lost without a word.
  const change = (next: DisplayFormValues, ...clear: readonly DisplayFormField[]) => {
    if (!form.edit({ values: next, rotation })) return;
    setErrors((previous) => {
      const next = { ...previous };
      for (const field of clear) delete next[field];
      return next;
    });
  };
  const set = <K extends keyof DisplayFormValues>(
    key: K,
    value: DisplayFormValues[K],
    ...clear: readonly DisplayFormField[]
  ) => {
    change({ ...values, [key]: value }, ...clear);
  };

  // In the LED wall set-up the rectangle follows the canvas size.
  const setSize = (size: Partial<Pick<DisplayFormValues, 'width' | 'height'>>) => {
    const sides = (['width', 'height'] as const).filter((side) => side in size);
    const rect: readonly DisplayFormField[] = ledWall ? RECT_PROBLEMS : ['contentRect'];
    change(withCanvasSize(values, size), ...sides, ...rect);
  };

  const bind = (field: DisplayFormField) => (element: HTMLElement | null) => {
    controls.current[field] = element;
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    // There is no dirty check here, so this is what stops Enter in a read-only field.
    if (readOnly || saving) return;
    const result = validateDisplayForm(canvasFormForValidation(values, display), limits);
    if (!result.ok) {
      setErrors(result.errors);
      form.dismissFailure();
      // Let the summary render, then take focus to it so it is read first.
      window.requestAnimationFrame(() => {
        summaryRef.current?.focus();
      });
      return;
    }
    setErrors({});
    form.submit(canvasFieldsOf(result.value, rotation));
  };

  const discard = () => {
    if (form.discard()) setErrors({});
  };

  const items = canvasErrorItems(errors);
  const shape = previewShape(values);
  const canvasHint = `The output frame in pixels, between ${limits.minCanvasSidePx} and ${limits.maxCanvasSidePx} px per side.`;

  const pixelInput = (field: PixelField, label: string) => (
    <Field key={field} label={label} error={errors[field]}>
      {(control) => (
        <TextInput
          {...control}
          ref={bind(field)}
          numeric
          inputMode="numeric"
          width="sm"
          autoComplete="off"
          value={values[field]}
          readOnly={locked}
          data-testid={`screen-detail-canvas-${field}`}
          onChange={(event) => {
            if (field === 'width' || field === 'height') {
              setSize({ [field]: event.target.value });
            } else {
              set(field, event.target.value, field, 'contentRect');
            }
          }}
        />
      )}
    </Field>
  );

  return (
    <form
      className="tx-screen-detail-canvas"
      noValidate
      onSubmit={submit}
      aria-label="Canvas"
      data-testid="screen-detail-canvas-form"
    >
      <div className="tx-screen-detail-canvas__form">
        {readOnly && <ReadOnlyNote>Editors change the canvas.</ReadOnlyNote>}
        {items.length > 0 && (
          <Banner
            ref={summaryRef}
            tabIndex={-1}
            tone="danger"
            live="assertive"
            title={attentionTitle(items.length)}
          >
            <ul className="tx-screen-detail-summary-list">
              {items.map((item) => {
                const target = FOCUS_TARGET[item.field];
                return (
                  <li key={item.field}>
                    {target === undefined ? (
                      <span>
                        {item.label}: {item.message}
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="tx-screen-detail-link"
                        onClick={() => {
                          controls.current[target]?.focus();
                        }}
                      >
                        {item.label}: {item.message}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </Banner>
        )}
        <WriteErrorNotice
          failure={form.failure}
          {...savedWords('The canvas was not saved', 'The screen')}
          onDismiss={form.dismissFailure}
        />

        <FieldGroup
          legend="Canvas"
          hint={ledWall ? `${canvasHint} ${guidanceLine(LED_WALL_HINT, !readOnly)}` : canvasHint}
        >
          <div className="tx-screen-detail-pair">
            {pixelInput('width', 'Width (px)')}
            {pixelInput('height', 'Height (px)')}
          </div>
          {!readOnly && (
            <div className="tx-screen-detail-presets" role="group" aria-label="Canvas size presets">
              {CANVAS_PRESETS.map((preset) => {
                const current =
                  values.width.trim() === preset.width && values.height.trim() === preset.height;
                return (
                  <Button
                    key={preset.id}
                    size="sm"
                    variant="secondary"
                    icon={current ? Check : undefined}
                    aria-pressed={current}
                    aria-disabled={locked || undefined}
                    onClick={() => {
                      setSize({ width: preset.width, height: preset.height });
                    }}
                  >
                    {preset.label}
                  </Button>
                );
              })}
              <Button
                size="sm"
                variant="secondary"
                icon={ledWall ? Check : undefined}
                aria-pressed={ledWall}
                aria-disabled={locked || undefined}
                data-testid={`screen-detail-canvas-preset-${LED_WALL_PRESET.id}`}
                onClick={() => {
                  change(withLedWallLayout(values), 'width', 'height', ...RECT_PROBLEMS);
                }}
              >
                {LED_WALL_PRESET.label}
              </Button>
            </div>
          )}
        </FieldGroup>

        <div className="tx-screen-detail-section">
          <Checkbox
            checked={values.useContentRect}
            disabled={locked}
            label="Limit content to a rectangle inside the canvas"
            hint={guidanceText(CANVAS_RECT_HINT, !readOnly)}
            data-testid="screen-detail-canvas-use-rect"
            onChange={(checked) => {
              set('useContentRect', checked, ...RECT_PROBLEMS);
            }}
          />
          {values.useContentRect && (
            <FieldGroup legend="Content rectangle" error={errors.contentRect}>
              <div className="tx-screen-detail-quad">
                {RECT_FIELDS.map(([field, label]) => pixelInput(field, label))}
              </div>
            </FieldGroup>
          )}
        </div>

        <Field
          label="Default fit"
          error={errors.defaultFit}
          hint={defaultFitHint(values.defaultFit)}
        >
          {(control) => (
            <Select
              {...control}
              ref={bind('defaultFit')}
              width="lg"
              value={values.defaultFit}
              disabled={locked}
              data-testid="screen-detail-canvas-fit"
              onChange={(event) => {
                const fit = FIT_MODES.find((mode) => mode === event.target.value);
                if (fit !== undefined) set('defaultFit', fit, 'defaultFit');
              }}
            >
              {FIT_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {DEFAULT_FIT_OPTION_LABELS[mode]}
                </option>
              ))}
            </Select>
          )}
        </Field>

        <Field
          label="Rotation"
          hint="For a screen mounted on its side or upside down. The canvas keeps its size; the player turns the picture."
        >
          {(control) => (
            <Select
              {...control}
              width="lg"
              value={String(rotation)}
              disabled={locked}
              data-testid="screen-detail-canvas-rotation"
              onChange={(event) => {
                const next = ROTATIONS.find((value) => String(value) === event.target.value);
                if (next !== undefined) form.edit({ values, rotation: next });
              }}
            >
              {ROTATIONS.map((value) => (
                <option key={value} value={value}>
                  {ROTATION_LABELS[value]}
                </option>
              ))}
            </Select>
          )}
        </Field>

        {!readOnly && (
          <>
            <p className="tx-screen-detail-note">
              Changing the canvas does not change what the screen is already showing. Push again to
              deliver content for the new canvas.
            </p>

            <div className="tx-screen-detail-form__actions">
              <Button
                type="submit"
                variant="primary"
                busy={saving}
                aria-disabled={!dirty || undefined}
                data-testid="screen-detail-canvas-save"
              >
                Save changes
              </Button>
              {dirty && (
                <Button
                  ref={focusSaveOnDiscard}
                  variant="ghost"
                  aria-disabled={saving || undefined}
                  onClick={discard}
                  data-testid="screen-detail-canvas-discard"
                >
                  Discard changes
                </Button>
              )}
              {dirty && <span className="tx-screen-detail-unsaved">Unsaved changes</span>}
            </div>
          </>
        )}
      </div>

      <div className="tx-screen-detail-canvas__shape">
        <h3 className="tx-screen-detail-caption">Canvas shape</h3>
        <CanvasFrame shape={shape} size="sm" testId="screen-detail-canvas-preview" />
        {shape !== null && (
          <p className="tx-screen-detail-note tx-num">{canvasShapeCaption(shape)}</p>
        )}
        {shape?.contentRectOutOfBounds === true && (
          <p className="tx-screen-detail-note tx-screen-detail-warning">
            {CONTENT_RECT_OUT_OF_BOUNDS}
          </p>
        )}
        <p className="tx-screen-detail-note">Proportions only. Not a preview of content.</p>
      </div>
    </form>
  );
}
