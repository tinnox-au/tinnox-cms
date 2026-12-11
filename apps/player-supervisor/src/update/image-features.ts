// Image features (docs/linux-player-update-design.md, section 17): what a release needs of the
// image, and what this device's image has. A release lists its needs in a top-level field of its
// signed manifest, `"imageFeatures": ["fetcher-1"]`; the image lists what it has in the file
// `image-features` beside its trust directory. The decide step (download.ts) skips a release that
// needs a name the image lacks, before anything of it is fetched or asked for.
//
// This module has no vocabulary: it compares strings. A name it has never heard of is a name the
// image lacks, so a feature invented later is skipped correctly by a supervisor built today. The
// known names are the release tool's (scripts/player-release/features.ts).
//
// It is not frozen: the launcher never loads it, and the frozen reader (release.ts) drops the
// field, as every launcher in the field does. So the field is read here a second time, and only
// from bytes whose line 2 hashes to a manifest hash that was already verified (readReleaseNeeds):
// nothing of a file nobody trusted signed is parsed. It imports only `node:` modules and
// `./release.ts`; the release tool and `image-check` read with it too, through the package's
// export `@tinnox/player-supervisor/update/image-features`.
//
// Not frozen, but a wire format all the same: the name's pattern and the three limits
// (IMAGE_FEATURE_NAME, IMAGE_FEATURE_NAME_MAX, MAX_IMAGE_FEATURES, IMAGE_FEATURES_FILE_MAX_BYTES)
// are read by every supervisor already shipped, with the values it was built with. Widen one, and
// the tool at head reads its own release back while each older supervisor in the field reads the
// list as `invalid` and skips the release (`image_features_invalid`), or reads a newer image's
// file as malformed and falls back to the inference. Narrow one, and a newer supervisor does the
// same with an older release or image. Both fail towards a skip, and the cure is a release in the
// old form: so a change waits until every running release carries a reader that takes both.
// The image guard and the inspection script hold their own copies in shell
// (image-features.test.ts reads them and fails when they differ).
//
// No result carries a path or any bytes of a file. A feature name that passed the pattern is a
// short code and can be logged as it is.
import { lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  frameSignedFile,
  isPlainObject,
  parseBody,
  readBoundedFile,
  RELEASE_KIND,
} from './release.ts';

/** The file's name, beside the trust directory: `/opt/tinnox/image-features` on a device. */
export const IMAGE_FEATURES_FILE = 'image-features';
/**
 * A feature name: lower-case letters, digits and hyphens, ending in a hyphen and the feature's
 * own version number (`fetcher-1`). The same pattern is written in the release tool and the image
 * guard; it is also a POSIX extended expression.
 */
export const IMAGE_FEATURE_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*-[1-9][0-9]*$/;
export const IMAGE_FEATURE_NAME_MAX = 32;
/** At most this many names, in a release's list and in the image's file. */
export const MAX_IMAGE_FEATURES = 16;
/** The largest file: MAX_IMAGE_FEATURES names of IMAGE_FEATURE_NAME_MAX, each with its line feed. */
export const IMAGE_FEATURES_FILE_MAX_BYTES = MAX_IMAGE_FEATURES * (IMAGE_FEATURE_NAME_MAX + 1);
/**
 * The one name an image without the file can have: the fetcher, protocol 1, shown by the socket
 * its unit hands the supervisor. Frozen at this one name: every later feature is in the file.
 */
export const INFERRED_FETCHER_FEATURE = 'fetcher-1';

/** The field of the manifest (line 2) that lists a release's needs. */
const NEEDS_FIELD = 'imageFeatures';
const LF = 0x0a;

/** True for a feature name: a string of at most IMAGE_FEATURE_NAME_MAX that fits the pattern. */
export const isImageFeatureName = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length <= IMAGE_FEATURE_NAME_MAX &&
  IMAGE_FEATURE_NAME.test(value);

/** Where the image's list is: the directory that holds the trust directory, then the name. */
export const imageFeaturesPath = (trustDir: string): string =>
  join(dirname(trustDir), IMAGE_FEATURES_FILE);

// ---------------------------------------------------------------------------------------------
// What the image has.

export type ImageFeaturesFileRefusal = 'too_large' | 'malformed';

export type ParsedImageFeaturesFile =
  | { readonly ok: true; readonly names: readonly string[] }
  | { readonly ok: false; readonly reason: ImageFeaturesFileRefusal };

/**
 * The names of an `image-features` file. One feature name a line, each line ended by one line
 * feed, the last one too; sorted by byte value with no name twice; at most MAX_IMAGE_FEATURES
 * names; no other byte (no space, no carriage return, no empty line, no comment). An empty file
 * is valid: the image has no feature. No I/O.
 */
export function parseImageFeaturesFile(bytes: Uint8Array): ParsedImageFeaturesFile {
  if (bytes.length > IMAGE_FEATURES_FILE_MAX_BYTES) return { ok: false, reason: 'too_large' };
  if (bytes.length === 0) return { ok: true, names: [] };
  const malformed: ParsedImageFeaturesFile = { ok: false, reason: 'malformed' };
  if (bytes[bytes.length - 1] !== LF) return malformed;
  // Every byte of a valid file is ASCII (the pattern's, or a line feed), so latin1 maps each byte
  // to one character and a byte that is not ASCII fails the pattern below.
  const lines = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength - 1)
    .toString('latin1')
    .split('\n');
  if (lines.length > MAX_IMAGE_FEATURES) return malformed;
  let before: string | null = null;
  for (const line of lines) {
    if (!isImageFeatureName(line)) return malformed;
    // ASCII only, so the order of the strings is the order of their bytes (LC_ALL=C sort).
    if (before !== null && line <= before) return malformed;
    before = line;
  }
  return { ok: true, names: lines };
}

/** Where the image's list came from: its file, or the inference for an image without one. */
export type ImageFeaturesSource = 'file' | 'inferred';
/**
 * Why a file that is there was not used. `owner_or_mode`: a regular file that is neither root's
 * nor the trust directory's owner's, or that its group or anyone may write.
 */
export type ImageFeaturesFault = 'not_regular' | 'too_large' | 'io' | 'malformed' | 'owner_or_mode';

/** What this device's image has, for one run of the supervisor. */
export interface ImageFeatures {
  readonly names: readonly string[];
  readonly source: ImageFeaturesSource;
  /** Null for a file that was read, and for no file; else why the file was treated as none. */
  readonly fault: ImageFeaturesFault | null;
}

/** An image with no feature: a test that gives none, a laptop with no socket and no file. */
export const NO_IMAGE_FEATURES: ImageFeatures = { names: [], source: 'inferred', fault: null };

/** The list of an image without a usable file: exactly the fetcher when its socket is set. */
const inferred = (fetcherSocket: boolean, fault: ImageFeaturesFault | null): ImageFeatures => ({
  names: fetcherSocket ? [INFERRED_FETCHER_FEATURE] : [],
  source: 'inferred',
  fault,
});

/** What the owner check reads of a path: `lstat`'s answer, or a test's. */
export interface ImageFeaturesFileStat {
  readonly uid: number;
  readonly mode: number;
  isFile(): boolean;
}

/** The write bits of the group and of everyone else. */
const OTHERS_MAY_WRITE = 0o022;

/**
 * Reads the image's list, once a run. `fetcherSocket`: whether TINNOX_SUPERVISOR_FETCHER_SOCKET
 * is set. No file is the inference with no fault (every image built before the file existed); a
 * file that is there and cannot be used is the same inference with its fault: the device claims
 * only what it can show. Never rejects.
 *
 * The file is the image's, root's with mode 0644 (17.4), and the read-only root keeps it so. On a
 * root that can be written (a bench image) the list is believed only from a file nobody but its
 * owner may write, and whose owner is root or the owner of the trust directory beside it. On
 * every image that directory is root's (the image guard), so there the file must be root's: the
 * supervisor's own user is refused as any other. On a laptop or in a test the trust directory is
 * the developer's, whose roots decide every release anyway. The path is checked after the read,
 * not the opened file: the frozen reader hands back no owner, so this is a guard on what lies
 * there, not against a swap between the two calls. `stat` is a test's; a device gives none.
 */
export async function loadImageFeatures(parts: {
  readonly trustDir: string;
  readonly fetcherSocket: boolean;
  /** `lstat` unless a test gives another: asked for the file, then for the trust directory. */
  readonly stat?: (path: string) => Promise<ImageFeaturesFileStat>;
}): Promise<ImageFeatures> {
  try {
    const path = imageFeaturesPath(parts.trustDir);
    const read = await readBoundedFile(path, IMAGE_FEATURES_FILE_MAX_BYTES);
    if (!read.ok) {
      return inferred(parts.fetcherSocket, read.reason === 'missing' ? null : read.reason);
    }
    const stat = parts.stat ?? lstat;
    const info = await stat(path);
    if (!info.isFile()) return inferred(parts.fetcherSocket, 'not_regular');
    const owned = info.uid === 0 || info.uid === (await stat(parts.trustDir)).uid;
    if (!owned || (info.mode & OTHERS_MAY_WRITE) !== 0) {
      return inferred(parts.fetcherSocket, 'owner_or_mode');
    }
    const parsed = parseImageFeaturesFile(read.bytes);
    if (!parsed.ok) return inferred(parts.fetcherSocket, parsed.reason);
    return { names: parsed.names, source: 'file', fault: null };
  } catch {
    return inferred(parts.fetcherSocket, 'io');
  }
}

// ---------------------------------------------------------------------------------------------
// What a release needs.

export type ReleaseNeeds =
  /** The names the release needs, in its list's order; none for no field or an empty list. */
  | { readonly kind: 'needs'; readonly names: readonly string[] }
  /** The field is there and malformed: the release is skipped (`image_features_invalid`). */
  | { readonly kind: 'invalid' }
  /** These are not the verified bytes: nothing of them was parsed, and nothing is known. */
  | { readonly kind: 'unverified' };

/** A release that needs nothing: one with no field. */
export const NO_NEEDS: Extract<ReleaseNeeds, { kind: 'needs' }> = { kind: 'needs', names: [] };

/** The field's value as a list of needs: at most MAX_IMAGE_FEATURES names, none twice. */
function readNeedsField(value: unknown): readonly string[] | null {
  if (!Array.isArray(value) || value.length > MAX_IMAGE_FEATURES) return null;
  const names: string[] = [];
  for (const entry of value) {
    if (!isImageFeatureName(entry) || names.includes(entry)) return null;
    names.push(entry);
  }
  return names;
}

/**
 * The needs of a release, from the whole of its `release.json`. `manifestHash` is the hash a
 * verification already passed (verifyRelease, or the tree check of the release's directory): the
 * bytes must frame as a signed file and their line 2 must hash to it before anything of line 2 is
 * parsed. Otherwise `unverified`, also for a line 2 that is no JSON object, which no verified
 * manifest is. The order of the names is not checked: it does not matter to a device. No I/O.
 */
export function readReleaseNeeds(releaseFile: Uint8Array, manifestHash: string): ReleaseNeeds {
  const framed = frameSignedFile(releaseFile, RELEASE_KIND);
  if (!framed.ok || framed.file.bodyHash !== manifestHash) return { kind: 'unverified' };
  const body = parseBody(framed.file.body);
  if (!isPlainObject(body)) return { kind: 'unverified' };
  if (!Object.hasOwn(body, NEEDS_FIELD)) return NO_NEEDS;
  const names = readNeedsField(body[NEEDS_FIELD]);
  return names === null ? { kind: 'invalid' } : { kind: 'needs', names };
}

/** The first name of `needs`, in its order, that `image` does not hold; null when it has all. */
export function missingImageFeature(
  needs: readonly string[],
  image: readonly string[],
): string | null {
  return needs.find((name) => !image.includes(name)) ?? null;
}
