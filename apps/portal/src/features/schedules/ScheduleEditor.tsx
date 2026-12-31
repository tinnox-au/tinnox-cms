import {
  ABSOLUTE,
  type PlaylistSummaryDto,
  type ScheduleDto,
  type ScheduleInput,
} from '@tinnox/contracts';
import {
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type SyntheticEvent,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { laterOf, useReread } from '../../hooks/useReread.ts';
import { guidanceText, SCHEDULE_DEFAULT_HINT } from '../../lib/guidance.ts';
import { headerStatusLabel } from '../../lib/mediaDetailState.ts';
import { documentWords } from '../../lib/writeFailure.ts';
import { assignedScreensLabel } from '../../lib/playlistsList.ts';
import { scheduleCalendar } from '../../lib/scheduleCalendar.ts';
import {
  addedEventAnnouncement,
  firstEventControl,
  MAX_SCHEDULE_EVENTS,
  moveEvent,
  movedEventAnnouncement,
  newEventDraft,
  NO_SCHEDULE_ERRORS,
  offersEventDates,
  offersEventLayouts,
  playlistsByName,
  removedEventAnnouncement,
  scheduleDraftFromDto,
  scheduleErrorEntries,
  scheduleErrorsFromApi,
  scheduleHelp,
  scheduleIsDirty,
  validateScheduleDraft,
  withoutEventError,
  withoutScheduleError,
  type ScheduleDraft,
  type ScheduleErrors,
  type ScheduleEventDraft,
  type ScheduleEventErrors,
} from '../../lib/schedules.ts';
import { useCan, useCanOnceGiven, useSession } from '../../session/AuthenticatedSession.tsx';
import { EditorPage } from '../../shell/EditorPage.tsx';
import { CircleCheck, CircleDashed, Ellipsis, Plus, Trash } from '../../ui/icons.ts';
import {
  Banner,
  Button,
  Card,
  CardHeader,
  WriteErrorNotice,
  Fact,
  Facts,
  Field,
  Icon,
  IconButton,
  Menu,
  MenuItem,
  Textarea,
  TextInput,
  useToast,
} from '../../ui/index.ts';
import { usePush } from '../push/PushContext.tsx';
import { AssignAndPush, AssignAndPushPicker } from '../shared/AssignAndPush.tsx';
import { PlaylistSelect } from '../shared/index.ts';
import { ReadOnlyNote } from '../shared/ReadOnlyNote.tsx';
import { useAssignToScreens } from '../shared/useAssignToScreens.ts';
import { DeleteScheduleDialog } from './DeleteScheduleDialog.tsx';
import { ScheduleEventRow } from './ScheduleEventRow.tsx';
import { ScheduleWeek } from './ScheduleWeek.tsx';
import './schedules.css';

export const SCHEDULES_BACK = { to: '/schedules', label: 'Schedules' } as const;

export interface ScheduleEditorProps {
  readonly initial: ScheduleDto;
  /** Every playlist of the organisation, for the selects. */
  readonly playlists: readonly PlaylistSummaryDto[];
}

/** Prefer the current names, keeping the saved ones for playlists outside the capped list. */
function usedPlaylistNames(
  schedule: ScheduleDto,
  playlists: readonly PlaylistSummaryDto[],
): ReadonlyMap<string, string> {
  return new Map(
    [
      schedule.defaultPlaylist,
      ...schedule.events.flatMap((event) => event.playlist ?? []),
      ...playlists,
    ].map((playlist) => [playlist.id, playlist.name]),
  );
}

/** One save of the editor: the draft as typed, the schedule it was edited from, the body sent. */
type SentSchedule = Submitted<ScheduleDto, ScheduleDraft, ScheduleInput>;

const draftOfSchedule = (schedule: ScheduleDto): ScheduleDraft => scheduleDraftFromDto(schedule);
const scheduleChanged = (draft: ScheduleDraft, schedule: ScheduleDto): boolean =>
  scheduleIsDirty(schedule, draft);

/**
 * The editor of one schedule (docs/portal-v2/stage-b.md, slice 3, section 7): the name, the
 * description and the default playlist beside an ordered list of weekly events; Cancel and
 * Save in the header, Delete in its menu. Events are a plain list, not a grid and not a
 * dialog: the order is the priority, and "Move up" and "Move down" change it. The pure rules
 * (what changed, what is sent, the plain-words checks) are in `lib/schedules.ts`; the server
 * stays the authority. The Details card puts the stored schedule on screens and pushes it there,
 * as the layout editor's does (CMS-268). Without `content.write` (`useCanOnceGiven`) it is read-only:
 * no Cancel or Save, no adding, moving or removing events, nothing submits; Delete stays for a
 * role that holds `content.delete`.
 */
export function ScheduleEditor({ initial, playlists }: ScheduleEditorProps) {
  const toast = useToast();
  const push = usePush();
  const navigate = useNavigate();
  const baseId = useId();
  const readOnly = !useCanOnceGiven('content.write');
  const canDelete = useCan('content.delete');
  const { manifestV8: datesOn, manifestV9: layoutsOn } = useSession().features;

  const [saved, setSaved] = useState(initial);
  const readSchedule = useCallback(
    (signal: AbortSignal) => api.getSchedule(initial.id, signal),
    [initial.id],
  );
  const reread = useReread(
    readSchedule,
    useCallback((fresh: ScheduleDto) => {
      setSaved((held) => laterOf(held, fresh));
    }, []),
  );
  // Only the count: an assignment must not bring in, unsaid, a version that someone else saved. The
  // answer to a later save has a later count.
  const rereadCount = useReread(
    readSchedule,
    useCallback((fresh: ScheduleDto) => {
      setSaved((held) =>
        laterOf(held, fresh) === held
          ? held
          : { ...held, assignedDisplayCount: fresh.assignedDisplayCount },
      );
    }, []),
  );
  const [errors, setErrors] = useState<ScheduleErrors>(NO_SCHEDULE_ERRORS);
  /** Counts the versions loaded after a 409 `stale`: a half-typed date goes with the draft. */
  const [loads, setLoads] = useState(0);
  const [deleting, setDeleting] = useState<ScheduleDto | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  /** The test id of the control that takes the focus once the list has been drawn again. */
  const focusRequest = useRef<string | null>(null);
  const [announcement, setAnnouncement] = useState({ text: '', seq: 0 });

  const focusSummary = () => {
    // After the summary has rendered.
    window.requestAnimationFrame(() => {
      summaryRef.current?.focus();
    });
  };

  // The draft, its save and the leave protection: while the save is on its way nothing changes
  // the draft, and leaving asks until it has answered (FCX-03, FCX-04).
  const form = useDraftSave({
    name: saved.name,
    saved,
    draftOf: draftOfSchedule,
    isDirty: scheduleChanged,
    readOnly,
    save: ({ editedFrom, value }: SentSchedule) => api.replaceSchedule(editedFrom, value),
    // The rows keep their keys, so the list is not built again.
    draftAfterSave: (schedule, sent) =>
      scheduleDraftFromDto(
        schedule,
        sent.draft.events.map((event) => event.key),
      ),
    // What is waiting to be pushed may have changed, also when the page was left.
    onSavedAnywhere: push.refresh,
    onSaved: (schedule) => {
      setSaved(schedule);
      toast.success('Schedule saved', {
        detail: 'Nothing changes on a screen until you push.',
      });
    },
    onFailed: (error, sent) => {
      if (
        isApiRequestError(error) &&
        error.code === 'validation_failed' &&
        error.details.length > 0
      ) {
        setErrors(scheduleErrorsFromApi(error.details, sent.draft));
        focusSummary();
      }
    },
    reread,
  });
  const { draft, dirty, locked } = form;
  const saving = form.pending;
  const assign = useAssignToScreens('schedule', saved.id, (assigned) => {
    // Counted at once: a read that fails shows nothing.
    setSaved((held) => ({
      ...held,
      assignedDisplayCount: held.assignedDisplayCount + assigned,
    }));
    rereadCount();
  });

  const options = useMemo(() => playlistsByName(playlists), [playlists]);
  const knownNames = useMemo(() => usedPlaylistNames(saved, playlists), [saved, playlists]);
  const calendar = useMemo(() => scheduleCalendar(draft.events), [draft.events]);

  const entries = scheduleErrorEntries(errors, draft);
  const full = draft.events.length >= MAX_SCHEDULE_EVENTS;
  const withDates = offersEventDates(datesOn, saved, draft);
  const withLayouts = offersEventLayouts(layoutsOn, saved, draft);
  const limitHintId = `${baseId}-limit`;

  const focusControl = (testId: string) => {
    formRef.current?.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.focus();
  };

  // After an event was added, moved or removed, focus goes where the reader expects it and
  // never falls to the page.
  useLayoutEffect(() => {
    const testId = focusRequest.current;
    if (testId === null) return;
    focusRequest.current = null;
    focusControl(testId);
  });

  const changeField = (
    field: 'name' | 'description' | 'defaultPlaylistId',
    change: Partial<ScheduleDraft>,
  ) => {
    if (!form.edit({ ...draft, ...change })) return;
    setErrors(withoutScheduleError(errors, field));
  };

  const changeEvent = (
    key: string,
    change: Partial<ScheduleEventDraft>,
    slot: keyof ScheduleEventErrors,
  ) => {
    const events = draft.events.map((event) =>
      event.key === key ? { ...event, ...change } : event,
    );
    if (!form.edit({ ...draft, events })) return;
    setErrors(withoutEventError(errors, key, slot));
  };

  const announce = (text: string) => {
    setAnnouncement((previous) => ({ text, seq: previous.seq + 1 }));
  };

  const eventName = (event: ScheduleEventDraft) =>
    event.kind === 'layout' ? event.layout?.name : knownNames.get(event.playlistId);

  const addEvent = () => {
    if (full || locked) return;
    const added = newEventDraft(crypto.randomUUID());
    if (!form.edit({ ...draft, events: [...draft.events, added] })) return;
    focusRequest.current = firstEventControl(added, draft.events.length, withLayouts);
    announce(addedEventAnnouncement(draft.events.length + 1));
  };

  const moveEventBy = (index: number, delta: -1 | 1) => {
    const event = draft.events[index];
    const events = moveEvent(draft.events, index, delta);
    if (event === undefined || events === draft.events) return;
    if (!form.edit({ ...draft, events })) return;
    // The same button of the same event, at its new place.
    focusRequest.current = `schedule-event-${String(index + delta)}-${delta < 0 ? 'up' : 'down'}`;
    announce(movedEventAnnouncement(index + 1, eventName(event), index + delta + 1, events.length));
  };

  const removeEvent = (index: number) => {
    const event = draft.events[index];
    if (event === undefined) return;
    const events = draft.events.filter((_, at) => at !== index);
    if (!form.edit({ ...draft, events })) return;
    const left = events.length;
    // The event that takes its place, else the one before it, else "Add event".
    focusRequest.current =
      left === 0
        ? 'schedule-add-event'
        : `schedule-event-${String(Math.min(index, left - 1))}-remove`;
    announce(removedEventAnnouncement(index + 1, eventName(event)));
  };

  const save = () => {
    if (readOnly || saving || !dirty) return;
    const result = validateScheduleDraft(draft);
    if (!result.ok) {
      setErrors(result.errors);
      form.dismissFailure();
      focusSummary();
      return;
    }
    setErrors(NO_SCHEDULE_ERRORS);
    form.submit(result.value);
  };

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (readOnly || saving) return;
    save();
  };

  return (
    <EditorPage
      drafts={[form, assign]}
      title={draft.name.trim() === '' ? saved.name : draft.name.trim()}
      back={SCHEDULES_BACK}
      status={
        readOnly ? undefined : (
          <span className="tx-schedule-editor-status" data-state={dirty ? 'unsaved' : 'saved'}>
            <Icon icon={dirty ? CircleDashed : CircleCheck} size={16} />
            <span role="status" data-testid="schedule-save-state" data-dirty={dirty}>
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
                    void navigate('/schedules');
                  }}
                  data-testid="schedule-cancel"
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  busy={saving}
                  aria-disabled={!dirty || undefined}
                  onClick={save}
                  data-testid="schedule-save"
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
                    data-testid="schedule-menu"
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
                  Delete schedule
                </MenuItem>
              </Menu>
            )}
          </>
        )
      }
    >
      <form
        ref={formRef}
        noValidate
        className="tx-schedule-editor"
        onSubmit={submit}
        aria-busy={saving || undefined}
        data-testid="schedule-editor"
      >
        <p
          className="tx-visually-hidden"
          aria-live="polite"
          data-testid="schedule-editor-announcer"
        >
          <span key={announcement.seq}>{announcement.text}</span>
        </p>
        {readOnly && <ReadOnlyNote>You can view this schedule. Editors make changes.</ReadOnlyNote>}
        <WriteErrorNotice
          failure={form.failure}
          {...documentWords('The changes were not saved', 'schedule')}
          onReload={() => {
            form.reloadCurrent(() => {
              setLoads((count) => count + 1);
            });
          }}
          onDismiss={form.dismissFailure}
        />
        {entries.length > 0 && (
          <div
            ref={summaryRef}
            tabIndex={-1}
            className="tx-schedule-editor-summary"
            data-testid="schedule-error-summary"
          >
            <Banner
              tone="danger"
              live="assertive"
              title={
                entries.length === 1
                  ? 'One field needs a change before saving'
                  : `${String(entries.length)} fields need a change before saving`
              }
            >
              <ul>
                {entries.map((entry) => (
                  <li key={entry.id}>
                    {entry.target === null ? (
                      entry.text
                    ) : (
                      <a
                        href={`#${entry.target}`}
                        onClick={(event) => {
                          event.preventDefault();
                          if (entry.target !== null) focusControl(entry.target);
                        }}
                      >
                        {entry.text}
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </Banner>
          </div>
        )}

        <ScheduleWeek
          calendar={calendar}
          draft={draft}
          playlistNames={knownNames}
          saving={saving}
        />

        <div className="tx-editor">
          <div className="tx-schedule-editor__side">
            <Card as="section" aria-labelledby={`${baseId}-details`}>
              <CardHeader id={`${baseId}-details`} title="Details" size="title" />
              <div className="tx-schedule-editor__fields">
                <Field label="Name" error={errors.name} required>
                  {(control) => (
                    <TextInput
                      {...control}
                      width="full"
                      value={draft.name}
                      maxLength={ABSOLUTE.maxNameLength}
                      autoComplete="off"
                      readOnly={locked}
                      data-testid="schedule-name"
                      onChange={(event) => {
                        changeField('name', { name: event.target.value });
                      }}
                    />
                  )}
                </Field>
                <Field
                  label="Description"
                  optional
                  error={errors.description}
                  hint="A note for your team. Screens never show it."
                >
                  {(control) => (
                    <Textarea
                      {...control}
                      rows={3}
                      value={draft.description}
                      maxLength={ABSOLUTE.maxDescriptionLength}
                      readOnly={locked}
                      data-testid="schedule-description"
                      onChange={(event) => {
                        changeField('description', { description: event.target.value });
                      }}
                    />
                  )}
                </Field>
                <Facts className="tx-schedule-editor-facts">
                  <Fact label="Screens" testId="schedule-fact-screens">
                    {assignedScreensLabel(saved.assignedDisplayCount)}
                  </Fact>
                  <Fact label="Created" time={saved.createdAt} />
                  <Fact label="Updated" time={saved.updatedAt} />
                </Facts>
                <AssignAndPush
                  kind="schedule"
                  item={saved}
                  dirty={dirty}
                  assign={assign}
                  keepsRoom
                  testId="schedule"
                />
              </div>
            </Card>

            <Card as="section" aria-labelledby={`${baseId}-default`}>
              <CardHeader id={`${baseId}-default`} title="Default playlist" size="title" />
              <Field
                label="Playlist"
                error={errors.defaultPlaylistId}
                // The advice is for whoever changes the playlist; read-only, only the fact stays.
                hint={guidanceText(SCHEDULE_DEFAULT_HINT, !readOnly)}
                required
              >
                {(control) => (
                  <PlaylistSelect
                    control={control}
                    value={draft.defaultPlaylistId}
                    playlists={options}
                    knownNames={knownNames}
                    disabled={locked}
                    testId="schedule-default-playlist"
                    openTestId="schedule-default-open"
                    onChange={(defaultPlaylistId) => {
                      changeField('defaultPlaylistId', { defaultPlaylistId });
                    }}
                  />
                )}
              </Field>
            </Card>
          </div>

          <Card
            as="section"
            id="schedule-events"
            tabIndex={-1}
            aria-labelledby={`${baseId}-events`}
          >
            <CardHeader id={`${baseId}-events`} title="Events" size="title" />
            <div className="tx-schedule-editor__help">
              {scheduleHelp(withDates, withLayouts).map((text, index) => (
                <p key={index}>{text}</p>
              ))}
            </div>
            {draft.events.length === 0 ? (
              <p className="tx-schedule-editor__none" data-testid="schedule-no-events">
                No events yet. The default playlist plays all the time.
              </p>
            ) : (
              <ol
                key={loads}
                className="tx-schedule-events"
                aria-label="Events, highest priority first"
              >
                {draft.events.map((event, index) => (
                  <ScheduleEventRow
                    key={event.key}
                    index={index}
                    count={draft.events.length}
                    event={event}
                    alwaysHidden={calendar.alwaysHidden.has(index)}
                    errors={errors.events.get(event.key)}
                    playlists={options}
                    knownNames={knownNames}
                    withDates={withDates}
                    withLayouts={withLayouts}
                    disabled={locked}
                    readOnly={readOnly}
                    onChange={(change, slot) => {
                      changeEvent(event.key, change, slot);
                    }}
                    onMove={(delta) => {
                      moveEventBy(index, delta);
                    }}
                    onRemove={() => {
                      removeEvent(index);
                    }}
                  />
                ))}
              </ol>
            )}
            {!readOnly && (
              <div className="tx-schedule-editor__add">
                <Button
                  icon={Plus}
                  aria-disabled={full || saving || undefined}
                  aria-describedby={full ? limitHintId : undefined}
                  onClick={addEvent}
                  data-testid="schedule-add-event"
                >
                  Add event
                </Button>
                {full && (
                  <p id={limitHintId} className="tx-field__hint">
                    A schedule holds at most {MAX_SCHEDULE_EVENTS} events. Remove one to add
                    another.
                  </p>
                )}
              </div>
            )}
          </Card>
        </div>
      </form>
      <AssignAndPushPicker
        kind="schedule"
        item={saved}
        assign={assign}
        testId="schedule-assign-picker"
      />
      <DeleteScheduleDialog
        schedule={deleting}
        onClose={() => {
          setDeleting(null);
        }}
        onDeleted={(schedule) => {
          form.release();
          void navigate('/schedules');
          toast.success(`${schedule.name} deleted`);
        }}
        rowFocus="opener"
        onReread={reread}
      />
    </EditorPage>
  );
}
