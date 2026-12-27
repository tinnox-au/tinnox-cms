import type { DirectoryFit, TextSizeFit } from '@tinnox/app-render';
import {
  ABSOLUTE,
  APP_TEXT_LIMITS,
  AppContentSchema,
  DATE_FORMATS,
  DIRECTORY_LIMITS,
  DIRECTORY_TEXT_SIZES,
  TICKER_SPEEDS,
  type AppContent,
  type AppDto,
  type DirectorySettings,
} from '@tinnox/contracts';
import { useCallback, useId, useRef, useState, type SyntheticEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import { laterOf, useReread } from '../../hooks/useReread.ts';
import { APP_OVERFLOW, guidanceText } from '../../lib/guidance.ts';
import {
  APP_TYPE_LABELS,
  appDraftFromDto,
  appErrorFields,
  appErrorsFromApi,
  appFieldLabel,
  appIsDirty,
  contrastWarning,
  countdownPassed,
  dateFormatLabel,
  headerField,
  isTimeBased,
  offersTextLook,
  previewPixels,
  previewShapes,
  previewZoneNote,
  NO_APP_ERRORS,
  sizeFitGuidance,
  TEXT_LOOK,
  textLookOf,
  textPreviewShapes,
  usedInLabel,
  validateAppDraft,
  withTextLook,
  type AppDraft,
  type AppErrors,
} from '../../lib/apps.ts';
import { directoryFitNote, directoryTimeHint, sortedForSave } from '../../lib/directory.ts';
import { INCOMPLETE_DATE_TIME } from '../../lib/mediaDetailDraft.ts';
import { headerStatusLabel } from '../../lib/mediaDetailState.ts';
import { sendChanges } from '../../lib/patchOf.ts';
import { documentWords } from '../../lib/writeFailure.ts';
import { useCan, useCanOnceGiven, useSession } from '../../session/AuthenticatedSession.tsx';
import { EditorPage } from '../../shell/EditorPage.tsx';
import {
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  Ellipsis,
  Trash,
} from '../../ui/icons.ts';
import {
  Banner,
  Button,
  Card,
  cx,
  WriteErrorNotice,
  Fact,
  Facts,
  Field,
  FormSection,
  Icon,
  IconButton,
  Menu,
  MenuItem,
  Segmented,
  Select,
  Switch,
  Textarea,
  TextInput,
  useToast,
} from '../../ui/index.ts';
import { CanvasFrame } from '../displays/detail/CanvasFrame.tsx';
import { usePush } from '../push/PushContext.tsx';
import { ReadOnlyNote } from '../shared/ReadOnlyNote.tsx';
import { AppPreview } from './AppPreview.tsx';
import { DeleteAppDialog } from './DeleteAppDialog.tsx';
import { DirectoryTableEditor } from './DirectoryTableEditor.tsx';
import './apps.css';

export const APPS_BACK = { to: '/apps', label: 'Apps' } as const;

const loadDisplays = (signal: AbortSignal) => api.listDisplays(signal);

/** The content with some settings changed, keeping its type. */
function withSettings<C extends AppContent>(content: C, change: Partial<C['settings']>): C {
  return { ...content, settings: { ...content.settings, ...change } };
}

/** A directory's seconds per page, as offered: every 5 from the least to the most. */
/** The colours of any app, and the five more a directory has. */
type ColourField = Extract<keyof DirectorySettings, `${string}Colour`>;

const PAGE_SECONDS = Array.from(
  { length: DIRECTORY_LIMITS.maxPageSeconds / 5 },
  (_, at) => DIRECTORY_LIMITS.minPageSeconds + 5 * at,
);

function fieldClass(field: string): string {
  return `tx-app-field tx-app-field--${field}`;
}

export interface AppEditorProps {
  readonly initial: AppDto;
}

/**
 * The editor of one app (docs/portal-v2/stage-b.md, slice 2, section 8): the live preview,
 * drawn by the player's own renderer, and the facts on the left; the name, the type's
 * settings and the colours on the right; Cancel and Save in the header, Delete in its menu.
 * The pure rules (what changed, what is sent, the plain-words checks) are in `lib/apps.ts`;
 * the server stays the authority. Without `content.write` (`useCanOnceGiven`) it is
 * read-only: no Cancel or Save, every field locked, nothing submits; "Preview on" still works
 * and Delete stays for a role that holds `content.delete`.
 */
export function AppEditor({ initial }: AppEditorProps) {
  const toast = useToast();
  const push = usePush();
  const navigate = useNavigate();
  const shapeId = useId();
  const readOnly = !useCanOnceGiven('content.write');
  const canDelete = useCan('content.delete');
  const lookOn = useSession().features.manifestV8;

  const [saved, setSaved] = useState(initial);
  const [errors, setErrors] = useState<AppErrors>(NO_APP_ERRORS);
  const reread = useReread(
    useCallback((signal: AbortSignal) => api.getApp(initial.id, signal), [initial.id]),
    useCallback((fresh: AppDto) => {
      setSaved((held) => laterOf(held, fresh));
    }, []),
  );
  // The draft, its save and the leave protection: while the save is on its way nothing changes
  // the draft, and leaving asks until it has answered (FCX-03, FCX-04).
  const form = useDraftSave({
    name: saved.name,
    saved,
    draftOf: appDraftFromDto,
    isDirty: appIsDirty,
    readOnly,
    // The fields the person changed only (validateAppDraft, through patchOf: EAX-07, D24),
    // checked against the version the draft was edited from, not the app as held now: a re-read
    // after a lost answer can move it under the draft, and a field the person did not touch would
    // then go back over what someone else saved since. The check made on Save was made against
    // this same version (`form.editedFrom()`), so a draft it refuses is an error of the portal.
    save: ({ base, editedFrom, draft: sent }: Submitted<AppDto, AppDraft, void>) => {
      const checked = validateAppDraft(sent, editedFrom);
      if (!checked.ok) {
        throw new Error('The changes could not be checked. Reload the page and make them again.');
      }
      return sendChanges(checked.value, (patch) => api.patchApp(editedFrom, patch), base);
    },
    // Playlists holding the app now differ from what their screens were pushed, also when the
    // page was left meanwhile.
    onSavedAnywhere: push.refresh,
    onSaved: (app) => {
      setSaved(app);
      toast.success('App saved');
    },
    onFailed: (error) => {
      if (isApiRequestError(error) && error.details.length > 0) {
        setErrors(appErrorsFromApi(error.details));
      }
    },
    reread,
  });
  const { draft, dirty, locked } = form;
  const saving = form.pending;
  const withLook = offersTextLook(lookOn, saved.content, draft.content);
  /** Counts the versions loaded after a 409 `stale`: the table's Undo goes with the draft. */
  const [loads, setLoads] = useState(0);
  const [overflow, setOverflow] = useState(false);
  // With what it was measured for, so that the note never speaks of the settings before.
  const [sizeFit, setSizeFit] = useState<{
    readonly content: AppContent;
    readonly shape: string;
    readonly fit: TextSizeFit;
  } | null>(null);
  const [shapeValue, setShapeValue] = useState('landscape');
  const [deleting, setDeleting] = useState<AppDto | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);

  // The preview keeps the last content that would pass the checks, so a half-typed date or
  // an emptied field never reaches the renderer.
  const [shown, setShown] = useState<AppContent>(initial.content);
  if (shown !== draft.content && AppContentSchema.safeParse(draft.content).success) {
    setShown(draft.content);
  }

  const displays = useLoad(loadDisplays);
  const screens = displays.state.status === 'ready' ? displays.state.data : [];
  const shapes = withLook ? textPreviewShapes(screens) : previewShapes(screens);
  const shape = shapes.find((option) => option.value === shapeValue) ?? shapes[0];
  // The overflow warning says more, so it stands alone.
  const sizeNote =
    overflow || sizeFit?.content !== shown || sizeFit.shape !== shape?.value
      ? null
      : sizeFitGuidance(shown, sizeFit.fit);

  // A directory's pages and long names on the shape shown, as the preview last laid them out:
  // kept by value, since each new view of the preview reports afresh.
  const [fit, setFit] = useState<DirectoryFit | null>(null);
  const [page, setPage] = useState(0);
  const onDirectoryLayout = useCallback((next: DirectoryFit) => {
    setFit((held) =>
      held !== null && JSON.stringify(held) === JSON.stringify(next) ? held : next,
    );
  }, []);

  const invalid = appErrorFields(errors);
  const { content } = draft;
  const nowMs = Date.now();
  const contrast = contrastWarning(
    content.settings.textColour,
    content.settings.backgroundColour,
    readOnly,
  );
  /** A contrast warning under the colours it is about, or nothing. */
  const contrastNote = (testId: string, warning: string | null) =>
    warning === null ? null : (
      <div className="tx-app-editor-note" data-testid={testId}>
        <Banner tone="warn" live="polite">
          {warning}
        </Banner>
      </div>
    );

  /** Fields changed: their messages go (a Text message also clears the heading's). */
  const change = (field: string | readonly string[], next: AppDraft) => {
    // Refused while the save is on its way, and for a role that may not change the app.
    if (!form.edit(next)) return;
    const fixed =
      typeof field !== 'string' ? field : field === 'body' ? [field, 'heading'] : [field];
    if (fixed.some((key) => errors[key] !== undefined)) {
      const rest: Record<string, string> = { ...errors };
      for (const key of fixed) delete rest[key];
      setErrors(rest);
    }
  };
  const setContent = (field: string, next: AppContent) => {
    change(field, { ...draft, content: next });
  };

  const focusField = (field: string) => {
    // A directory's cell, row (its first cell), header or columns are in its grid.
    const [, row = '0', cell = '0'] = field.split('.');
    const selector =
      field === 'columns'
        ? '[data-testid="directory-column-0-kind"]'
        : headerField(field) !== null
          ? `[data-testid="directory-column-${row}-header"]`
          : field === 'rows' || field.startsWith('rows.')
            ? `[data-testid="directory-row-${row}-cell-${cell}"]`
            : // Of a group of options, the one chosen.
              `.tx-app-field--${field} :is(input:not([type='radio']), input:checked, textarea, select)`;
    formRef.current?.querySelector<HTMLElement>(selector)?.focus();
  };

  const save = () => {
    if (readOnly || saving || !dirty) return;
    // A directory's rows go in the order its sort gives (Q4 a), before they are checked, so an
    // error names the row where it will be.
    const sorted = sortedForSave(draft.content);
    const ready = sorted === draft.content ? draft : { ...draft, content: sorted };
    if (ready !== draft && !form.edit(ready)) return;
    // Nothing to send is decided against the app as stored now, as Save always did: a draft that
    // differs from it only in spaces the server would tidy away stays as it is.
    const now = validateAppDraft(ready, saved);
    if (now.ok && now.value === null) {
      setErrors(NO_APP_ERRORS);
      return;
    }
    // The checks look at the fields the person changed, against the version the draft was edited
    // from, which `save` is handed too: against the app as stored now, a field that moved under
    // the draft would count as changed and could be refused without the person having touched it
    // (BEH-1 of the group E review). A draft that differs from that version in nothing is sent
    // all the same: `save` then sends nothing and answers the app as stored, which the form shows.
    const result = validateAppDraft(ready, form.editedFrom());
    if (!result.ok) {
      setErrors(result.errors);
      form.dismissFailure();
      // After the summary has rendered.
      window.requestAnimationFrame(() => {
        summaryRef.current?.focus();
      });
      return;
    }
    setErrors(NO_APP_ERRORS);
    // The body is made in `save`, from the version the draft was edited from.
    form.submit();
  };

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (readOnly || saving) return;
    save();
  };

  // A partly filled field reports '' and fires no change while it stays partial, so it is
  // also read on blur, which comes before Save (as on the media details page).
  const typeTarget = (event: SyntheticEvent<HTMLInputElement>) => {
    if (content.type !== 'countdown') return;
    const input = event.currentTarget;
    const text = input.validity.badInput ? INCOMPLETE_DATE_TIME : input.value;
    if (text !== content.settings.target) {
      setContent('target', withSettings(content, { target: text }));
    }
  };

  const text = (
    field: string,
    label: string,
    value: string,
    max: number,
    onText: (value: string) => void,
    options: {
      readonly hint?: string;
      readonly optional?: boolean;
      readonly multiLine?: boolean;
    } = {},
  ) => (
    <Field
      className={fieldClass(field)}
      label={label}
      hint={options.hint}
      optional={options.optional}
      error={errors[field]}
    >
      {(control) =>
        options.multiLine === true ? (
          <Textarea
            {...control}
            rows={4}
            value={value}
            maxLength={max}
            readOnly={locked}
            data-testid={`app-editor-${field}`}
            onChange={(event) => {
              onText(event.target.value);
            }}
          />
        ) : (
          <TextInput
            {...control}
            value={value}
            maxLength={max}
            autoComplete="off"
            readOnly={locked}
            data-testid={`app-editor-${field}`}
            onChange={(event) => {
              onText(event.target.value);
            }}
          />
        )
      }
    </Field>
  );

  const showSeconds = (value: boolean, onToggle: (on: boolean) => void) => (
    <div className="tx-app-editor-note">
      <Switch
        checked={value}
        label="Show seconds"
        disabled={locked}
        data-testid="app-editor-show-seconds"
        onChange={onToggle}
      />
    </div>
  );

  const typeSettings = () => {
    switch (content.type) {
      case 'clock':
        return (
          <>
            <Field label="Time format">
              {(control) => (
                <div id={control.id}>
                  <Segmented
                    label="Time format"
                    disabled={locked}
                    value={content.settings.hourCycle}
                    options={[
                      { value: '12', label: '12-hour' },
                      { value: '24', label: '24-hour' },
                    ]}
                    onChange={(hourCycle) => {
                      if (!locked) setContent('hourCycle', withSettings(content, { hourCycle }));
                    }}
                  />
                </div>
              )}
            </Field>
            {showSeconds(content.settings.showSeconds, (on) => {
              setContent('showSeconds', withSettings(content, { showSeconds: on }));
            })}
          </>
        );
      case 'date':
        return (
          <Field label="Format">
            {/* A Select, not a Segmented: three full dates do not fit side by side in the field. */}
            {(control) => (
              <Select
                {...control}
                value={content.settings.format}
                disabled={locked}
                onChange={(event) => {
                  const format = DATE_FORMATS.find((f) => f === event.target.value);
                  if (format !== undefined) setContent('format', withSettings(content, { format }));
                }}
              >
                {DATE_FORMATS.map((format) => (
                  <option key={format} value={format}>
                    {dateFormatLabel(format, nowMs)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        );
      case 'countdown':
        return (
          <>
            <Field
              className={fieldClass('target')}
              label="Counts down to"
              hint="Local time at each screen's site."
              error={errors['target']}
            >
              {(control) => (
                <TextInput
                  {...control}
                  type="datetime-local"
                  width="md"
                  value={
                    content.settings.target === INCOMPLETE_DATE_TIME ? '' : content.settings.target
                  }
                  readOnly={locked}
                  data-testid="app-editor-target"
                  onChange={typeTarget}
                  onBlur={typeTarget}
                />
              )}
            </Field>
            {countdownPassed(content.settings.target, nowMs) && (
              <div className="tx-app-editor-note" data-testid="app-editor-passed">
                <Banner tone="info">This moment has passed; screens show the finished text.</Banner>
              </div>
            )}
            {text(
              'label',
              'Label',
              content.settings.label,
              APP_TEXT_LIMITS.countdownLabel,
              (label) => {
                setContent('label', withSettings(content, { label }));
              },
              { optional: true, hint: 'Shown above the time, for example “Sale ends in”.' },
            )}
            {text(
              'finishedText',
              'When it ends, show',
              content.settings.finishedText,
              APP_TEXT_LIMITS.finishedText,
              (finishedText) => {
                setContent('finishedText', withSettings(content, { finishedText }));
              },
            )}
            {showSeconds(content.settings.showSeconds, (on) => {
              setContent('showSeconds', withSettings(content, { showSeconds: on }));
            })}
          </>
        );
      case 'ticker':
        return (
          <>
            {text(
              'text',
              'Text',
              content.settings.text,
              APP_TEXT_LIMITS.tickerText,
              (value) => {
                setContent('text', withSettings(content, { text: value }));
              },
              {
                hint: 'Scrolls from right to left. Give the playlist item a duration long enough for the text to pass once.',
              },
            )}
            <Field label="Speed">
              {(control) => (
                <div id={control.id}>
                  <Segmented
                    label="Speed"
                    disabled={locked}
                    value={content.settings.speed}
                    options={TICKER_SPEEDS.map((speed) => ({
                      value: speed,
                      label: speed === 'slow' ? 'Slow' : speed === 'medium' ? 'Medium' : 'Fast',
                    }))}
                    onChange={(speed) => {
                      if (!locked) setContent('speed', withSettings(content, { speed }));
                    }}
                  />
                </div>
              )}
            </Field>
          </>
        );
      case 'qr':
        return (
          <>
            {text(
              'content',
              'Content',
              content.settings.content,
              APP_TEXT_LIMITS.qrContent,
              (value) => {
                setContent('content', withSettings(content, { content: value }));
              },
              {
                hint: 'A web address or any short text. Short content makes a code that is easier to scan from a distance.',
              },
            )}
            {text(
              'caption',
              'Caption (optional)',
              content.settings.caption,
              APP_TEXT_LIMITS.qrCaption,
              (caption) => {
                setContent('caption', withSettings(content, { caption }));
              },
            )}
          </>
        );
      case 'text':
        return (
          <>
            {text('heading', 'Heading', content.settings.heading, APP_TEXT_LIMITS.heading, (h) => {
              setContent('heading', withSettings(content, { heading: h }));
            })}
            {text(
              'body',
              'Message',
              content.settings.body,
              APP_TEXT_LIMITS.body,
              (body) => {
                setContent('body', withSettings(content, { body }));
              },
              { multiLine: true },
            )}
          </>
        );
      case 'directory': {
        const s = content.settings;
        return (
          <>
            {text(
              'title',
              'Title',
              s.title,
              DIRECTORY_LIMITS.title,
              (title) => {
                setContent('title', withSettings(content, { title }));
              },
              { optional: true, hint: 'Drawn in a bar above the table. Empty leaves the bar out.' },
            )}
            <div className="tx-app-editor-note">
              <DirectoryTableEditor
                key={loads}
                settings={s}
                errors={errors}
                locked={locked}
                readOnly={readOnly}
                onChange={(table, fixed) => {
                  change(fixed, { ...draft, content: withSettings(content, table) });
                }}
              />
            </div>
            <Field
              className={fieldClass('rowSlots')}
              label="Row slots"
              hint="Auto sizes the rows to fill the screen. A fixed number keeps the gaps even as tenants come and go."
              error={errors['rowSlots']}
            >
              {(control) => (
                <Select
                  {...control}
                  width="sm"
                  value={String(s.rowSlots)}
                  disabled={locked}
                  data-testid="app-editor-rowSlots"
                  onChange={(event) => {
                    const value = event.target.value;
                    const rowSlots = value === 'auto' ? 'auto' : Number(value);
                    setContent('rowSlots', withSettings(content, { rowSlots }));
                  }}
                >
                  <option value="auto">Auto</option>
                  {Array.from(
                    { length: DIRECTORY_LIMITS.maxRowSlots - DIRECTORY_LIMITS.minRowSlots + 1 },
                    (_, at) => String(DIRECTORY_LIMITS.minRowSlots + at),
                  ).map((slots) => (
                    <option key={slots} value={slots}>
                      {slots} rows
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Text size" hint="Auto is the largest size at which every row fits.">
              {(control) => (
                <div id={control.id}>
                  <Segmented
                    label="Text size"
                    disabled={locked}
                    value={s.textSize}
                    options={DIRECTORY_TEXT_SIZES.map((size) => ({
                      value: size,
                      label: `${size.charAt(0).toUpperCase()}${size.slice(1)}`,
                    }))}
                    onChange={(textSize) => {
                      if (!locked) setContent('textSize', withSettings(content, { textSize }));
                    }}
                  />
                </div>
              )}
            </Field>
            <Field
              className={fieldClass('pageSeconds')}
              label="Seconds per page"
              hint="When the rows take more than one page, each page shows this long."
              error={errors['pageSeconds']}
            >
              {(control) => (
                <Select
                  {...control}
                  width="sm"
                  value={String(s.pageSeconds)}
                  disabled={locked}
                  data-testid="app-editor-pageSeconds"
                  onChange={(event) => {
                    const pageSeconds = Number(event.target.value);
                    setContent('pageSeconds', withSettings(content, { pageSeconds }));
                  }}
                >
                  {/* Every 5 seconds, and a stored value between them. */}
                  {[...new Set([...PAGE_SECONDS, s.pageSeconds])]
                    .sort((a, b) => a - b)
                    .map((seconds) => (
                      <option key={seconds} value={String(seconds)}>
                        {seconds} seconds
                      </option>
                    ))}
                </Select>
              )}
            </Field>
          </>
        );
      }
    }
  };

  const colour = (field: ColourField, label: string, value: string) => (
    <Field className={fieldClass(field)} label={label} error={errors[field]}>
      {(control) => (
        <TextInput
          {...control}
          type="color"
          width="xs"
          value={value}
          disabled={locked}
          data-testid={`app-editor-${field}`}
          onChange={(event) => {
            setContent(
              field,
              withSettings<AppContent>(content, { [field]: event.target.value.toLowerCase() }),
            );
          }}
        />
      )}
    </Field>
  );

  const onOverflow = useCallback((value: boolean) => {
    setOverflow(value);
  }, []);

  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const canvas = shape?.shape.canvas;
  // A directory's pages on the shape shown, the page chosen (kept within them) and its long names.
  const pages = shown.type === 'directory' && fit !== null ? fit.pageCount : null;
  const shownPage = pages === null ? 0 : Math.min(page, pages - 1);
  const fitWords =
    shown.type === 'directory' && fit !== null && shape !== undefined
      ? directoryFitNote(shown.settings, shape.label, fit.shrunkRows, fit.cutRows)
      : null;

  return (
    <EditorPage
      drafts={[form]}
      title={draft.name.trim() === '' ? saved.name : draft.name.trim()}
      back={APPS_BACK}
      status={
        readOnly ? undefined : (
          <span className="tx-app-editor-status" data-state={dirty ? 'unsaved' : 'saved'}>
            <Icon icon={dirty ? CircleDashed : CircleCheck} size={16} />
            <span role="status" data-testid="app-editor-save-state" data-dirty={dirty}>
              {headerStatusLabel(dirty)}
            </span>
          </span>
        )
      }
      actions={
        readOnly && !canDelete ? undefined : (
          <>
            {!readOnly && (
              <>
                <Button
                  variant="ghost"
                  onClick={() => {
                    void navigate('/apps');
                  }}
                  data-testid="app-editor-cancel"
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  busy={saving}
                  aria-disabled={!dirty || undefined}
                  onClick={save}
                  data-testid="app-editor-save"
                >
                  Save
                </Button>
              </>
            )}
            {canDelete && (
              <Menu
                placement="bottom-end"
                trigger={(props) => (
                  <IconButton
                    {...props}
                    icon={Ellipsis}
                    label={`More actions for ${saved.name}`}
                    data-testid="app-editor-menu"
                  />
                )}
              >
                <MenuItem
                  icon={Trash}
                  tone="danger"
                  onSelect={() => {
                    setDeleting(saved);
                  }}
                >
                  Delete app
                </MenuItem>
              </Menu>
            )}
          </>
        )
      }
    >
      <div
        // The read-only note sits above the two columns, with the page's usual gap.
        className={cx('tx-app-editor', readOnly && 'tx-stack')}
        data-testid="app-editor"
        data-app-type={content.type}
      >
        {readOnly && <ReadOnlyNote>You can view this app. Editors make changes.</ReadOnlyNote>}
        <div className="tx-editor">
          <Card as="section" className="tx-app-editor-aside" aria-labelledby={`${shapeId}-title`}>
            <h2 id={`${shapeId}-title`} className="tx-app-editor__title">
              Preview
            </h2>
            {shape !== undefined && canvas !== undefined && (
              <CanvasFrame
                shape={shape.shape}
                size="xl"
                description={`Preview of this app on a ${String(canvas.width)} × ${String(canvas.height)} canvas.`}
                testId="app-editor-preview"
              >
                <AppPreview
                  // A view of its own for each shape, so a directory's layout is reported afresh.
                  key={shape.value}
                  content={shown}
                  pixels={previewPixels(shown, shape.shape)}
                  onOverflow={onOverflow}
                  onSizeFit={(fit) => {
                    setSizeFit({ content: shown, shape: shape.value, fit });
                  }}
                  onDirectoryLayout={onDirectoryLayout}
                  page={shown.type === 'directory' ? shownPage : undefined}
                />
              </CanvasFrame>
            )}
            {pages !== null && pages > 1 && (
              <div className="tx-directory-pages" data-testid="app-editor-pages">
                <Button
                  size="sm"
                  icon={ChevronLeft}
                  aria-disabled={shownPage === 0 || undefined}
                  data-testid="app-editor-page-previous"
                  onClick={() => {
                    setPage(Math.max(0, shownPage - 1));
                  }}
                >
                  Previous page
                </Button>
                <span role="status" data-testid="app-editor-page">
                  Page {shownPage + 1} of {pages}
                </span>
                <Button
                  size="sm"
                  icon={ChevronRight}
                  aria-disabled={shownPage === pages - 1 || undefined}
                  data-testid="app-editor-page-next"
                  onClick={() => {
                    setPage(Math.min(pages - 1, shownPage + 1));
                  }}
                >
                  Next page
                </Button>
              </div>
            )}
            <Field label="Preview on">
              {(control) => (
                <Select
                  {...control}
                  value={shape?.value ?? 'landscape'}
                  data-testid="app-editor-preview-shape"
                  onChange={(event) => {
                    setShapeValue(event.target.value);
                    // The pages and long names of the shape before are not this one's.
                    setFit(null);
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
            {isTimeBased(content.type) && (
              <p className="tx-small tx-muted">{previewZoneNote(zone)}</p>
            )}
            {shown.type === 'directory' && fit !== null && shape !== undefined && (
              <>
                {fit.pageCount > 1 && (
                  <p className="tx-small tx-muted" data-testid="app-editor-time-hint">
                    {directoryTimeHint(shape.label, fit.pageCount, shown.settings.pageSeconds)}
                  </p>
                )}
                {fitWords !== null && (
                  <div data-testid="app-editor-fit-note">
                    <Banner tone="info" live="polite">
                      {fitWords}
                    </Banner>
                  </div>
                )}
              </>
            )}
            {overflow && (
              <div data-testid="app-editor-overflow">
                <Banner tone="warn" live="polite">
                  {guidanceText(APP_OVERFLOW, !readOnly)}
                </Banner>
              </div>
            )}
            {sizeNote !== null && (
              <div data-testid="app-editor-size-fit">
                <Banner tone="info" live="polite">
                  {guidanceText(sizeNote, !readOnly)}
                </Banner>
              </div>
            )}
            <Facts className="tx-app-editor-facts">
              <Fact label="Type" testId="app-editor-fact-type">
                {APP_TYPE_LABELS[content.type]}
              </Fact>
              <Fact label="Used in" testId="app-editor-fact-used">
                {usedInLabel(saved.usageCount)}
              </Fact>
              <Fact label="Created" time={saved.createdAt} />
              <Fact label="Updated" time={saved.updatedAt} />
            </Facts>
          </Card>

          <Card as="section" aria-labelledby={`${shapeId}-settings`}>
            {/* The outline heading of this column, so its section titles nest under it. */}
            <h2 id={`${shapeId}-settings`} className="tx-visually-hidden">
              Settings
            </h2>
            <form
              ref={formRef}
              noValidate
              className="tx-app-editor-form"
              onSubmit={submit}
              aria-busy={saving || undefined}
              data-testid="app-editor-form"
            >
              <WriteErrorNotice
                failure={form.failure}
                {...documentWords('The changes were not saved', 'app')}
                onReload={() => {
                  form.reloadCurrent(() => {
                    setLoads((count) => count + 1);
                  });
                }}
                onDismiss={form.dismissFailure}
              />
              {invalid.length > 0 && (
                <div
                  ref={summaryRef}
                  tabIndex={-1}
                  className="tx-app-editor-summary"
                  data-testid="app-editor-error-summary"
                >
                  <Banner
                    tone="danger"
                    live="assertive"
                    title={
                      invalid.length === 1
                        ? 'One field needs a change before saving'
                        : `${String(invalid.length)} fields need a change before saving`
                    }
                  >
                    <ul>
                      {invalid.map((field) => (
                        <li key={field}>
                          {field === 'form' ? (
                            appFieldLabel(field)
                          ) : (
                            <a
                              href={`#${field}`}
                              onClick={(event) => {
                                event.preventDefault();
                                focusField(field);
                              }}
                            >
                              {appFieldLabel(field)}
                            </a>
                          )}
                          : {errors[field]}
                        </li>
                      ))}
                    </ul>
                  </Banner>
                </div>
              )}

              <FormSection title="Details" layout="rows">
                {text('name', 'Name', draft.name, ABSOLUTE.maxNameLength, (name) => {
                  change('name', { ...draft, name });
                })}
                {text(
                  'description',
                  'Description',
                  draft.description,
                  ABSOLUTE.maxDescriptionLength,
                  (description) => {
                    change('description', { ...draft, description });
                  },
                  {
                    optional: true,
                    multiLine: true,
                    hint: 'A note for your team. Screens never show it.',
                  },
                )}
              </FormSection>

              <FormSection title={APP_TYPE_LABELS[content.type]} layout="rows">
                {typeSettings()}
              </FormSection>

              <FormSection title="Style" layout="rows">
                {content.type === 'text' &&
                  withLook &&
                  TEXT_LOOK.map((choice) => {
                    const label = appFieldLabel(choice.key);
                    return (
                      <Field
                        key={choice.key}
                        className={fieldClass(choice.key)}
                        label={label}
                        hint={choice.hint}
                        error={errors[choice.key]}
                      >
                        {(control) => (
                          <div id={control.id}>
                            <Segmented
                              label={label}
                              aria-describedby={control['aria-describedby']}
                              aria-invalid={control['aria-invalid']}
                              disabled={locked}
                              value={textLookOf(content.settings, choice)}
                              options={choice.options}
                              onChange={(value) => {
                                const settings = withTextLook(content.settings, choice, value);
                                if (!locked) setContent(choice.key, { type: 'text', settings });
                              }}
                            />
                          </div>
                        )}
                      </Field>
                    );
                  })}
                {colour('textColour', 'Text colour', content.settings.textColour)}
                {colour('backgroundColour', 'Background colour', content.settings.backgroundColour)}
                {contrastNote('app-editor-contrast', contrast)}
                {content.type === 'directory' && (
                  // Each of a directory's other colour pairs is warned about under its colours:
                  // the row text on the stripe, the title text on its bar (only with a title,
                  // since an empty one leaves the bar out), and the header text on its row.
                  <>
                    {colour(
                      'rowStripeColour',
                      'Row stripe colour',
                      content.settings.rowStripeColour,
                    )}
                    {/* A stripe the colour of the background is no stripe: the note above says it. */}
                    {content.settings.rowStripeColour !== content.settings.backgroundColour &&
                      contrastNote(
                        'app-editor-contrast-stripe',
                        contrastWarning(
                          content.settings.textColour,
                          content.settings.rowStripeColour,
                          readOnly,
                          'text and row stripe',
                        ),
                      )}
                    {colour('titleBarColour', 'Title bar colour', content.settings.titleBarColour)}
                    {colour(
                      'titleTextColour',
                      'Title text colour',
                      content.settings.titleTextColour,
                    )}
                    {content.settings.title.trim() !== '' &&
                      contrastNote(
                        'app-editor-contrast-title',
                        contrastWarning(
                          content.settings.titleTextColour,
                          content.settings.titleBarColour,
                          readOnly,
                          'title text and title bar',
                        ),
                      )}
                    {colour(
                      'headerRowColour',
                      'Header row colour',
                      content.settings.headerRowColour,
                    )}
                    {colour(
                      'headerTextColour',
                      'Header text colour',
                      content.settings.headerTextColour,
                    )}
                    {contrastNote(
                      'app-editor-contrast-header',
                      contrastWarning(
                        content.settings.headerTextColour,
                        content.settings.headerRowColour,
                        readOnly,
                        'header text and header row',
                      ),
                    )}
                  </>
                )}
              </FormSection>
            </form>
          </Card>
        </div>
      </div>
      <DeleteAppDialog
        app={deleting}
        onClose={() => {
          setDeleting(null);
        }}
        onDeleted={(app) => {
          form.release();
          void navigate('/apps');
          toast.success(`${app.name} deleted`);
        }}
        rowFocus="opener"
        onReread={reread}
      />
    </EditorPage>
  );
}
