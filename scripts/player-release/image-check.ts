// The device image's check of its trust files, its list of image features and its factory release
// (infra/player-image/README.md section 19; docs/linux-player-update-design.md, sections 2, 3.3
// and 17), with the device's own readers: readRoots, chooseKeySet, parseImageFeaturesFile,
// checkFactoryTree and readReleaseNeeds. `image-check` of the release tool bundles it into one
// file, and the image build runs that on the image's own Node, in the image's root, as its build
// guard:
//
//   node image-check.mjs <trust dir> <factory dir> <product> <environment> <field|test> <y|n> [<node>]
//
// The sixth argument is the build switch tinnox.trust_development_root. The seventh, the image's
// Node version, is for a run on another machine (build.sh, before and after the image build, on
// the build host's Node): the factory release's `requires.node` is judged against it instead of the
// running Node. The build guard runs it without, on the image's own Node. The image's list of
// features is found as the device finds it, the file `image-features` beside the trust directory
// (/opt/tinnox/image-features in the image), so it takes no argument. It prints what it found,
// one line each, then `image-check: ok`. It exits 1 with one line that says what is wrong when the
// roots do not read; when a field image's roots hold a development root and the switch is not y
// (RES-110: a test image may, and a pilot's field image with the switch); when the switch is y and
// the roots hold no development root; when the image's key set does not count under them, or names
// no active release key for this product and environment above the factory release's sequence
// (the device could never install an update); when the image's list of features is missing, is
// not in the form the device reads, or holds a name the release tool does not know (features.ts);
// and when the factory release is damaged, is for another product or environment, is signed,
// needs a Node or a launcher the image does not have, or needs an image feature the list lacks
// or names its needs in a form the device cannot read. A device starts its factory release
// whatever that says of its needs (section 2: only an update is skipped), so this is the one stop.
// It changes nothing.
import process from 'node:process';
import { join } from 'node:path';
import {
  chooseKeySet,
  KEYSET_FILE,
  readRoots,
  ROOTS_FILE,
  ROOTS_MAX_BYTES,
  rootsIncludeDevelopment,
} from '@tinnox/player-supervisor/update/keyset';
import {
  IMAGE_FEATURES_FILE,
  IMAGE_FEATURES_FILE_MAX_BYTES,
  imageFeaturesPath,
  missingImageFeature,
  parseImageFeaturesFile,
  readReleaseNeeds,
} from '@tinnox/player-supervisor/update/image-features';
import {
  KEYSET_KIND,
  maxSignedFileBytes,
  readBoundedFile,
  RELEASE_FILE,
  RELEASE_KIND,
  requirementsMet,
} from '@tinnox/player-supervisor/update/release';
import { checkFactoryTree } from '@tinnox/player-supervisor/update/tree-check';
import { isKnownImageFeature, unknownFeature } from './features.ts';

export const IMAGE_CHECK_USAGE =
  'usage: image-check <trust dir> <factory dir> <product> <environment> <field|test> <trust_development_root: y|n> [<image node version>]';

/** What the check found: its lines, and the refusal that stopped it, if any. */
export interface ImageCheck {
  readonly lines: readonly string[];
  readonly refusal: string | null;
}

/** The image under check: where its files are, and what it was built as. */
export interface ImageUnderCheck {
  /** The image's list of features is the file `image-features` beside this directory. */
  readonly trustDir: string;
  readonly factoryDir: string;
  readonly product: string;
  /** The API origin the image was built for. */
  readonly environment: string;
  readonly variant: 'field' | 'test';
  /** The build switch tinnox.trust_development_root (infra/player-image/README.md 19.4). */
  readonly trustDevelopmentRoot: boolean;
  /** The image's Node, when the check runs on another one; defaults to the running Node. */
  readonly nodeVersion?: string;
}

export async function checkImage(image: ImageUnderCheck): Promise<ImageCheck> {
  const { trustDir, factoryDir, product, environment, variant, trustDevelopmentRoot } = image;
  const nodeVersion = image.nodeVersion ?? process.versions.node;
  const lines: string[] = [];
  const refuse = (refusal: string): ImageCheck => ({ lines, refusal });

  const rootsFile = await readBoundedFile(join(trustDir, ROOTS_FILE), ROOTS_MAX_BYTES);
  if (!rootsFile.ok) return refuse(`${ROOTS_FILE} cannot be read (${rootsFile.reason})`);
  const roots = readRoots(rootsFile.bytes);
  if (!roots.ok) return refuse(`${ROOTS_FILE} is not a roots file the device reads`);
  const all = [...roots.roots.roots.values()];
  const development = all.filter((root) => root.development).length;
  lines.push(
    `roots: ${all.length}, threshold ${roots.roots.threshold}, development roots: ${development}`,
  );
  const hasDevelopment = rootsIncludeDevelopment(roots.roots);
  if (trustDevelopmentRoot && !hasDevelopment) {
    return refuse(
      `tinnox.trust_development_root is y, but ${ROOTS_FILE} lists no development root: set it to n`,
    );
  }
  if (variant === 'field' && hasDevelopment && !trustDevelopmentRoot) {
    return refuse(
      `${ROOTS_FILE} holds a development root, which a field image refuses unless tinnox.trust_development_root is y (RES-110): give the roots of hardware keys, or set the switch for a pilot image`,
    );
  }
  if (variant === 'field' && hasDevelopment) {
    lines.push('a field image that trusts a development root: tinnox.trust_development_root is y');
  }

  const keySetFile = await readBoundedFile(
    join(trustDir, KEYSET_FILE),
    maxSignedFileBytes(KEYSET_KIND),
  );
  if (!keySetFile.ok) return refuse(`${KEYSET_FILE} cannot be read (${keySetFile.reason})`);
  const chosen = chooseKeySet(roots.roots, keySetFile.bytes, null);
  if (!chosen.ok) {
    return refuse(`${KEYSET_FILE} does not count under these roots (${chosen.imageRefusal})`);
  }
  const { keySet } = chosen;

  // What the image says it has (section 17.4), read as the device reads it. A device takes a
  // missing or unusable file as none and infers; an image built from here on is refused instead,
  // and so is a name nobody knows, which no release could ever need.
  const featuresFile = await readBoundedFile(
    imageFeaturesPath(trustDir),
    IMAGE_FEATURES_FILE_MAX_BYTES,
  );
  if (!featuresFile.ok) {
    return refuse(
      `${IMAGE_FEATURES_FILE}, beside the trust directory, cannot be read (${featuresFile.reason})`,
    );
  }
  const features = parseImageFeaturesFile(featuresFile.bytes);
  if (!features.ok) {
    return refuse(
      `${IMAGE_FEATURES_FILE} is not a list the device reads (${features.reason}): one feature name a line, each line ended by a line feed, sorted by byte value, none twice`,
    );
  }
  const unknown = features.names.find((name) => !isKnownImageFeature(name));
  if (unknown !== undefined) return refuse(`${IMAGE_FEATURES_FILE}: ${unknownFeature(unknown)}`);
  lines.push(`image features: ${features.names.length === 0 ? 'none' : features.names.join(', ')}`);

  const factory = await checkFactoryTree(factoryDir);
  if (!factory.ok)
    return refuse(`the factory release fails the device's check (${factory.reason})`);
  const { manifest } = factory;
  lines.push(
    `factory: sequence ${manifest.sequence}, version ${manifest.version}, manifest ${factory.manifestHash}, ${manifest.files.length} files, ${manifest.totalBytes} bytes, state writes ${manifest.state.writes}, node ${manifest.requires.node}, launcher protocol ${manifest.requires.launcher}`,
  );
  if (factory.keyId !== null) return refuse('the factory release is signed; it is unsigned (U1)');
  if (manifest.product !== product) {
    return refuse(`the factory release is for the product ${manifest.product}, not ${product}`);
  }
  if (manifest.environment !== environment) {
    return refuse(`the factory release is for another environment than ${environment}`);
  }
  if (!requirementsMet(manifest.requires, nodeVersion)) {
    return refuse(
      `the factory release needs Node ${manifest.requires.node} and launcher protocol ${manifest.requires.launcher}; this is Node ${nodeVersion}`,
    );
  }
  // The tree check gives the frozen manifest, which has dropped the needs: they are read from
  // release.json again, held to the manifest hash that check just passed (section 17.5).
  const releaseFile = await readBoundedFile(
    join(factoryDir, RELEASE_FILE),
    maxSignedFileBytes(RELEASE_KIND),
  );
  if (!releaseFile.ok) {
    return refuse(`the factory release's ${RELEASE_FILE} cannot be read (${releaseFile.reason})`);
  }
  const needs = readReleaseNeeds(releaseFile.bytes, factory.manifestHash);
  if (needs.kind === 'unverified') {
    return refuse(`the factory release's ${RELEASE_FILE} changed while it was checked`);
  }
  if (needs.kind === 'invalid') {
    return refuse(
      'the factory release names the image features it needs in a form the device cannot read',
    );
  }
  const missing = missingImageFeature(needs.names, features.names);
  if (missing !== null) {
    return refuse(
      `the factory release needs the image feature ${missing}, which ${IMAGE_FEATURES_FILE} does not list: a device would start a release its image cannot run`,
    );
  }

  const usable = [...keySet.keys.values()].filter(
    (key) =>
      key.status === 'active' &&
      key.publicKey !== null &&
      key.products.includes(product) &&
      key.environments.includes(environment) &&
      key.sequences.to > manifest.sequence,
  );
  lines.push(
    `key set: version ${keySet.version}, ${keySet.keys.size} keys, ${usable.length} active for this image above sequence ${manifest.sequence}, floor ${keySet.minSequence}`,
  );
  if (usable.length === 0) {
    return refuse(
      `${KEYSET_FILE} names no active release key for ${product} and this environment above sequence ${manifest.sequence}: the device could never install an update`,
    );
  }
  return { lines, refusal: null };
}

/** The command: exit 0 when the image passes, 1 when it does not, 64 for a wrong call. */
export async function main(argv: readonly string[]): Promise<number> {
  const [trustDir, factoryDir, product, environment, variant, switchValue, nodeVersion, ...rest] =
    argv;
  if (
    trustDir === undefined ||
    factoryDir === undefined ||
    product === undefined ||
    environment === undefined ||
    (variant !== 'field' && variant !== 'test') ||
    (switchValue !== 'y' && switchValue !== 'n') ||
    (nodeVersion !== undefined && !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(nodeVersion)) ||
    rest.length > 0
  ) {
    process.stderr.write(`${IMAGE_CHECK_USAGE}\n`);
    return 64;
  }
  const result = await checkImage({
    trustDir,
    factoryDir,
    product,
    environment,
    variant,
    trustDevelopmentRoot: switchValue === 'y',
    ...(nodeVersion === undefined ? {} : { nodeVersion }),
  });
  for (const line of result.lines) process.stdout.write(`image-check: ${line}\n`);
  if (result.refusal !== null) {
    process.stderr.write(`image-check: refused: ${result.refusal}\n`);
    return 1;
  }
  process.stdout.write('image-check: ok\n');
  return 0;
}
