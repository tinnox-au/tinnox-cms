import { PERMISSION_KEYS, type PermissionKey } from '@tinnox/contracts';
import { permissionsOf } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_NAV,
  FOOTER_NAV,
  PRIMARY_NAV,
  activeGroupId,
  activeNavId,
  documentTitle,
  navFor,
  isAtOrBelow,
  navItemName,
  normalisePath,
  screensPathFor,
  sidebarLinks,
} from './nav.ts';

describe('navigation data', () => {
  it('lists the sidebar in the order of the stage A specification', () => {
    expect(PRIMARY_NAV.map((item) => item.label)).toEqual([
      'Dashboard',
      'Media',
      'Apps',
      'Playlists',
      'Layouts',
      'Schedules',
      'Screens',
      'Reports',
    ]);
    const media = PRIMARY_NAV.find((item) => item.kind === 'group');
    expect(media?.kind === 'group' ? media.children.map((child) => child.label) : []).toEqual([
      'All media',
      'Images',
      'Videos',
      'Audio',
      'Documents',
      'Web pages',
    ]);
    expect(FOOTER_NAV.map((item) => item.label)).toEqual(['Settings']);
  });

  it('marks exactly the entries whose page is a Planned page', () => {
    const planned = sidebarLinks(PERMISSION_KEYS)
      .filter((link) => link.planned === true)
      .map((link) => link.to);
    expect(planned).toEqual(['/media/audio']);
    // Built by CMS-17 (PDF documents).
    // Built in stage B, slice 3.
    expect(
      sidebarLinks(PERMISSION_KEYS).find((link) => link.to === '/schedules')?.planned,
    ).toBeUndefined();
    // Built in stage B, slice 4.
    expect(
      sidebarLinks(PERMISSION_KEYS).find((link) => link.to === '/layouts')?.planned,
    ).toBeUndefined();
  });

  it('lists the account menu as Settings, Users, Audit log, Licence, Emergency messages', () => {
    expect(ACCOUNT_NAV.map((item) => [item.label, item.to])).toEqual([
      ['Settings', '/settings'],
      ['Users', '/users'],
      ['Audit log', '/audit'],
      ['Licence', '/licence'],
      ['Emergency messages', '/emergency'],
    ]);
    // Every member sees the messages that are up (org.read, CMS-14).
    expect(ACCOUNT_NAV.find((item) => item.to === '/emergency')?.permission).toBeUndefined();
    // Every member reads the organisation's licences (licence spec section 7).
    expect(ACCOUNT_NAV.find((item) => item.to === '/licence')?.permission).toBeUndefined();
    const users = ACCOUNT_NAV.find((item) => item.to === '/users');
    // Built in stage C: only members whose role reads people see it.
    expect(users?.planned).toBeUndefined();
    expect(users?.permission).toBe('member.read');
    expect(
      ACCOUNT_NAV.filter((item) => item.to !== '/users').map((item) => item.permission),
    ).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('gives every link a unique id and a route without a trailing slash', () => {
    const links = [...sidebarLinks(PERMISSION_KEYS), ...ACCOUNT_NAV];
    expect(new Set(links.map((link) => link.id)).size).toBe(links.length);
    for (const link of links) {
      expect(link.to).toMatch(/^\/[a-z-]+(\/[a-z-]+)?$/u);
    }
  });
});

describe('navFor', () => {
  it('lists Reports, the playback report, only to a member whose role holds report.read', () => {
    const reports = PRIMARY_NAV.find((item) => item.id === 'reports');
    expect(reports).toMatchObject({ to: '/reports/playback', permission: 'report.read' });
    // Every role holds it today (CMS-16 decision A), so every role sees the entry.
    for (const role of ['owner', 'admin', 'editor', 'viewer'] as const) {
      expect(navFor(PRIMARY_NAV, permissionsOf(role)).map((item) => item.id)).toContain('reports');
    }
    // A role without the key would not.
    const without = permissionsOf('viewer').filter((key) => key !== 'report.read');
    expect(navFor(PRIMARY_NAV, without).map((item) => item.id)).not.toContain('reports');
    expect(navFor(PRIMARY_NAV, []).map((item) => item.id)).not.toContain('reports');
  });

  it('keeps every entry that names no key, and the groups', () => {
    const open = PRIMARY_NAV.filter(
      (item) => item.kind === 'group' || item.permission === undefined,
    );
    expect(navFor(PRIMARY_NAV, [])).toEqual(open);
    expect(navFor(FOOTER_NAV, [])).toEqual(FOOTER_NAV);
  });

  it("checks a group's children too, and drops a group left empty", () => {
    const icon = FOOTER_NAV[0]?.icon;
    if (icon === undefined) throw new Error('the footer has no entry');
    const keyed = (id: string, permission: PermissionKey) =>
      ({ kind: 'link', id, label: id, to: `/${id}`, icon, permission }) as const;
    const group = {
      kind: 'group',
      id: 'g',
      label: 'G',
      icon,
      children: [keyed('a', 'report.read'), keyed('b', 'member.read')],
    } as const;
    expect(navFor([group], ['report.read'])).toEqual([{ ...group, children: [group.children[0]] }]);
    expect(navFor([group], [])).toEqual([]);
  });

  it('lists in sidebarLinks only what the keys allow', () => {
    expect(sidebarLinks(PERMISSION_KEYS).map((link) => link.id)).toContain('reports');
    expect(sidebarLinks([]).map((link) => link.id)).not.toContain('reports');
    expect(activeNavId('/reports/playback', [])).toBeNull();
    expect(activeNavId('/reports/playback', ['report.read'])).toBe('reports');
  });
});

describe('normalisePath', () => {
  it('drops trailing slashes and keeps the root', () => {
    expect(normalisePath('/media/')).toBe('/media');
    expect(normalisePath('/media//')).toBe('/media');
    expect(normalisePath('/')).toBe('/');
    expect(normalisePath('')).toBe('/');
  });
});

describe('isAtOrBelow', () => {
  it('matches the route and pages below it, on whole segments only', () => {
    expect(isAtOrBelow('/screens', '/screens')).toBe(true);
    expect(isAtOrBelow('/screens/new', '/screens')).toBe(true);
    expect(isAtOrBelow('/screens/', '/screens')).toBe(true);
    expect(isAtOrBelow('/screens-old', '/screens')).toBe(false);
    expect(isAtOrBelow('/', '/screens')).toBe(false);
  });
});

describe('activeNavId', () => {
  it.each([
    ['/dashboard', 'dashboard'],
    ['/media', 'media-all'],
    ['/media/', 'media-all'],
    ['/media/images', 'media-images'],
    ['/media/videos', 'media-videos'],
    ['/media/audio', 'media-audio'],
    ['/media/documents', 'media-documents'],
    ['/media/web-pages', 'media-web-pages'],
    // A media item's own page belongs to the whole library.
    ['/media/0b6f1c1e-6c1e-4b7e-9a51-0d6f3c1f2a10', 'media-all'],
    ['/apps', 'apps'],
    ['/playlists', 'playlists'],
    ['/playlists/0b6f1c1e-6c1e-4b7e-9a51-0d6f3c1f2a10', 'playlists'],
    ['/layouts', 'layouts'],
    ['/layouts/0b6f1c1e-6c1e-4b7e-9a51-0d6f3c1f2a10', 'layouts'],
    ['/schedules', 'schedules'],
    ['/schedules/0b6f1c1e-6c1e-4b7e-9a51-0d6f3c1f2a10', 'schedules'],
    ['/screens', 'screens'],
    ['/screens/new', 'screens'],
    ['/screens/0b6f1c1e-6c1e-4b7e-9a51-0d6f3c1f2a10', 'screens'],
    ['/settings', 'settings'],
    ['/settings/tags', 'settings'],
    ['/reports/playback', 'reports'],
  ])('%s is %s', (path, id) => {
    expect(activeNavId(path)).toBe(id);
  });

  it('is null where the sidebar has no entry', () => {
    expect(activeNavId('/')).toBeNull();
    expect(activeNavId('/audit')).toBeNull();
    expect(activeNavId('/users')).toBeNull();
    expect(activeNavId('/nowhere')).toBeNull();
    expect(activeNavId('/mediax')).toBeNull();
  });
});

describe('activeGroupId', () => {
  it('names the Media group on every media route and nowhere else', () => {
    expect(activeGroupId('/media')).toBe('media');
    expect(activeGroupId('/media/web-pages')).toBe('media');
    expect(activeGroupId('/media/0b6f1c1e-6c1e-4b7e-9a51-0d6f3c1f2a10')).toBe('media');
    expect(activeGroupId('/playlists')).toBeNull();
    expect(activeGroupId('/audit')).toBeNull();
  });
});

describe('navItemName', () => {
  it('says when an entry is planned', () => {
    const links = sidebarLinks(PERMISSION_KEYS);
    const audio = links.find((link) => link.id === 'media-audio');
    const playlists = links.find((link) => link.id === 'playlists');
    expect(audio === undefined ? '' : navItemName(audio)).toBe('Audio (planned)');
    expect(playlists === undefined ? '' : navItemName(playlists)).toBe('Playlists');
  });
});

describe('documentTitle', () => {
  it('puts the page before the product name', () => {
    expect(documentTitle('Playlists')).toBe('Playlists · TINNOX CMS');
    expect(documentTitle('  Foyer loop ')).toBe('Foyer loop · TINNOX CMS');
  });

  it('falls back to the product name', () => {
    expect(documentTitle('')).toBe('TINNOX CMS');
    expect(documentTitle('   ')).toBe('TINNOX CMS');
  });
});

describe('screensPathFor', () => {
  it.each([
    ['/displays', '/screens'],
    ['/displays/', '/screens/'],
    ['/displays/new', '/screens/new'],
    [
      '/displays/0b6f1c1e-6c1e-4b7e-9a51-0d6f3c1f2a10/edit',
      '/screens/0b6f1c1e-6c1e-4b7e-9a51-0d6f3c1f2a10/edit',
    ],
  ])('moves %s to %s', (from, to) => {
    expect(screensPathFor(from)).toBe(to);
  });

  it('leaves other addresses alone', () => {
    expect(screensPathFor('/displays-archive')).toBe('/displays-archive');
    expect(screensPathFor('/media/displays')).toBe('/media/displays');
    expect(screensPathFor('/screens')).toBe('/screens');
  });
});
