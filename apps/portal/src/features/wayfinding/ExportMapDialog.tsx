import type { WayfindingMapDto, WayfindingVersionDto } from '@tinnox/contracts';
import { IMDF_VENUE_CATEGORIES } from '@tinnox/domain';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { api } from '../../api/index.ts';
import { formatTimestamp } from '../../lib/format.ts';
import { saveFile } from '../../lib/saveFile.ts';
import {
  EMPTY_VENUE,
  exportFileName,
  geojsonFile,
  imdfFile,
  VENUE_CATEGORY_LABELS,
  venueErrors,
  type ExportKind,
  type VenueDraft,
  type VenueErrors,
} from '../../lib/wayfindingExport.ts';
import { storedMap } from '../../lib/wayfindingHistory.ts';
import { Download } from '../../ui/icons.ts';
import {
  Banner,
  Button,
  Dialog,
  ErrorNotice,
  Field,
  Segmented,
  Select,
  TextInput,
} from '../../ui/index.ts';
import { focusFirstInvalid } from './WayfindingAppFields.tsx';
import './wayfinding.css';

export interface ExportMapDialogProps {
  readonly map: WayfindingMapDto;
  /** The version to download; null keeps the dialog closed. */
  readonly version: WayfindingVersionDto | null;
  readonly onClose: () => void;
}

const KINDS = [
  { value: 'geojson', label: 'GeoJSON' },
  { value: 'imdf', label: 'IMDF' },
] as const;

const KIND_WORDS: { readonly [K in ExportKind]: string } = {
  geojson:
    'The whole map in one file that other map tools can open. Each feature says in its property “layer” what it is. Import the file here again to get the same map.',
  imdf: 'A ZIP file for other indoor map tools. It cannot be imported here. IMDF has no paths and no word for some places and doors, so those are left out. Keep the GeoJSON file as your full copy.',
};

/** The text fields of the venue, in the order asked. */
const VENUE_FIELDS: readonly {
  readonly id: 'address' | 'locality' | 'province' | 'postalCode' | 'country';
  readonly label: string;
  readonly hint?: string;
  readonly optional?: true;
}[] = [
  { id: 'address', label: 'Street address' },
  { id: 'locality', label: 'Town or suburb' },
  { id: 'province', label: 'State', hint: 'With its country: AU-SA, AU-NSW.', optional: true },
  { id: 'postalCode', label: 'Postcode', optional: true },
  { id: 'country', label: 'Country', hint: 'Two letters: AU.' },
];

type Outcome =
  | { readonly status: 'idle' | 'reading' }
  | { readonly status: 'failed'; readonly error: unknown }
  | { readonly status: 'saved'; readonly file: string; readonly leftOut: readonly string[] };

const IDLE: Outcome = { status: 'idle' };

/**
 * Downloads a version as a file (plan 9, step 5.4), made in the browser from the stored document,
 * which holds hidden features: so for `map.write`, and the dialog says it. What is typed for IMDF
 * goes into the file only, never to the server.
 */
export function ExportMapDialog({ map, version, onClose }: ExportMapDialogProps) {
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const [shown, setShown] = useState(version);
  if (version !== null && version !== shown) setShown(version);
  const [kind, setKind] = useState<ExportKind>('geojson');
  const [venue, setVenue] = useState<VenueDraft>(EMPTY_VENUE);
  const [errors, setErrors] = useState<VenueErrors>({});
  const [outcome, setOutcome] = useState<Outcome>(IDLE);
  const reading = useRef<AbortController | null>(null);
  useEffect(() => () => reading.current?.abort(), []);
  // The IMDF fields fill the dialog: what came of the download is brought into view under them.
  const result = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (outcome.status === 'saved' || outcome.status === 'failed') {
      result.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [outcome]);

  const close = () => {
    reading.current?.abort();
    setOutcome(IDLE);
    setErrors({});
    onClose();
  };

  const download = async (from: WayfindingVersionDto) => {
    const controller = new AbortController();
    reading.current = controller;
    setOutcome({ status: 'reading' });
    let next: Outcome;
    try {
      const document = await api.getWayfindingVersionDocument(map.id, from.id, controller.signal);
      if (controller.signal.aborted) return;
      const stored = storedMap(document);
      const name = exportFileName(from, kind);
      if (kind === 'geojson') {
        saveFile(name, new Blob([geojsonFile(stored)], { type: 'application/geo+json' }));
        next = { status: 'saved', file: name, leftOut: [] };
      } else {
        const { zip, leftOut } = imdfFile(stored, venue, {
          mapId: map.id,
          title: map.publicTitle,
          created: new Date().toISOString(),
        });
        saveFile(name, new Blob([zip], { type: 'application/zip' }));
        next = { status: 'saved', file: name, leftOut };
      }
    } catch (error) {
      next = { status: 'failed', error };
    }
    if (!controller.signal.aborted) setOutcome(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (shown === null || outcome.status === 'reading') return;
    const problems = kind === 'imdf' ? venueErrors(venue) : {};
    setErrors(problems);
    if (Object.keys(problems).length > 0) {
      setOutcome(IDLE);
      focusFirstInvalid(form.current);
      return;
    }
    void download(shown);
  };

  const edit = (change: Partial<VenueDraft>) => {
    // A file on its way holds the text of before: it is dropped, and Download asks again.
    reading.current?.abort();
    setVenue({ ...venue, ...change });
    setOutcome(IDLE);
  };

  return (
    <Dialog
      open={version !== null}
      onClose={close}
      size="md"
      title="Download this version"
      description={
        shown === null ? undefined : `The version imported ${formatTimestamp(shown.importedAt)}.`
      }
      testId="wayfinding-export-dialog"
      footer={
        <>
          <Button onClick={close} data-testid="wayfinding-export-close">
            Close
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            icon={Download}
            busy={outcome.status === 'reading'}
            data-testid="wayfinding-export-submit"
          >
            Download
          </Button>
        </>
      }
    >
      <form id={formId} ref={form} className="tx-stack" noValidate onSubmit={submit}>
        <Banner tone="warn">
          <p data-testid="wayfinding-export-hidden">
            {kind === 'imdf'
              ? 'The file holds the hidden places of this version too.'
              : 'The file holds everything of this version, the hidden places and paths too.'}{' '}
            Give it only to people who may see them.
          </p>
        </Banner>
        <Segmented<ExportKind>
          label="Kind of file"
          options={KINDS}
          value={kind}
          disabled={outcome.status === 'reading'}
          onChange={(next) => {
            setKind(next);
            setErrors({});
            setOutcome(IDLE);
          }}
        />
        <p>{KIND_WORDS[kind]}</p>
        {kind === 'imdf' && (
          <>
            <p className="tx-small tx-muted">
              IMDF asks what the venue is and where. This goes into the file only and is not kept
              here.
            </p>
            <Field label="Kind of venue" error={errors.category} required>
              {(control) => (
                <Select
                  {...control}
                  value={venue.category}
                  data-testid="wayfinding-export-category"
                  onChange={(event) => {
                    edit({ category: event.target.value });
                  }}
                >
                  <option value="">Choose one</option>
                  {IMDF_VENUE_CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {VENUE_CATEGORY_LABELS[category]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {VENUE_FIELDS.map(({ id, label, hint, optional }) => (
              <Field
                key={id}
                label={label}
                hint={hint}
                error={errors[id]}
                {...(optional === true ? { optional } : { required: true })}
              >
                {(control) => (
                  <TextInput
                    {...control}
                    value={venue[id]}
                    width="full"
                    maxLength={200}
                    autoComplete="off"
                    data-testid={`wayfinding-export-${id}`}
                    onChange={(event) => {
                      edit({ [id]: event.target.value });
                    }}
                  />
                )}
              </Field>
            ))}
          </>
        )}
        <div ref={result}>
          {outcome.status === 'failed' && (
            <ErrorNotice error={outcome.error} title="The map could not be downloaded" />
          )}
          <div role="status">
            {outcome.status === 'saved' && (
              <>
                <p data-testid="wayfinding-export-done">
                  Your browser is saving <span className="tx-code">{outcome.file}</span>.
                </p>
                {outcome.leftOut.length > 0 && (
                  <>
                    <p>Left out, because IMDF cannot hold them:</p>
                    <ul className="tx-wf-changes" data-testid="wayfinding-export-left-out">
                      {outcome.leftOut.map((line, index) => (
                        <li key={index}>{line}</li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </form>
    </Dialog>
  );
}
