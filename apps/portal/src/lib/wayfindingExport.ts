/**
 * The files a version of a map is downloaded as (CMS-155; docs/wayfinding-plan.md sections 5.5
 * and 9, step 5.4): the whole map as GeoJSON, and IMDF for other indoor map tools.
 * Pure functions, no DOM; the browser makes the file from the document it read, and no server
 * sees one.
 *
 * Both hold the hidden features too: they are the organisation's own copy, for `map.write`.
 */
import {
  wayfindingLabelSchema,
  type WayfindingMapV2,
  type WayfindingVersionDto,
} from '@tinnox/contracts';
import { exportImdf, IMDF_VENUE_CATEGORIES } from '@tinnox/domain';
import { LAYER_LABELS } from './wayfinding.ts';
import { toGeojson } from './wayfindingGeojson.ts';
import { storedZip } from './zip.ts';

export type ExportKind = 'geojson' | 'imdf';

/** What a person reads for IMDF's kinds of venue, in the order offered. */
export const VENUE_CATEGORY_LABELS: {
  readonly [C in (typeof IMDF_VENUE_CATEGORIES)[number]]: string;
} = {
  airport: 'Airport',
  'airport.intl': 'Airport, international',
  aquarium: 'Aquarium',
  businesscampus: 'Business campus',
  casino: 'Casino',
  communitycenter: 'Community centre',
  conventioncenter: 'Convention centre',
  governmentfacility: 'Government building',
  healthcarefacility: 'Hospital or health centre',
  hotel: 'Hotel',
  museum: 'Museum',
  parkingfacility: 'Car park',
  resort: 'Resort',
  retailstore: 'Shop',
  shoppingcenter: 'Shopping centre',
  stadium: 'Stadium',
  stripmall: 'Row of shops',
  theater: 'Theatre',
  themepark: 'Theme park',
  trainstation: 'Train station',
  transitstation: 'Bus, tram or ferry station',
  university: 'University, TAFE or college',
};

/** What IMDF asks of a venue and a map does not hold, as typed. */
export interface VenueDraft {
  readonly category: string;
  readonly address: string;
  readonly locality: string;
  readonly country: string;
  readonly province: string;
  readonly postalCode: string;
}

export type VenueErrors = { readonly [K in keyof VenueDraft]?: string };

export const EMPTY_VENUE: VenueDraft = {
  category: '',
  address: '',
  locality: '',
  country: 'AU',
  province: '',
  postalCode: '',
};

const code = (typed: string): string => typed.trim().toUpperCase();

/** The rule `exportImdf` holds an address to: one line, with a character a person can see. */
const AddressLine = wayfindingLabelSchema(200, 'address');

/** What is wrong with each field; empty when a file can be made from them. */
export function venueErrors(draft: VenueDraft): VenueErrors {
  const errors: { -readonly [K in keyof VenueDraft]?: string } = {};
  if (!(IMDF_VENUE_CATEGORIES as readonly string[]).includes(draft.category)) {
    errors.category = 'Choose the kind of venue.';
  }
  const line = (field: 'address' | 'locality' | 'postalCode', what: string, empty?: string) => {
    const typed = draft[field].trim();
    if (typed === '') {
      if (empty !== undefined) errors[field] = empty;
    } else if (!AddressLine.safeParse(typed).success) {
      errors[field] = `${what} must be one line of readable text, at most 200 characters.`;
    }
  };
  line('address', 'The address', 'Enter the street address.');
  line('locality', 'The town or suburb', 'Enter the town or suburb.');
  line('postalCode', 'The postcode');
  const country = code(draft.country);
  if (!/^[A-Z]{2}$/.test(country)) {
    errors.country = 'Enter the two letters of the country, such as AU.';
  }
  const province = code(draft.province);
  if (
    province !== '' &&
    !(/^[A-Z]{2}-[A-Z0-9]{1,3}$/.test(province) && province.startsWith(`${country}-`))
  ) {
    errors.province = 'Enter the state with its country, such as AU-SA, or leave it empty.';
  }
  return errors;
}

/** The whole map as one GeoJSON file: importing it again gives the same document. */
export function geojsonFile(map: WayfindingMapV2): string {
  return JSON.stringify(toGeojson(map));
}

/** An IMDF archive, and what it could not hold: "Paths: 12", by layer. */
export interface ImdfFile {
  readonly zip: Uint8Array<ArrayBuffer>;
  readonly leftOut: readonly string[];
}

/** The map as an IMDF archive. `venue` has passed `venueErrors`. */
export function imdfFile(
  map: WayfindingMapV2,
  venue: VenueDraft,
  options: {
    /** Ids made for features stay the same from one export of a map to the next. */
    readonly mapId: string;
    readonly title: string;
    readonly created: string;
  },
): ImdfFile {
  const optional = (typed: string): string | null => (typed === '' ? null : typed);
  const made = exportImdf(map, {
    includeHidden: true,
    idSeed: options.mapId,
    created: options.created,
    language: 'en-AU',
    venue: {
      name: options.title,
      category: venue.category,
      address: {
        address: venue.address.trim(),
        locality: venue.locality.trim(),
        country: code(venue.country),
        province: optional(code(venue.province)),
        postalCode: optional(venue.postalCode.trim()),
      },
    },
  });
  // Only an export without the hidden features can be refused, and this one holds them.
  if (!made.ok) throw new Error(made.reason);
  const encoder = new TextEncoder();
  const zip = storedZip([
    { name: 'manifest.json', data: encoder.encode(JSON.stringify(made.manifest)) },
    ...[...made.files]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([type, features]) => ({
        name: `${type}.geojson`,
        data: encoder.encode(JSON.stringify(features)),
      })),
  ]);
  const leftOut = (['places', 'paths', 'connectors'] as const).flatMap((layer) => {
    const count = made.leftOut.filter((item) => item.layer === layer).length;
    return count === 0 ? [] : [`${LAYER_LABELS[layer]}: ${String(count)}`];
  });
  return { zip, leftOut };
}

/**
 * The name the file is saved under: the day of the import (UTC) and the start of the version's
 * id, never the map's name or title, which could hold characters a file system or a browser
 * reads otherwise.
 */
export function exportFileName(version: WayfindingVersionDto, kind: ExportKind): string {
  const stem = `wayfinding-map-${version.importedAt.slice(0, 10)}-${version.id.slice(0, 8)}`;
  return kind === 'geojson' ? `${stem}.geojson` : `${stem}-imdf.zip`;
}
