// Manifest versions 3 to 7 are frozen (docs/player-protocol-v1.md, "Version rule"): a released
// player parses them with its own copy of the app types and refuses any other as `malformed`. So
// the app item of versions 3 to 6, and of a player's stored record, takes the six types they were
// released with, version 7's takes those six and `directory`, and none takes a type or a setting
// `AppContentSchema` gains later (CMS-142, the Directory app; CMS-200, the text app's styles).
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  APP_TYPES,
  AppContentSchema,
  ManifestAppContentV3Schema,
  ManifestAppContentV7Schema,
  ManifestAppItemSchema,
  ManifestAppItemV3Schema,
  ManifestAppItemV7Schema,
  ManifestItemV3Schema,
  ManifestItemV6Schema,
  ManifestItemV7Schema,
  ManifestBeforeV6Schema,
  ManifestSchema,
  parseManifest,
  StoredManifestSchema,
  TextSettingsSchema,
} from './index.ts';

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const STYLE = { textColour: '#ffffff', backgroundColour: '#000000' };
const CLOCK = { type: 'clock', settings: { hourCycle: '24', showSeconds: false, ...STYLE } };
// A directory `AppContentSchema` accepts, so that what refuses it below is the version and not
// its settings.
const DIRECTORY = {
  type: 'directory',
  settings: {
    title: 'Level 1',
    columns: [{ kind: 'text', header: 'Tenant' }],
    rows: [['Reception']],
    sort: 'manual',
    titleBarColour: '#000000',
    titleTextColour: '#ffffff',
    headerRowColour: '#222222',
    headerTextColour: '#ffffff',
    rowStripeColour: '#111111',
    rowSlots: 'auto',
    textSize: 'auto',
    pageSeconds: 10,
    ...STYLE,
  },
};

const media = {
  assetId: U(11),
  mediaType: 'image/png',
  kind: 'image',
  bytes: 10,
  sha256: 'ab'.repeat(32),
  durationMs: 5000,
  fit: 'contain',
  width: 4,
  height: 4,
  availableFrom: null,
  availableUntil: null,
};
const header = {
  publicationId: U(2),
  displayId: U(3),
  createdAt: '2026-12-21T00:00:00.000Z',
  canvas: { width: 1920, height: 1080 },
  contentRect: null,
  muted: true,
  timeZone: 'Australia/Sydney',
  transition: 'cut',
  shuffle: false,
  rotation: 0,
  workingHours: null,
};
const SCHEDULE = {
  playlists: [
    { count: 1, transition: 'cut', shuffle: false },
    { count: 1, transition: 'cut', shuffle: false },
  ],
  events: [
    {
      playlist: 1,
      days: [true, true, true, true, true, false, false],
      start: '09:00',
      end: '17:00',
    },
  ],
};
const ZONES = [
  { rect: { x: 0, y: 0, width: 1440, height: 1080 }, count: 1, transition: 'cut', shuffle: false },
  {
    rect: { x: 1440, y: 0, width: 480, height: 1080 },
    count: 1,
    transition: 'cut',
    shuffle: false,
  },
];
/** A manifest of each frozen version that holds apps, with one media item and one app item. */
const FROZEN: Record<number, Record<string, unknown>> = {
  3: {},
  4: { schedule: SCHEDULE },
  5: { zones: ZONES },
  6: {},
};
const manifest = (schemaVersion: number, content: unknown): unknown => ({
  ...header,
  ...FROZEN[schemaVersion],
  schemaVersion,
  assets: [media, { kind: 'app', appId: U(12), durationMs: 5000, content }],
});

describe('the app item of manifest versions 3 to 6', () => {
  it('takes exactly the six app types those versions were released with', () => {
    // Written out, not read from APP_TYPES: this list never changes. A seventh type is a new
    // manifest version, never an edit here.
    expect(ManifestAppContentV3Schema.options.map((arm) => arm.shape.type.value)).toEqual([
      'clock',
      'date',
      'countdown',
      'ticker',
      'qr',
      'text',
    ]);
  });

  it('is the frozen item in the item unions of versions 3 to 5 and of version 6', () => {
    // By identity: the refusals below cannot tell the two items apart until `AppContentSchema`
    // gains a seventh type.
    for (const items of [ManifestItemV3Schema, ManifestItemV6Schema]) {
      expect(items.options).toContain(ManifestAppItemV3Schema);
      expect(items.options).not.toContain(ManifestAppItemSchema);
    }
  });

  it('has text settings of its own, so a setting the text app gains does not reach it', () => {
    const text = ManifestAppContentV3Schema.options.find((arm) => arm.shape.type.value === 'text');
    expect(text).toBeDefined();
    expect(text?.shape.settings).not.toBe(TextSettingsSchema);
  });

  it('refuses a text app that says nothing, which the snapshot below cannot show', () => {
    const takes = (heading: string, body: string) =>
      ManifestAppContentV3Schema.safeParse({ type: 'text', settings: { heading, body, ...STYLE } })
        .success;
    expect([takes('Menu', ''), takes('', 'Open'), takes('', '')]).toEqual([true, true, false]);
  });

  it('has the settings those versions were released with', () => {
    // Five of the six settings schemas are shared with `AppContentSchema` (the text app's is a
    // frozen copy). A change here is a change to frozen versions: a released player refuses what
    // it does not know, so give the type a frozen copy too.
    expect(z.toJSONSchema(ManifestAppContentV3Schema)).toMatchInlineSnapshot(`
      {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "oneOf": [
          {
            "additionalProperties": false,
            "properties": {
              "settings": {
                "additionalProperties": false,
                "properties": {
                  "backgroundColour": {
                    "pattern": "^#[0-9a-f]{6}$",
                    "type": "string",
                  },
                  "hourCycle": {
                    "enum": [
                      "12",
                      "24",
                    ],
                    "type": "string",
                  },
                  "showSeconds": {
                    "type": "boolean",
                  },
                  "textColour": {
                    "pattern": "^#[0-9a-f]{6}$",
                    "type": "string",
                  },
                },
                "required": [
                  "hourCycle",
                  "showSeconds",
                  "textColour",
                  "backgroundColour",
                ],
                "type": "object",
              },
              "type": {
                "const": "clock",
                "type": "string",
              },
            },
            "required": [
              "type",
              "settings",
            ],
            "type": "object",
          },
          {
            "additionalProperties": false,
            "properties": {
              "settings": {
                "additionalProperties": false,
                "properties": {
                  "backgroundColour": {
                    "pattern": "^#[0-9a-f]{6}$",
                    "type": "string",
                  },
                  "format": {
                    "enum": [
                      "long",
                      "short",
                      "numeric",
                    ],
                    "type": "string",
                  },
                  "textColour": {
                    "pattern": "^#[0-9a-f]{6}$",
                    "type": "string",
                  },
                },
                "required": [
                  "format",
                  "textColour",
                  "backgroundColour",
                ],
                "type": "object",
              },
              "type": {
                "const": "date",
                "type": "string",
              },
            },
            "required": [
              "type",
              "settings",
            ],
            "type": "object",
          },
          {
            "additionalProperties": false,
            "properties": {
              "settings": {
                "additionalProperties": false,
                "properties": {
                  "backgroundColour": {
                    "pattern": "^#[0-9a-f]{6}$",
                    "type": "string",
                  },
                  "finishedText": {
                    "allOf": [
                      {
                        "pattern": "^[^\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]*$",
                      },
                      {
                        "pattern": "^[^\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]*$",
                      },
                      {
                        "pattern": "^(?:[^\\ud800-\\udfff]|[\\ud800-\\udbff][\\udc00-\\udfff])*$",
                      },
                    ],
                    "maxLength": 60,
                    "minLength": 1,
                    "type": "string",
                  },
                  "label": {
                    "allOf": [
                      {
                        "pattern": "^[^\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]*$",
                      },
                      {
                        "pattern": "^[^\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]*$",
                      },
                      {
                        "pattern": "^(?:[^\\ud800-\\udfff]|[\\ud800-\\udbff][\\udc00-\\udfff])*$",
                      },
                    ],
                    "maxLength": 60,
                    "type": "string",
                  },
                  "showSeconds": {
                    "type": "boolean",
                  },
                  "target": {
                    "pattern": "^[1-9]\\d{3}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$",
                    "type": "string",
                  },
                  "textColour": {
                    "pattern": "^#[0-9a-f]{6}$",
                    "type": "string",
                  },
                },
                "required": [
                  "target",
                  "label",
                  "finishedText",
                  "showSeconds",
                  "textColour",
                  "backgroundColour",
                ],
                "type": "object",
              },
              "type": {
                "const": "countdown",
                "type": "string",
              },
            },
            "required": [
              "type",
              "settings",
            ],
            "type": "object",
          },
          {
            "additionalProperties": false,
            "properties": {
              "settings": {
                "additionalProperties": false,
                "properties": {
                  "backgroundColour": {
                    "pattern": "^#[0-9a-f]{6}$",
                    "type": "string",
                  },
                  "speed": {
                    "enum": [
                      "slow",
                      "medium",
                      "fast",
                    ],
                    "type": "string",
                  },
                  "text": {
                    "allOf": [
                      {
                        "pattern": "^[^\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]*$",
                      },
                      {
                        "pattern": "^[^\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]*$",
                      },
                      {
                        "pattern": "^(?:[^\\ud800-\\udfff]|[\\ud800-\\udbff][\\udc00-\\udfff])*$",
                      },
                    ],
                    "maxLength": 300,
                    "minLength": 1,
                    "type": "string",
                  },
                  "textColour": {
                    "pattern": "^#[0-9a-f]{6}$",
                    "type": "string",
                  },
                },
                "required": [
                  "text",
                  "speed",
                  "textColour",
                  "backgroundColour",
                ],
                "type": "object",
              },
              "type": {
                "const": "ticker",
                "type": "string",
              },
            },
            "required": [
              "type",
              "settings",
            ],
            "type": "object",
          },
          {
            "additionalProperties": false,
            "properties": {
              "settings": {
                "additionalProperties": false,
                "properties": {
                  "backgroundColour": {
                    "pattern": "^#[0-9a-f]{6}$",
                    "type": "string",
                  },
                  "caption": {
                    "allOf": [
                      {
                        "pattern": "^[^\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]*$",
                      },
                      {
                        "pattern": "^[^\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]*$",
                      },
                      {
                        "pattern": "^(?:[^\\ud800-\\udfff]|[\\ud800-\\udbff][\\udc00-\\udfff])*$",
                      },
                    ],
                    "maxLength": 80,
                    "type": "string",
                  },
                  "content": {
                    "allOf": [
                      {
                        "pattern": "^[^\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]*$",
                      },
                      {
                        "pattern": "^[^\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]*$",
                      },
                      {
                        "pattern": "^(?:[^\\ud800-\\udfff]|[\\ud800-\\udbff][\\udc00-\\udfff])*$",
                      },
                    ],
                    "maxLength": 300,
                    "minLength": 1,
                    "type": "string",
                  },
                  "textColour": {
                    "pattern": "^#[0-9a-f]{6}$",
                    "type": "string",
                  },
                },
                "required": [
                  "content",
                  "caption",
                  "textColour",
                  "backgroundColour",
                ],
                "type": "object",
              },
              "type": {
                "const": "qr",
                "type": "string",
              },
            },
            "required": [
              "type",
              "settings",
            ],
            "type": "object",
          },
          {
            "additionalProperties": false,
            "properties": {
              "settings": {
                "additionalProperties": false,
                "properties": {
                  "backgroundColour": {
                    "pattern": "^#[0-9a-f]{6}$",
                    "type": "string",
                  },
                  "body": {
                    "allOf": [
                      {
                        "pattern": "^[^\\u0000-\\u0009\\u000b-\\u001f\\u007f-\\u009f\\u2028\\u2029]*$",
                      },
                      {
                        "pattern": "^[^\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]*$",
                      },
                      {
                        "pattern": "^(?:[^\\ud800-\\udfff]|[\\ud800-\\udbff][\\udc00-\\udfff])*$",
                      },
                    ],
                    "maxLength": 280,
                    "type": "string",
                  },
                  "heading": {
                    "allOf": [
                      {
                        "pattern": "^[^\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]*$",
                      },
                      {
                        "pattern": "^[^\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]*$",
                      },
                      {
                        "pattern": "^(?:[^\\ud800-\\udfff]|[\\ud800-\\udbff][\\udc00-\\udfff])*$",
                      },
                    ],
                    "maxLength": 60,
                    "type": "string",
                  },
                  "textColour": {
                    "pattern": "^#[0-9a-f]{6}$",
                    "type": "string",
                  },
                },
                "required": [
                  "heading",
                  "body",
                  "textColour",
                  "backgroundColour",
                ],
                "type": "object",
              },
              "type": {
                "const": "text",
                "type": "string",
              },
            },
            "required": [
              "type",
              "settings",
            ],
            "type": "object",
          },
        ],
      }
    `);
  });

  it.each([3, 4, 5, 6])('version %i takes a clock and refuses a directory', (version) => {
    expect(ManifestSchema.safeParse(manifest(version, CLOCK)).success).toBe(true);
    expect(parseManifest(manifest(version, CLOCK))).toMatchObject({ ok: true });

    expect(ManifestSchema.safeParse(manifest(version, DIRECTORY)).success).toBe(false);
    expect(parseManifest(manifest(version, DIRECTORY))).toMatchObject({
      ok: false,
      reason: 'malformed',
    });
  });

  it.each([3, 4, 5, 6])('a stored record of version %i refuses a directory', (version) => {
    expect(StoredManifestSchema.safeParse(manifest(version, CLOCK)).success).toBe(true);
    expect(StoredManifestSchema.safeParse(manifest(version, DIRECTORY)).success).toBe(false);
  });

  it.each([3, 4, 5])('a stored record of level 1, version %i, refuses a directory', (version) => {
    expect(ManifestBeforeV6Schema.safeParse(manifest(version, CLOCK)).success).toBe(true);
    expect(ManifestBeforeV6Schema.safeParse(manifest(version, DIRECTORY)).success).toBe(false);
  });
});

/** A text app as versions 3 to 7 were released with it, and the choices it gained since (CMS-200). */
const TEXT = { type: 'text', settings: { heading: 'Welcome', body: 'Please sign in', ...STYLE } };
const CHOICES: Record<string, string>[] = [
  { textSize: 'large' },
  { textWeight: 'normal' },
  { textAlign: 'left' },
];
const styled = (choice: Record<string, string>): unknown => ({
  ...TEXT,
  settings: { ...TEXT.settings, ...choice },
});

describe('a text app with a size, weight or side (CMS-200)', () => {
  it.each([3, 4, 5, 6, 7])('is refused by version %i, which takes one without', (version) => {
    expect(ManifestSchema.safeParse(manifest(version, TEXT)).success).toBe(true);
    expect(StoredManifestSchema.safeParse(manifest(version, TEXT)).success).toBe(true);
    for (const choice of CHOICES) {
      expect(AppContentSchema.safeParse(styled(choice)).success, JSON.stringify(choice)).toBe(true);
      expect(
        parseManifest(manifest(version, styled(choice))),
        JSON.stringify(choice),
      ).toMatchObject({ ok: false, reason: 'malformed' });
      expect(StoredManifestSchema.safeParse(manifest(version, styled(choice))).success).toBe(false);
    }
  });
});

describe('the app item of manifest version 7', () => {
  it('is a frozen item too: the six types of versions 3 to 6, the very same, and a directory', () => {
    expect(ManifestItemV7Schema.options).toContain(ManifestAppItemV7Schema);
    expect(ManifestItemV7Schema.options).not.toContain(ManifestAppItemSchema);
    expect(ManifestAppItemV7Schema.shape.content).toBe(ManifestAppContentV7Schema);
    expect(ManifestAppItemV3Schema.shape.content).toBe(ManifestAppContentV3Schema);
    const arms = ManifestAppContentV7Schema.options;
    expect(arms.slice(0, 6)).toEqual(ManifestAppContentV3Schema.options);
    ManifestAppContentV3Schema.options.forEach((arm, n) => {
      expect(arms[n]).toBe(arm);
    });
    expect(arms.slice(6).map((arm) => arm.shape.type.value)).toEqual(['directory']);
  });

  it('has the directory settings it was released with', () => {
    // Shared with `AppContentSchema`: a change here is a change to version 7.
    expect(z.toJSONSchema(ManifestAppContentV7Schema.options[6])).toMatchInlineSnapshot(`
      {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "additionalProperties": false,
        "properties": {
          "settings": {
            "additionalProperties": false,
            "properties": {
              "backgroundColour": {
                "pattern": "^#[0-9a-f]{6}$",
                "type": "string",
              },
              "columns": {
                "items": {
                  "additionalProperties": false,
                  "properties": {
                    "header": {
                      "allOf": [
                        {
                          "pattern": "^[^\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]*$",
                        },
                        {
                          "pattern": "^[^\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]*$",
                        },
                        {
                          "pattern": "^(?:[^\\ud800-\\udfff]|[\\ud800-\\udbff][\\udc00-\\udfff])*$",
                        },
                      ],
                      "maxLength": 40,
                      "type": "string",
                    },
                    "kind": {
                      "enum": [
                        "text",
                        "arrow",
                      ],
                      "type": "string",
                    },
                  },
                  "required": [
                    "kind",
                    "header",
                  ],
                  "type": "object",
                },
                "maxItems": 3,
                "type": "array",
              },
              "headerRowColour": {
                "pattern": "^#[0-9a-f]{6}$",
                "type": "string",
              },
              "headerTextColour": {
                "pattern": "^#[0-9a-f]{6}$",
                "type": "string",
              },
              "pageSeconds": {
                "maximum": 60,
                "minimum": 5,
                "type": "integer",
              },
              "rowSlots": {
                "anyOf": [
                  {
                    "const": "auto",
                    "type": "string",
                  },
                  {
                    "maximum": 40,
                    "minimum": 5,
                    "type": "integer",
                  },
                ],
              },
              "rowStripeColour": {
                "pattern": "^#[0-9a-f]{6}$",
                "type": "string",
              },
              "rows": {
                "items": {
                  "items": {
                    "allOf": [
                      {
                        "pattern": "^[^\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]*$",
                      },
                      {
                        "pattern": "^[^\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]*$",
                      },
                      {
                        "pattern": "^(?:[^\\ud800-\\udfff]|[\\ud800-\\udbff][\\udc00-\\udfff])*$",
                      },
                    ],
                    "maxLength": 80,
                    "type": "string",
                  },
                  "type": "array",
                },
                "maxItems": 100,
                "type": "array",
              },
              "sort": {
                "enum": [
                  "manual",
                  "a-z",
                  "level",
                ],
                "type": "string",
              },
              "textColour": {
                "pattern": "^#[0-9a-f]{6}$",
                "type": "string",
              },
              "textSize": {
                "enum": [
                  "auto",
                  "small",
                  "medium",
                  "large",
                ],
                "type": "string",
              },
              "title": {
                "allOf": [
                  {
                    "pattern": "^[^\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]*$",
                  },
                  {
                    "pattern": "^[^\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]*$",
                  },
                  {
                    "pattern": "^(?:[^\\ud800-\\udfff]|[\\ud800-\\udbff][\\udc00-\\udfff])*$",
                  },
                ],
                "maxLength": 80,
                "type": "string",
              },
              "titleBarColour": {
                "pattern": "^#[0-9a-f]{6}$",
                "type": "string",
              },
              "titleTextColour": {
                "pattern": "^#[0-9a-f]{6}$",
                "type": "string",
              },
            },
            "required": [
              "title",
              "columns",
              "rows",
              "sort",
              "textColour",
              "backgroundColour",
              "titleBarColour",
              "titleTextColour",
              "headerRowColour",
              "headerTextColour",
              "rowStripeColour",
              "rowSlots",
              "textSize",
              "pageSeconds",
            ],
            "type": "object",
          },
          "type": {
            "const": "directory",
            "type": "string",
          },
        },
        "required": [
          "type",
          "settings",
        ],
        "type": "object",
      }
    `);
  });

  it('takes a directory, which is a built-in app (decision Q7 a)', () => {
    expect(APP_TYPES).toContain('directory');
    expect(AppContentSchema.safeParse(DIRECTORY).success).toBe(true);
    expect(ManifestSchema.safeParse(manifest(7, DIRECTORY)).success).toBe(true);
    expect(parseManifest(manifest(7, DIRECTORY))).toMatchObject({ ok: true });
  });
});
