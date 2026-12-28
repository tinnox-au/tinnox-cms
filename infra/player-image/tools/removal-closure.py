#!/usr/bin/env python3
# What leaves the player image with a package.
#
#   infra/player-image/tools/removal-closure.py <measure-image outdir> <package> [...]
#
# Reads package-why.tsv and packages-by-size.tsv, which measure-image.sh writes. Prints (1) the
# packages that would lose a dependency (they must go too, or the removal is a file deletion),
# (2) the packages that may lose one: a need that any of several installed packages meets breaks
# only when all of them go, and package-why.tsv marks such a need with | but does not say which
# packages share it. So a kept package with two or more of them among those that leave is named,
# not judged, and counted in no total: it breaks if package-why.tsv shows its name with | at no
# package that stays; otherwise its Depends line in dpkg's status decides. (3) the packages apt
# would then auto-remove, and the total on disk and gzipped. A study's estimate from dpkg's
# Depends, Pre-Depends and Recommends: it does not see a library that a kept program opens by
# name, and it removes nothing.
import csv, sys
d, S = sys.argv[1], set(sys.argv[2:])
sz = {r['package']: (float(r['disk_MiB']), float(r['gzip_MiB'] if r['gzip_MiB'] != '-' else 0)) for r in csv.DictReader(open(d + '/packages-by-size.tsv'), delimiter='\t')}
need, man = {p: [] for p in sz}, set()
for r in csv.DictReader((l for l in open(d + '/package-why.tsv') if l[0] != '#'), delimiter='\t'):
    p = r['package']
    if r['mark'] == 'manual': man.add(p)
    for q in r['depended_on_by'].split() if r['depended_on_by'] != '-' else []: need[q.rstrip('|')].append((p, q.endswith('|')))
    # apt keeps a recommended package too; 'recommended' keeps these out of `maybe` below
    for q in r['recommended_by'].split() if r['recommended_by'] != '-' else []: need[q.rstrip('|')].append((p, 'recommended'))
broken, todo = set(), list(S)
while todo:
    x = todo.pop()
    for q in need:
        if q not in S | broken and any(p == x and not alt for p, alt in need[q]): broken.add(q); todo.append(q)
def reach(roots, gone):
    seen, t = set(), [r for r in roots if r not in gone]
    while t:
        x = t.pop()
        if x in seen: continue
        seen.add(x); t += [p for p, _ in need[x] if p not in gone]
    return seen
base, gone = reach(man, set()), S | broken
auto = base - reach(man, gone) - gone
out = gone | auto
maybe = {q for q in need if q not in out and sum(alt is True and p in out for p, alt in need[q]) > 1}
f = lambda s: '%.1f MiB, gzip %.1f: ' % (sum(sz[p][0] for p in s), sum(sz[p][1] for p in s)) + ' '.join(sorted(s, key=lambda p: -sz[p][0]))
print('REMOVE', f(S)); print('  breaks', f(broken))
print('  may break (two or more of the packages that meet one need go; look at package-why.tsv):', ' '.join(sorted(maybe)))
print('  autoremoved', f(auto)); print('  TOTAL %.1f MiB, gzip %.1f' % tuple(sum(sz[p][i] for p in S | broken | auto) for i in (0, 1)))
