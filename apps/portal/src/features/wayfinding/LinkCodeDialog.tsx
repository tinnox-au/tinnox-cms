import { wayfindingRefKey, type WayfindingLinkDto } from '@tinnox/contracts';
import { wayfindingRouteAddress } from '@tinnox/domain';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useOpening } from '../../hooks/useOpening.ts';
import { guidanceText, LINK_ADDRESS_KEY } from '../../lib/guidance.ts';
import {
  noStartLabel,
  placeLabel,
  placeLabeller,
  shortHost,
  type PublicPlace,
} from '../../lib/wayfinding.ts';
import { useCan } from '../../session/AuthenticatedSession.tsx';
import { Copy, Printer } from '../../ui/icons.ts';
import { Banner, Button, Dialog, ErrorNotice, useToast } from '../../ui/index.ts';
import { LinkPlaceField } from './LinkPlaceField.tsx';
import { LinkQrCode } from './LinkQrCode.tsx';
import type { CheckedVersion } from './useCheckedVersion.ts';
import './wayfinding.css';

export interface LinkCodeDialogProps {
  /** The link whose code to show; null keeps the dialog closed. */
  readonly link: WayfindingLinkDto | null;
  /** The title visitors see, printed above the code. */
  readonly publicTitle: string;
  /**
   * The published version as the page read it: its places are what the address may lead to. With
   * none published, and for a reader who is not given the places, it is ready with null, and
   * no place is offered.
   */
  readonly published: CheckedVersion;
  readonly onClose: () => void;
}

const NO_PLACES: readonly PublicPlace[] = [];
const PLACE_GONE =
  'The place you chose is not on the version published now. Choose again, or leave it with none.';

/**
 * A link's address and its QR code, and the printable sheet (plan 6.2). The address holds the
 * link's token, so this dialog is the one place the portal shows it (plan 7.3, item 4): the list
 * shows labels only. The code is drawn in the browser and the sheet printed from it, so neither
 * the address nor the token goes to any other server.
 *
 * The address may lead to one place, and say where the visitor starts (CMS-210): the two are added
 * to its fragment by reference (docs/wayfinding-deep-links.md) and kept nowhere, so one link
 * serves every room.
 *
 * The sheet writes the map host under the code, in large type (threat T27): a visitor can check
 * where a code leads before trusting what it opens, and a sticker pasted over it shows another
 * host. It is printed from a copy kept out of view on screen (wayfinding.css hides the rest of
 * the page in print), so the print is the sheet alone, whatever the page around it.
 */
export function LinkCodeDialog({ link, publicTitle, published, onClose }: LinkCodeDialogProps) {
  const toast = useToast();
  const mayRevoke = useCan('map.link', 'remove');
  const [shown, setShown] = useState(link);
  if (link !== null && link !== shown) setShown(link);
  // Each opening starts with no place chosen.
  const opening = useOpening(link !== null);
  const [choice, setChoice] = useState({ opening, from: '', to: '' });
  const { from, to } = choice.opening === opening ? choice : { from: '', to: '' };
  // Only a place on offer counts, so that the address is always the one the pickers show.
  // While another version is read, and when it could not be, the places read before stay on offer:
  // the pickers never leave under the member's hand, and the address keeps what was chosen.
  const read = published.status === 'ready' ? (published.data?.preview.places ?? NO_PLACES) : null;
  const [held, setHeld] = useState(read ?? NO_PLACES);
  if (read !== null && read !== held) setHeld(read);
  const places = read ?? held;
  const destinations = places.filter((place) => place.kind !== 'kiosk');
  const start = places.find((place) => place.ref === from) ?? null;
  const destination = destinations.find((place) => place.ref === to) ?? null;
  const nameOf = placeLabeller(places);
  // The sheet names a place as visitors know it; where that fits two, the member is told which.
  const sameName = [...new Set([destination, start])].flatMap((place) =>
    place !== null && nameOf(place) !== placeLabel(place) ? [nameOf(place)] : [],
  );
  const startRef = shown?.startRef ?? null;
  const ownStart =
    startRef === null
      ? undefined
      : places.find((place) => wayfindingRefKey(place.ref) === wayfindingRefKey(startRef));
  const own = shown?.address ?? null;
  const address =
    start === null && destination === null
      ? own
      : wayfindingRouteAddress(own, start?.ref ?? null, destination?.ref ?? null, false);
  const host = address === null ? null : shortHost(address);
  // The sheet is in the document only while the dialog is open, so nothing else ever prints it.
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!printing) return undefined;
    const done = () => {
      setPrinting(false);
    };
    window.addEventListener('afterprint', done);
    window.print();
    return () => {
      window.removeEventListener('afterprint', done);
    };
  }, [printing]);

  const copy = () => {
    if (address === null) return;
    navigator.clipboard.writeText(address).then(
      () => toast.success('Address copied'),
      () => toast.warn('The address could not be copied. Select it and copy it instead.'),
    );
  };

  return (
    <Dialog
      open={link !== null}
      onClose={onClose}
      size="md"
      title={shown === null ? 'Link code' : `Code for ${shown.label}`}
      description="Print the sheet and put it where visitors start. Anyone who scans it can open the published map."
      testId="wayfinding-code-dialog"
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          {address !== null && (
            <Button
              variant="primary"
              icon={Printer}
              onClick={() => {
                setPrinting(true);
              }}
              data-testid="wayfinding-code-print"
            >
              Print sheet
            </Button>
          )}
        </>
      }
    >
      {address === null || host === null ? (
        <Banner tone="warn" title="This environment has no map address">
          <p>
            The link exists, but there is no public map host here to open it on, so it has no
            address or code yet. Ask TINNOX.
          </p>
        </Banner>
      ) : (
        <div className="tx-wf-code">
          {published.status === 'loading' && places.length === 0 && (
            <p className="tx-small tx-muted" role="status">
              Reading the map’s places…
            </p>
          )}
          {published.status === 'error' && (
            <ErrorNotice
              error={published.error}
              title={
                places.length === 0
                  ? 'The map’s places could not be read'
                  : 'The places could not be read again, so these are the ones read before'
              }
              onRetry={published.retry}
            />
          )}
          {places.length > 0 && (
            <div className="tx-wf-code__places">
              <p className="tx-small tx-muted">
                To lead visitors to one place, choose it here. The address, the code and the sheet
                change with it, ready for a calendar invitation, a booking or an e-mail. Nothing is
                saved: this one link serves every place.
              </p>
              <LinkPlaceField
                label="Goes to"
                hint={
                  to !== '' && destination === null
                    ? PLACE_GONE
                    : 'The map opens with the way to this place. If a later version hides or removes it, the address opens the map with no destination and does not say so.'
                }
                none="None: visitors choose"
                searchLabel="Search places to go to"
                places={destinations}
                nameOf={nameOf}
                value={destination?.ref ?? ''}
                onChange={(ref) => {
                  setChoice({ opening, from, to: ref });
                }}
                testId="wayfinding-code-to"
              />
              <LinkPlaceField
                label="Starts at"
                hint={
                  from !== '' && start === null
                    ? PLACE_GONE
                    : 'The way starts here. If a later version hides or removes it, the map opens as if none were chosen and does not say so.'
                }
                none={
                  ownStart === undefined
                    ? noStartLabel(places)
                    : `The link’s own: ${placeLabel(ownStart)}`
                }
                searchLabel="Search places to start at"
                places={places}
                nameOf={nameOf}
                value={start?.ref ?? ''}
                onChange={(ref) => {
                  setChoice({ opening, from: ref, to });
                }}
                testId="wayfinding-code-from"
              />
              {sameName.length > 0 && (
                <p className="tx-small" role="status" data-testid="wayfinding-code-same-name">
                  Another place has the same name on that level, and the sheet does not say which it
                  is. This one means {sameName.join(' and ')}: note it before you hang the sheet.
                </p>
              )}
            </div>
          )}
          <LinkQrCode address={address} size={224} testId="wayfinding-code-qr" />
          <p className="tx-wf-code__host" data-testid="wayfinding-code-host">
            {host}
          </p>
          {/* A code element takes no label: the address and its button are the named group. */}
          <div
            className="tx-wf-code__address"
            role="group"
            aria-labelledby="wayfinding-code-address-label"
          >
            <span className="tx-field__label" id="wayfinding-code-address-label">
              Address
            </span>
            <code className="tx-wf-code__url" data-testid="wayfinding-code-address">
              {address}
            </code>
            <Button size="sm" icon={Copy} onClick={copy} data-testid="wayfinding-code-copy">
              Copy address
            </Button>
          </div>
          <p className="tx-small tx-muted" data-testid="wayfinding-code-key">
            {address === own ? (
              <>
                The part after <span className="tx-code">#t=</span>
              </>
            ) : (
              <>
                The part between <span className="tx-code">#t=</span> and the next{' '}
                <span className="tx-code">&amp;</span>
              </>
            )}{' '}
            is the link’s key. {guidanceText(LINK_ADDRESS_KEY, mayRevoke)}
          </p>
        </div>
      )}
      {printing &&
        address !== null &&
        host !== null &&
        createPortal(
          <div className="tx-wf-sheet" aria-hidden="true" data-testid="wayfinding-print-sheet">
            <p className="tx-wf-sheet__title">{publicTitle}</p>
            <p className="tx-wf-sheet__lead">
              {destination === null
                ? 'Scan for the map and directions'
                : `Scan for the way to ${placeLabel(destination)}`}
              {start !== null && ` from ${placeLabel(start)}`}
            </p>
            <LinkQrCode address={address} className="tx-wf-sheet__qr" />
            <p className="tx-wf-sheet__host">{host}</p>
            <p className="tx-wf-sheet__note">
              The map opens on {host}. It never asks for a name, a password or a payment.
            </p>
          </div>,
          document.body,
        )}
    </Dialog>
  );
}
