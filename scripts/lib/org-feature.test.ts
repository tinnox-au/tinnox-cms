import { termsOfStatement } from '@tinnox/db';
import { describe, expect, it } from 'vitest';
import {
  ORG_FEATURE_COMMANDS,
  UsageError,
  orgFeatureStatement,
  parseInvocation,
  type OrgFeatureCommand,
} from './org-feature.ts';

const ORG = '3f9a12c4-1111-4222-8333-444455556666';
const REST = ['--org', ORG, '--request-ref', 'REQ-2041', '--executed-by', 'sam.staff'];

function usage(argv: string[]): string {
  try {
    parseInvocation(argv);
  } catch (error) {
    expect(error).toBeInstanceOf(UsageError);
    return (error as Error).message;
  }
  throw new Error(`accepted: ${argv.join(' ')}`);
}

describe('org-feature arguments (CMS-18 section 4.2)', () => {
  it('parses set web-pages on and off', () => {
    expect(parseInvocation(['set', 'web-pages', 'on', ...REST])).toEqual({
      command: 'set',
      args: {
        feature: 'web-pages',
        enabled: true,
        orgId: ORG,
        requestRef: 'REQ-2041',
        executedBy: 'sam.staff',
      },
    });
    expect(parseInvocation(['set', 'web-pages', 'off', ...REST]).args.enabled).toBe(false);
    // Options may come first: only the three words are positional.
    expect(parseInvocation(['set', ...REST, 'web-pages', 'off']).args).toMatchObject({
      feature: 'web-pages',
      enabled: false,
    });
  });

  it('parses set wayfinding on and off (CMS-116, W16)', () => {
    expect(parseInvocation(['set', 'wayfinding', 'on', ...REST]).args).toMatchObject({
      feature: 'wayfinding',
      enabled: true,
      orgId: ORG,
    });
    expect(parseInvocation(['set', 'wayfinding', 'off', ...REST]).args.enabled).toBe(false);
  });

  it('refuses anything but one known feature and exactly "on" or "off"', () => {
    expect(usage([])).toBe('name a command');
    expect(usage(['unset', 'web-pages', 'on', ...REST])).toBe('unknown command "unset"');
    expect(usage(['set', ...REST])).toBe('set takes a feature and "on" or "off"');
    expect(usage(['set', 'web-pages', ...REST])).toBe('set takes a feature and "on" or "off"');
    expect(usage(['set', 'web-pages', 'on', 'now', ...REST])).toBe(
      'set takes a feature and "on" or "off"',
    );
    for (const feature of [
      'web_pages',
      'webpages',
      'documents',
      'Wayfinding',
      'wayfinding-maps',
      '__proto__',
      'constructor',
    ]) {
      expect(usage(['set', feature, 'on', ...REST])).toBe(
        `unknown feature ${JSON.stringify(feature)}`,
      );
    }
    for (const state of ['ON', 'true', '1', 'yes', 'enable', '']) {
      expect(usage(['set', 'web-pages', state, ...REST])).toBe(
        'the state must be exactly "on" or "off"',
      );
    }
  });

  it('needs the organisation as a lower-case UUID, a request reference and a staff id', () => {
    const without = (option: string): string[] => {
      const at = REST.indexOf(option);
      return ['set', 'web-pages', 'on', ...REST.slice(0, at), ...REST.slice(at + 2)];
    };
    expect(usage(without('--org'))).toBe('--org is required');
    expect(usage(without('--request-ref'))).toBe('--request-ref is required');
    expect(usage(without('--executed-by'))).toBe('--executed-by is required');
    const withValue = (option: string, value: string): string[] => {
      const args = ['set', 'web-pages', 'on', ...REST];
      args[args.indexOf(option) + 1] = value;
      return args;
    };
    expect(usage(withValue('--org', ORG.toUpperCase()))).toBe('--org must be a lower-case UUID');
    expect(usage(withValue('--org', 'Example Pty Ltd'))).toBe('--org must be a lower-case UUID');
    // An audit row holds no address: neither reference may be an e-mail address.
    expect(usage(withValue('--request-ref', 'pat@example.com'))).toMatch(/--request-ref must be/);
    expect(usage(withValue('--executed-by', 'sam@tinnox.example'))).toMatch(
      /--executed-by must be a staff id/,
    );
    expect(usage(['set', 'web-pages', 'on', ...REST, '--force'])).toMatch(/Unknown option/);
  });
});

describe('the statement of a command (SCR-34)', () => {
  it('is the audit action of its row in ORG_FEATURE_COMMANDS, and of no other', () => {
    for (const command of Object.keys(ORG_FEATURE_COMMANDS) as OrgFeatureCommand[]) {
      const terms = termsOfStatement('changePreOrg', orgFeatureStatement(command));
      expect(terms.stated).toEqual({ actions: ORG_FEATURE_COMMANDS[command].audits });
      expect(terms.statedIn).toContain(command);
    }
    expect(ORG_FEATURE_COMMANDS.set.audits).toEqual(['org.feature_set']);
  });

  it('refuses a command the table does not hold', () => {
    for (const name of ['toString', 'constructor', 'unset']) {
      expect(() => orgFeatureStatement(name as OrgFeatureCommand)).toThrow(
        /no org-feature command is called/,
      );
    }
  });
});
