// The image features a release may say it needs (docs/linux-player-update-design.md, section 17).
// A device has no vocabulary: its supervisor compares the names in a release's `imageFeatures`
// with the names its image lists, and skips a release that needs one the image lacks. So a typo
// in a name would make every device skip the release. The known names are this one list: `build`
// and `sign` refuse a name that is not on it, and so does the image build's check of the image's
// own list (image-check.ts), which bundles this file. The form of a name and the limits are the
// supervisor's (apps/player-supervisor/src/update/image-features.ts).
//
// This file loads nothing but that module, so the image check stays one file of Node's built-ins.
import {
  IMAGE_FEATURE_NAME_MAX,
  isImageFeatureName,
  MAX_IMAGE_FEATURES,
} from '@tinnox/player-supervisor/update/image-features';

/**
 * Every feature name a release may need and an image may list, sorted by byte value, each with
 * what it means (section 17.3). A feature's later version is a new name, added here with the image
 * batch that brings it; a name is never removed while an image in the field lists it.
 *
 * `reserved`: the name is kept for a feature no image has yet, so every device skips a release
 * that needs it. `build` refuses such a name unless it is told to allow it
 * (--allow-reserved-feature, for a test of the skip); `sign`, `publish` and the image check take
 * it as any known name. The image batch that brings the feature sets the flag to false.
 *
 * `imageOnly`: the name is one an image lists and a release never needs (the two web features of
 * CMS-18, docs/portal-v2/stage-c-web-pages.md 3.5, and touch, CMS-118): a release that named one would be skipped
 * whole by every device on an older image, so the player asks its supervisor per item instead.
 * The image check takes such a name in the image's own list; `build`, `sign` and `publish`
 * refuse it in a release's needs, whatever option is given.
 */
export const KNOWN_IMAGE_FEATURES = [
  {
    name: 'chromium-unthrottled-1',
    reserved: true,
    imageOnly: false,
    means: 'Chromium is started with the flags of board card CMS-81 (reserved: no image has it)',
  },
  {
    name: 'display-mode-1',
    reserved: true,
    imageOnly: false,
    means:
      'the kiosk applies the setup key TINNOX_DISPLAY_MODE at each start (CMS-89, DEC-46; reserved: no image has it)',
  },
  {
    name: 'fetcher-1',
    reserved: false,
    imageOnly: false,
    means:
      'the image has the fetcher, protocol 1, and its unit hands the supervisor the socket (section 15)',
  },
  {
    name: 'touch-1',
    reserved: false,
    imageOnly: true,
    means:
      'the image is a touch kiosk: the lockdown a page that takes touches needs, and no web pages in a window or a frame (CMS-118, docs/wayfinding-kiosk-design.md 13.2 to 13.4; never a release need)',
  },
  {
    name: 'web-frame-1',
    reserved: false,
    imageOnly: true,
    means:
      'the image lets the kiosk browser show a web page in a frame: the firewall chain of the kiosk user, no sound, no capture or device prompts, the kiosk lockdown and https on its address allowlist (CMS-18; never a release need)',
  },
  {
    name: 'web-window-1',
    reserved: false,
    imageOnly: true,
    means:
      'the image has the web window: the user tinnox-web, its unit, launcher and policy, the request service and lease of root, the restricted compositor socket and its firewall chain (CMS-18; never a release need)',
  },
] as const;

const KNOWN_NAMES: ReadonlySet<string> = new Set(KNOWN_IMAGE_FEATURES.map(({ name }) => name));
const RESERVED_NAMES: ReadonlySet<string> = new Set(
  KNOWN_IMAGE_FEATURES.filter(({ reserved }) => reserved).map(({ name }) => name),
);
const IMAGE_ONLY_NAMES: ReadonlySet<string> = new Set(
  KNOWN_IMAGE_FEATURES.filter(({ imageOnly }) => imageOnly).map(({ name }) => name),
);

/** True for a name of KNOWN_IMAGE_FEATURES. */
export const isKnownImageFeature = (name: string): boolean => KNOWN_NAMES.has(name);

/** True for a known name that an image lists and a release may never need. */
export const isImageOnlyFeature = (name: string): boolean => IMAGE_ONLY_NAMES.has(name);

/** True for a known name that is reserved: no image has the feature yet. */
export const isReservedImageFeature = (name: string): boolean => RESERVED_NAMES.has(name);

/** The option of `build` that lets a release need a reserved name. */
export const ALLOW_RESERVED_OPTION = 'allow-reserved-feature';

/** A name as a message shows it: quoted, and cut when it is far too long to be one. */
const shown = (name: string): string =>
  JSON.stringify(name.length > 64 ? `${name.slice(0, 64)}...` : name);

/** What a message says of a name that is not on the list. */
export const unknownFeature = (name: string): string =>
  `${shown(name)} is not a known image feature (known: ${[...KNOWN_NAMES].join(', ')}; scripts/player-release/features.ts)`;

/**
 * Why `build` may not make a release that needs `names`, for a reserved name among them; null
 * when none is reserved. Asked after needsProblem, and not at all when the name was allowed.
 */
export function reservedProblem(names: readonly string[]): string | null {
  const reserved = names.find(isReservedImageFeature);
  return reserved === undefined
    ? null
    : `${shown(reserved)} is a reserved image feature: no image has it yet, so every device would skip this release. Give --${ALLOW_RESERVED_OPTION} only to build a release for a test of the skip`;
}

/**
 * Names in the order line 2 and the image's file hold them: by byte value. A feature name is
 * ASCII, so the order of its UTF-16 units is the order of its bytes.
 */
export const sortedFeatures = (names: readonly string[]): string[] =>
  [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** True when two lists hold the same names in the same order. */
export const sameFeatures = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((name, index) => name === b[index]);

/**
 * Why a release may not need `names`, as one sentence; null when it may. Refused: more than the
 * format's 16, a name that is not a feature name, a name that is not known, a name only an image
 * lists, a name twice. The order is not judged here.
 */
export function needsProblem(names: readonly string[]): string | null {
  if (names.length > MAX_IMAGE_FEATURES) {
    return `${names.length} image features are named; a release names at most ${MAX_IMAGE_FEATURES}`;
  }
  const seen = new Set<string>();
  for (const name of names) {
    if (!isImageFeatureName(name)) {
      return `${shown(name)} is not an image feature name: lower-case letters, digits and hyphens, ending in a hyphen and a version number, at most ${IMAGE_FEATURE_NAME_MAX} characters`;
    }
    if (!isKnownImageFeature(name)) return unknownFeature(name);
    if (isImageOnlyFeature(name)) {
      return `${shown(name)} is a feature an image lists and a release never needs: a device on an older image would skip the whole release (DEC-47), so the player asks its supervisor per item instead`;
    }
    if (seen.has(name)) return `the image feature ${shown(name)} is named twice`;
    seen.add(name);
  }
  return null;
}

/** The `imageFeatures` of a manifest as the tool writes it, or why it is not that. */
export type DeclaredNeeds =
  | { readonly ok: true; readonly names: readonly string[] }
  | { readonly ok: false; readonly problem: string };

/**
 * Reads the `imageFeatures` field of a manifest about to be signed or published, held to what the
 * builder writes (section 17.8): a list that is not empty, of known feature names, none twice,
 * sorted by byte value. `value` is the field as `JSON.parse` gave it, for a manifest that has it.
 */
export function declaredNeeds(value: unknown): DeclaredNeeds {
  const refuse = (problem: string): DeclaredNeeds => ({ ok: false, problem });
  if (!Array.isArray(value)) return refuse('imageFeatures is not a list');
  if (value.length === 0) {
    return refuse('imageFeatures is an empty list; a release that needs nothing has no such field');
  }
  const names: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') return refuse('imageFeatures holds an entry that is not a name');
    names.push(entry);
  }
  const problem = needsProblem(names);
  if (problem !== null) return refuse(problem);
  if (!sameFeatures(names, sortedFeatures(names))) {
    return refuse('imageFeatures is not sorted by byte value');
  }
  return { ok: true, names };
}
