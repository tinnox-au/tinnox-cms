import type { WayfindingMapDto, WayfindingVersionDto } from '@tinnox/contracts';
import type { CheckedWayfindingMap } from '@tinnox/domain';
import { useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useFileDrop } from '../../hooks/useFileDrop.ts';
import { useAtOpening, useOpening } from '../../hooks/useOpening.ts';
import {
  checkPickedFiles,
  filesTooLarge,
  findingsFromApi,
  hiddenLines,
  MAP_FILE_ACCEPT,
  previewLine,
  READ_FAILED_MESSAGE,
  TOO_LARGE_MESSAGE,
  type CheckedHere,
  type MapFileCheck,
  type MapFinding,
  type PublicPreview,
} from '../../lib/wayfinding.ts';
import { pathsWithoutReference } from '../../lib/wayfindingClosures.ts';
import type { WriteErrorWords } from '../../lib/writeFailure.ts';
import { Banner, Button, cx, Dialog, Field, useToast, WriteErrorNotice } from '../../ui/index.ts';
import { MapFindings } from './MapFindings.tsx';
import './wayfinding.css';

export interface ImportMapDialogProps {
  /** The map to import a version of; null keeps the dialog closed. */
  readonly map: WayfindingMapDto | null;
  readonly onClose: () => void;
  /**
   * After the server stored the draft; the dialog has closed. `checked` is what the browser's
   * check found, kept by the page for the publish's preview of what visitors will see.
   */
  readonly onImported: (version: WayfindingVersionDto, checked: CheckedHere) => void;
  /** Reads the versions again, after an import whose answer was lost (SCR-11). */
  readonly onReread: () => void;
}

/** What was picked and what the browser's checker said, with the server's refusal if any. */
interface ImportDraft {
  readonly picked: { readonly names: readonly string[]; readonly check: MapFileCheck } | null;
  /** The findings of the server's own check, when it refused what the browser passed. */
  readonly serverFaults: readonly MapFinding[];
}

/** What one press of Import sends, and what the page keeps of it once stored. */
interface ImportValue {
  readonly mapId: string;
  readonly checked: CheckedWayfindingMap;
  readonly preview: PublicPreview;
  readonly warnings: readonly MapFinding[];
}

const START: ImportDraft = { picked: null, serverFaults: [] };
const startDraft = (): ImportDraft => START;
const changed = (draft: ImportDraft) => draft.picked !== null;

const IMPORT_WORDS: WriteErrorWords = {
  refused: 'The map was not imported',
  unconfirmed: 'The import could not be confirmed',
  reread:
    'The versions are read again: look for a new draft there before you import the file again.',
};

/**
 * Imports a version of a map as a draft (`map.write`; plan 6.2). The person picks the map's file,
 * one format 2 file, or drags it onto the page while the dialog is open. The browser runs the checker first and lists its faults with where they are
 * and what to do; only with none is the checked document sent. The server checks it again, and
 * its refusal is listed the same way. Several files, or one file that is no whole map, are told
 * what a map's file is, and that the older kind in three files is imported no more.
 * Nothing is published here: visitors see a version only once an Admin or Owner publishes it.
 */
export function ImportMapDialog({ map, onClose, onImported, onReread }: ImportMapDialogProps) {
  const toast = useToast();
  const formId = useId();
  const open = map !== null;
  const subject = useOpening(open);
  // The opening whose pick is being read and checked: a large map takes a moment, before any save.
  const [readingIn, setReadingIn] = useState<string | null>(null);
  const reading = readingIn === subject;
  // Counts the picks: the file chosen last is the one shown and sent, whichever read ends last.
  const picks = useRef(0);
  // The map as it was when the dialog opened; it stays while the dialog fades out.
  const shown = useAtOpening(subject, map);
  const form = useDraftSave({
    name: null,
    saved: null,
    draftOf: startDraft,
    isDirty: changed,
    guard: 'pending',
    subject,
    save: ({ value }: Submitted<null, ImportDraft, ImportValue>) =>
      api.importWayfindingVersion(value.mapId, value.checked),
    onSaved: (version, { value }) => {
      onClose();
      onImported(version, { preview: value.preview, warnings: value.warnings });
      toast.success('Draft imported', {
        detail: 'Visitors do not see it until it is published.',
      });
    },
    onFailed: (reason, { draft }) => {
      if (!isApiRequestError(reason) || reason.code !== 'validation_failed') return;
      if (reason.details.length === 0) return;
      // The server's checker found what the browser's did not: its findings are the list.
      form.dismissFailure();
      form.edit({ ...draft, serverFaults: findingsFromApi(reason.details) });
    },
    reread: onReread,
  });
  const { picked, serverFaults } = form.draft;
  const check = picked?.check ?? null;
  // A path without a reference cannot be closed, and a later version cannot say it is the same one.
  const unnamedPaths =
    check?.ok === true
      ? check.checked.map.paths.features.filter(({ properties }) => properties.ref === null).length
      : 0;
  const ready = check?.ok === true && serverFaults.length === 0;

  const take = async (files: readonly File[]) => {
    if (!open || form.locked || files.length === 0) return;
    const names = files.map((file) => file.name);
    picks.current += 1;
    const mine = picks.current;
    const show = (check: MapFileCheck) => {
      if (picks.current !== mine) return;
      setReadingIn(null);
      form.edit({ picked: { names, check }, serverFaults: [] });
    };
    const refuse = (key: string, message: string) => {
      show({
        ok: false,
        faults: [{ key, where: 'The files', feature: null, message, code: null }],
        warnings: [],
      });
    };
    if (filesTooLarge(files.map((file) => file.size))) {
      refuse('size', TOO_LARGE_MESSAGE);
      return;
    }
    setReadingIn(subject);
    try {
      const texts = await Promise.all(
        files.map(async (file) => ({ name: file.name, text: await file.text() })),
      );
      show(checkPickedFiles(texts));
    } catch {
      refuse('read', READ_FAILED_MESSAGE);
    }
  };
  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    // Every pick empties the picker, so the same file, once changed, can be chosen again (a
    // browser sends no change event for a file it still holds). The names are shown below.
    event.target.value = '';
    void take(files);
  };
  // Mounted while the dialog is closed too: a file dropped on the page then is ignored, where the
  // browser would leave the portal to open it.
  const dragging = useFileDrop((files) => void take(files)) && !form.locked;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form.locked || shown === null || check === null || !check.ok) return;
    form.submit({
      mapId: shown.id,
      checked: check.checked,
      preview: check.preview,
      warnings: check.warnings,
    });
  };

  const faults = serverFaults.length > 0 ? serverFaults : check?.ok === false ? check.faults : [];
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={shown === null ? 'Import map file' : `Import a version of ${shown.name}`}
      description="The file is checked here first. Nothing is shown to visitors until a version is published."
      drafts={[form]}
      testId="wayfinding-import-dialog"
      footer={
        <>
          <Button onClick={onClose} aria-disabled={form.pending || undefined}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            busy={form.pending}
            aria-disabled={!ready || reading || undefined}
            data-testid="wayfinding-import-submit"
          >
            Import draft
          </Button>
        </>
      }
    >
      <form id={formId} className="tx-stack" noValidate onSubmit={submit}>
        <WriteErrorNotice failure={form.failure} {...IMPORT_WORDS} />
        <Field label="Map file" hint="A format 2 map is one .json or .geojson file.">
          {(control) => (
            <div className={cx('tx-wf-drop', dragging && 'is-dragging')}>
              <input
                {...control}
                // The emptied picker says "No file chosen": the line below says which it took.
                aria-describedby={
                  picked === null || reading
                    ? control['aria-describedby']
                    : `${control['aria-describedby'] ?? ''} ${formId}-files`.trim()
                }
                type="file"
                multiple
                accept={MAP_FILE_ACCEPT}
                className="tx-wf-file"
                disabled={form.locked}
                data-testid="wayfinding-import-file"
                onChange={pick}
              />
              <p>{dragging ? 'Drop the file to check it' : 'or drag it onto this window'}</p>
            </div>
          )}
        </Field>
        <div aria-live="polite" className="tx-stack" data-testid="wayfinding-import-result">
          {reading && <p className="tx-muted">Checking the map…</p>}
          {!reading && picked !== null && (
            <p
              className="tx-muted tx-wf-list__file"
              id={`${formId}-files`}
              data-testid="wayfinding-import-files"
            >
              Last chosen: {picked.names.join(', ')}
            </p>
          )}
          {!reading && picked !== null && faults.length > 0 && (
            <Banner
              tone="danger"
              title={
                serverFaults.length > 0
                  ? 'The server’s check refused this map'
                  : 'Fix these faults in the map, then choose its file again'
              }
            >
              <p>
                Each fault names the layer and the feature to open in your mapping tool, and what to
                change.
              </p>
            </Banner>
          )}
          {!reading && check?.ok === true && serverFaults.length === 0 && (
            <Banner tone="ok" title="The map passed the check">
              <p data-testid="wayfinding-import-summary">
                Visitors would see {previewLine(check.preview)}.
                {hiddenLines(check.preview).length > 0 && ' Some features are hidden from them.'}
              </p>
              {unnamedPaths > 0 && <p>{pathsWithoutReference(unnamedPaths)}</p>}
            </Banner>
          )}
        </div>
        {!reading && (
          <>
            <MapFindings
              findings={faults}
              label="Faults to fix"
              tone="fault"
              testId="wayfinding-import-faults"
            />
            <MapFindings
              findings={check?.warnings ?? []}
              label="Warnings"
              tone="warning"
              testId="wayfinding-import-warnings"
            />
          </>
        )}
      </form>
    </Dialog>
  );
}
