// The sign-in pages' style (ApiClientBranding in infra/aws/identity.yml) against its sources.
// Nothing else ties them: an image edited in infra/aws/branding/ and not re-encoded into the
// template, an SVG element Cognito does not accept, or a colour in a form it does not read
// would pass every other check and show only on the deployed pages.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Yaml, isMap, listOf, mapOf, parseWorkflowYaml } from './workflow-yaml.ts';

const AWS = join(import.meta.dirname, '../../infra/aws');
const BRANDING = join(AWS, 'branding');

// "Files of the SVG type support the following attributes and elements", copied on
// 13 December 2026 from
// https://docs.aws.amazon.com/cognito/latest/developerguide/managed-login-brandingeditor.html
// (section "Image assets"), spelling ("additivive") and case as there; compared in lower case.
const SVG_ATTRIBUTES = `accent-height, accumulate, additivive, alignment-baseline, ascent, attributename,
attributetype, azimuth, basefrequency, baseline-shift, begin, bias, by, class, clip, clip-path,
clip-rule, color, color-interpolation, color-interpolation-filters, color-profile, color-rendering,
cx, cy, d, dx, dy, diffuseconstant, direction, display, divisor, dur, edgemode, elevation, end,
fill, fill-opacity, fill-rule, filter, filterunits, flood-color, flood-opacity, font-family,
font-size, font-size-adjust, font-stretch, font-style, font-variant, font-weight, fx, fy, g1, g2,
glyph-name, glyphref, gradientunits, gradienttransform, height, href, id, image-rendering, in, in2,
k, k1, k2, k3, k4, kerning, keypoints, keysplines, keytimes, lang, lengthadjust, letter-spacing,
kernelmatrix, kernelunitlength, lighting-color, local, marker-end, marker-mid, marker-start,
markerheight, markerunits, markerwidth, maskcontentunits, maskunits, max, mask, media, method,
mode, min, name, numoctaves, offset, operator, opacity, order, orient, orientation, origin,
overflow, paint-order, path, pathlength, patterncontentunits, patterntransform, patternunits,
points, preservealpha, preserveaspectratio, r, rx, ry, radius, refx, refy, repeatcount, repeatdur,
restart, result, rotate, scale, seed, shape-rendering, specularconstant, specularexponent,
spreadmethod, stddeviation, stitchtiles, stop-color, stop-opacity, stroke-dasharray,
stroke-dashoffset, stroke-linecap, stroke-linejoin, stroke-miterlimit, stroke-opacity, stroke,
stroke-width, style, surfacescale, tabindex, targetx, targety, transform, text-anchor,
text-decoration, text-rendering, textlength, type, u1, u2, unicode, values, viewbox, visibility,
vert-adv-y, vert-origin-x, vert-origin-y, width, word-spacing, wrap, writing-mode,
xchannelselector, ychannelselector, x, x1, x2, xmlns, y, y1, y2, z, zoomandpan`;
const SVG_ELEMENTS = `svg, a, altglyph, altglyphdef, altglyphitem, animatecolor, animatemotion,
animatetransform, audio, canvas, circle, clippath, defs, desc, ellipse, filter, font, g, glyph,
glyphref, hkern, image, line, lineargradient, marker, mask, metadata, mpath, path, pattern,
polygon, polyline, radialgradient, rect, stop, style, switch, symbol, text, textpath, title, tref,
tspan, video, view, vkern, feBlend, feColorMatrix, feComponentTransfer, feComposite,
feConvolveMatrix, feDiffuseLighting, feDisplacementMap, feDistantLight, feFlood, feFuncA, feFuncB,
feFuncG, feFuncR, feGaussianBlur, feMerge, feMergeNode, feMorphology, feOffset, fePointLight,
feSpecularLighting, feSpotLight, feTile, feTurbulence`;
const allowed = (list: string): Set<string> =>
  new Set(list.split(',').map((name) => name.trim().toLowerCase()));

// An asset's Category and ColorMode, from AssetType in the Amazon Cognito API reference
// (https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AssetType.html).
const CATEGORIES = [
  'FAVICON_ICO',
  'FAVICON_SVG',
  'EMAIL_GRAPHIC',
  'SMS_GRAPHIC',
  'AUTH_APP_GRAPHIC',
  'PASSWORD_GRAPHIC',
  'PASSKEY_GRAPHIC',
  'PAGE_HEADER_LOGO',
  'PAGE_HEADER_BACKGROUND',
  'PAGE_FOOTER_LOGO',
  'PAGE_FOOTER_BACKGROUND',
  'PAGE_BACKGROUND',
  'FORM_BACKGROUND',
  'FORM_LOGO',
  'IDP_BUTTON_ICON',
];
const COLOR_MODES = ['LIGHT', 'DARK', 'DYNAMIC'];

/**
 * The properties of ApiClientBranding. The resource's lines are read alone, with the
 * CloudFormation tags (`!Ref`) dropped, by the repository's YAML subset reader.
 */
function brandingProperties(): Record<string, Yaml> {
  const lines = readFileSync(join(AWS, 'identity.yml'), 'utf8').split('\n');
  const start = lines.indexOf('  ApiClientBranding:');
  expect(start).toBeGreaterThan(0);
  const end = lines.findIndex((line, index) => index > start && /^ {0,2}\S/.test(line));
  const text = lines
    .slice(start, end)
    .map((line) => line.replace(/: ![A-Za-z]+ /, ': '))
    .join('\n');
  return mapOf(mapOf(mapOf(parseWorkflowYaml(text))['ApiClientBranding'])['Properties']);
}

// Every [key, value] pair under a node, at any depth.
function* pairs(node: Yaml): Generator<[string, Yaml]> {
  if (Array.isArray(node)) for (const item of node) yield* pairs(item);
  else if (isMap(node)) {
    for (const [key, value] of Object.entries(node)) {
      yield [key, value];
      yield* pairs(value);
    }
  }
}

describe('the managed login style in infra/aws/identity.yml', () => {
  const properties = brandingProperties();
  const files = readdirSync(BRANDING).sort();

  it('replaces Cognito’s default style', () => {
    expect(properties['UseCognitoProvidedValues']).toBe('false');
    expect(isMap(properties['Settings'])).toBe(true);
  });

  it('carries each file of infra/aws/branding byte for byte, and every one of them', () => {
    const used = listOf(properties['Assets']).map((item) => {
      const asset = mapOf(item);
      const encoded = asset['Bytes'];
      expect(typeof encoded).toBe('string');
      const bytes = Buffer.from(typeof encoded === 'string' ? encoded : '', 'base64');
      const file = files.find((name) => readFileSync(join(BRANDING, name)).equals(bytes));
      expect(file, `the ${JSON.stringify(asset['Category'])} asset's file`).toBeDefined();
      expect(asset['Extension']).toBe(file?.split('.').pop()?.toUpperCase());
      return file;
    });
    expect([...new Set(used)].sort()).toEqual(files);
  });

  it('gives every asset a category and colour mode AWS lists, and switches each one on', () => {
    const assets = listOf(properties['Assets']).map(mapOf);
    for (const asset of assets) {
      expect(CATEGORIES).toContain(asset['Category']);
      expect(COLOR_MODES).toContain(asset['ColorMode']);
    }
    const components = mapOf(mapOf(properties['Settings'])['components']);
    const categories = new Set(assets.map((asset) => asset['Category']));
    // The wordmark is drawn only while the form's logo is on.
    if (categories.has('FORM_LOGO')) {
      expect(mapOf(mapOf(components['form'])['logo'])['enabled']).toBe('true');
    }
    // A favicon is served only for the types the settings enable.
    const enabledTypes = listOf(mapOf(components['favicon'])['enabledTypes']);
    for (const category of categories) {
      if (typeof category === 'string' && category.startsWith('FAVICON_')) {
        expect(enabledTypes, category).toContain(category.slice('FAVICON_'.length));
      }
    }
  });

  it.each(files.filter((name) => name.endsWith('.svg')))(
    '%s uses only the SVG elements and attributes managed login accepts',
    (name) => {
      const svg = readFileSync(join(BRANDING, name), 'utf8');
      // No comment, processing instruction, CDATA or entity, so that the tags are all there is.
      expect(svg).not.toMatch(/<[!?]|&/);
      const tags = [...svg.matchAll(/<([A-Za-z][\w-]*)([^>]*)>/g)];
      expect(tags.length).toBeGreaterThan(0);
      const elements = allowed(SVG_ELEMENTS);
      const attributes = allowed(SVG_ATTRIBUTES);
      for (const [, element = '', rest = ''] of tags) {
        expect(elements, element).toContain(element.toLowerCase());
        for (const [, attribute = ''] of rest.matchAll(/([\w:-]+)\s*=/g)) {
          expect(attributes, `${attribute} on ${element}`).toContain(attribute.toLowerCase());
        }
      }
    },
  );

  // A logo outside these proportions is refused when the stack is updated ("Assets of
  // SubType LOGO must have a width:height ratio between 1:1 and 4:1"), as the first
  // wordmark, at 6:1, was on 13 December 2026. Cognito measures an SVG by its viewBox.
  it('draws every logo between 1:1 and 4:1, width to height', () => {
    const text = (value: Yaml | undefined): string => (typeof value === 'string' ? value : '');
    const logos = listOf(properties['Assets'])
      .map(mapOf)
      .filter((asset) => text(asset['Category']).endsWith('_LOGO'));
    expect(logos.length).toBeGreaterThan(0);
    for (const asset of logos) {
      const label = `${text(asset['Category'])} ${text(asset['ColorMode'])}`;
      const svg = Buffer.from(text(asset['Bytes']), 'base64').toString('utf8');
      const viewBox = /<svg\b[^>]*\bviewBox="([^"]+)"/.exec(svg)?.[1];
      expect(viewBox, label).toBeDefined();
      const [, , width = 0, height = 0] = (viewBox ?? '')
        .trim()
        .split(/[\s,]+/)
        .map(Number);
      expect(width / height, label).toBeGreaterThanOrEqual(1);
      expect(width / height, label).toBeLessThanOrEqual(4);
    }
  });

  it('writes every colour as AWS’s examples do: RRGGBBAA, lower-case hexadecimal, no #', () => {
    const colours = [...pairs(properties['Settings'] ?? null)].filter(([key]) =>
      /colou?r$/i.test(key),
    );
    expect(colours.length).toBeGreaterThan(100);
    for (const [key, value] of colours) expect(value, key).toMatch(/^[0-9a-f]{8}$/);
  });

  // Cognito leaves a dark-mode value equal to its light-mode one out of the stylesheet it
  // builds, and its own dark default shows instead (the template's comment above
  // ApiClientBranding says what that did on 13 December 2026).
  it('gives no dark-mode value the same value as its light-mode one', () => {
    const leaves = (node: Yaml, path: string, into: Map<string, Yaml>): Map<string, Yaml> => {
      if (isMap(node)) {
        for (const [key, value] of Object.entries(node)) leaves(value, `${path}.${key}`, into);
      } else into.set(path, node);
      return into;
    };
    let compared = 0;
    const visit = (node: Yaml, path: string): void => {
      if (Array.isArray(node)) node.forEach((item, index) => visit(item, `${path}[${index}]`));
      if (!isMap(node)) return;
      const light = node['lightMode'];
      const dark = node['darkMode'];
      if (light !== undefined && dark !== undefined) {
        const darkLeaves = leaves(dark, '', new Map());
        for (const [key, value] of leaves(light, '', new Map())) {
          if (!darkLeaves.has(key)) continue;
          compared += 1;
          expect(darkLeaves.get(key), `${path}.darkMode${key}`).not.toEqual(value);
        }
      }
      for (const [key, value] of Object.entries(node)) visit(value, `${path}.${key}`);
    };
    visit(properties['Settings'] ?? null, 'Settings');
    expect(compared).toBeGreaterThan(50);
  });
});
