import { WAYFINDING_V2_CATEGORIES, type WayfindingCategoryV2 } from '@tinnox/contracts';

// What the page draws and says for each category of the map format. The format carries the
// category only (packages/contracts/src/wayfinding-v2.ts); the colours and the words are here,
// in ONE place, so the map's fills and the panel's swatches cannot differ.
//
// `fill` is the area's colour and the swatch's; `ink` is the colour of text and of a logo's
// initials on that fill, chosen for a contrast of 4.5:1 or more against it (held by
// categories.test.ts). A `major` is drawn as a dark block in both palettes.

export interface CategoryColours {
  readonly fill: string;
  readonly ink: string;
}

export const CATEGORY_COLOURS: Readonly<
  Record<'light' | 'dark', Readonly<Record<WayfindingCategoryV2, CategoryColours>>>
> = {
  light: {
    fashion: { fill: '#cdbff0', ink: '#2a1d5c' },
    food: { fill: '#f7c58a', ink: '#5a2c05' },
    health: { fill: '#a8dcd3', ink: '#0b3d36' },
    services: { fill: '#b9cfe8', ink: '#16335a' },
    leisure: { fill: '#f4b8cf', ink: '#5e1034' },
    home: { fill: '#e6d7a8', ink: '#463a0b' },
    technology: { fill: '#b7e0f2', ink: '#0d3a4f' },
    groceries: { fill: '#c5e3b1', ink: '#1f4410' },
    major: { fill: '#343947', ink: '#ffffff' },
  },
  dark: {
    fashion: { fill: '#4a3d85', ink: '#efeaff' },
    food: { fill: '#7a4a14', ink: '#ffeedb' },
    health: { fill: '#1f5c53', ink: '#e2fbf6' },
    services: { fill: '#2f4d78', ink: '#e6f0ff' },
    leisure: { fill: '#7a2b4c', ink: '#ffe8f1' },
    home: { fill: '#5e5220', ink: '#fbf3d2' },
    technology: { fill: '#1f566e', ink: '#e0f5ff' },
    groceries: { fill: '#34592a', ink: '#eaf9e1' },
    major: { fill: '#0f1218', ink: '#ffffff' },
  },
};

/** The words for each category, in English: the only language the page has yet. */
export const CATEGORY_NAMES: Readonly<Record<WayfindingCategoryV2, string>> = {
  fashion: 'Fashion',
  food: 'Food and drink',
  health: 'Health and beauty',
  services: 'Services',
  leisure: 'Leisure and kids',
  home: 'Home',
  technology: 'Technology',
  groceries: 'Groceries',
  major: 'Department stores and supermarkets',
};

/** The categories, in the order a list of them is shown. */
export const CATEGORY_ORDER: readonly WayfindingCategoryV2[] = WAYFINDING_V2_CATEGORIES;
