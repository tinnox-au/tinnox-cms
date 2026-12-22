/**
 * Directory settings for the two client boards of docs/portal-v2/directory-app-plan.md section 2,
 * and a list too long for one page, with invented tenants. Shared by the renderer's component
 * tests and, later, the portal editor's.
 */
import type { DirectorySettings } from '@tinnox/contracts';

const STYLE = {
  textColour: '#ffffff',
  backgroundColour: '#102030',
  titleBarColour: '#c8a04b',
  titleTextColour: '#000000',
  headerRowColour: '#405060',
  headerTextColour: '#f0f0f0',
  rowStripeColour: '#203040',
  sort: 'a-z',
  textSize: 'auto',
  pageSeconds: 10,
} as const;

/** 25 tenants A to G, in order, for example (a). */
const A_TO_G = [
  'Acme Legal',
  'Ainsley & Hart Solicitors',
  'Alder Dental',
  'Ash Tree Cafe',
  'Aurora Podiatry',
  'Banksia Accounting',
  'Birch & Partners Accountants',
  'Bluebell Early Learning',
  'Bracken Surveyors',
  'Cedar Dental',
  'Cobalt Software',
  'Coral Travel',
  'Cypress Insurance Brokers',
  'Delta Architects',
  'Dune Consulting',
  'Echo Media',
  'Elm Street Recruitment',
  'Fern Physiotherapy',
  'Fig Tree Florist',
  'Flint Engineering',
  'Garnet Wealth Advisers',
  'Gecko Design Studio',
  'Ginger Optometry',
  'Granite Capital',
  'Gum Leaf Migration Agents',
];

/** The first of example (a)'s two sections: arrow, level, tenant, 25 tenants in 26 fixed slots. */
export const SQUARE_A_TO_G: DirectorySettings = {
  ...STYLE,
  title: '',
  columns: [
    { kind: 'arrow', header: '' },
    { kind: 'text', header: 'LVL' },
    { kind: 'text', header: 'TENANTS - A to G' },
  ],
  rows: A_TO_G.map((name, i) => [i % 3 === 0 ? 'right' : 'left', String((i % 12) + 1), name]),
  rowSlots: 26,
};

/** 21 tenants for example (b). */
const A_TO_Z = [
  'Acme Legal',
  'Birch & Partners Accountants',
  'Cedar Dental',
  'Delta Architects',
  'Echo Media',
  'Fern Physiotherapy',
  'Granite Capital',
  'Harbour Insurance Brokers',
  'Iris Optometry',
  'Juniper Consulting',
  'Kestrel Engineering',
  'Laurel Family Law',
  'Maple Recruitment',
  'Nimbus Software',
  'Oak Financial Planning',
  'Pine Psychology',
  'Quartz Design Studio',
  'Rowan Migration Agents',
  'Sage Pathology',
  'Thistle Travel',
  'Umber Property Group',
];

/** Example (b), the portrait board: level and tenant, 21 tenants in 26 fixed slots. */
export const CARLOW_HOUSE: DirectorySettings = {
  ...STYLE,
  title: 'CARLOW HOUSE | 289 FLINDERS LANE',
  columns: [
    { kind: 'text', header: 'LVL' },
    { kind: 'text', header: 'TENANTS - A to Z' },
  ],
  rows: A_TO_Z.map((name, i) => [String((i % 12) + 1), name]),
  rowSlots: 26,
};

/** 80 tenants with automatic slots: at 1080 x 1920 it pages. */
export const LONG_LIST: DirectorySettings = {
  ...CARLOW_HOUSE,
  title: 'MERIDIAN TOWER',
  rows: Array.from({ length: 80 }, (_, i) => [String((i % 40) + 1), `Tenant ${String(i + 1)} Pty`]),
  rowSlots: 'auto',
};
