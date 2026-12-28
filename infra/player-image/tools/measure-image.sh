#!/usr/bin/env bash
# What takes the space in a finished player image. Reads the .img file, never writes to it.
#
#   infra/player-image/tools/measure-image.sh infra/player-image/out/field/tinnox-player-field.img <outdir>
#
# Needs only Docker, on Linux or on a Mac with Docker Desktop, and the base image of ../Dockerfile
# (no package is installed in it and the container has no network). The image file is bind-mounted
# read-only and its partitions are mounted read-only from it, at their byte offsets (Docker
# Desktop shows no /dev/loopNpM nodes, so `losetup -P` is of no use there). The container is
# privileged, for the loop mounts, and runs the image's own lsinitramfs: measure only an image you
# built. The output names every file of the image (of a test build, its Wi-Fi profile's too).
# A partition that cannot be mounted ends the run with status 1 before any file below is written
# (a file list or a sum without it would read like one of the whole image); <outdir> then still
# holds what it held.
#
# Environment:
#   MEASURE_DOCKER_IMAGE  the container image (default: the FROM line of ../Dockerfile; needs bash,
#                         perl, mount, gzip)
#   MEASURE_NAME          the container's name (default tinnox-measure-<process id>)
#   MEASURE_NO_GZIP=1     skip the gzip column of packages-by-size.tsv (saves about a minute)
#
# Writes into <outdir> (made if missing; files of an earlier run are replaced):
#   summary.txt           the headline numbers
#   files.tsv             every file, directory and link of every partition: path, type, mode,
#                         owner and size; no contents. `diff` two of them for what a change did
#                         to the image. Two builds of one recipe still differ in the initramfs's
#                         size, in the unit directory named after the data partition's PARTUUID,
#                         now and then in a directory's size, and in the files that hold the
#                         version (-dirty) or the build's trust files (TINNOX_TRUST_DIR)
#   partitions.txt        partition table; size/used/free/inodes; ext4 journal, reserve and so on
#   packages-by-size.tsv  every installed package, by the size of its files on the card
#   package-why.tsv       for each package: marked manual or auto, and which installed packages
#                         depend on it or recommend it, from dpkg's status (attribution)
#   du-root.txt           the root by directory, depth 1 to 4, the 300 largest
#   boot.txt              every file of the boot partition
#   special.txt           kernels, modules, firmware, doc/man/locale, Chromium, /opt/tinnox, ...
#   initrd.txt            what the initramfs files hold (best effort: uses the image's lsinitramfs)
#   unowned.txt           files over 200 KiB that no package owns, and the sum of all unowned files
#   duplicates.txt        files over 1 MiB with the same content, on the boot and root partitions
#
# How sizes are counted: "disk" is the space allocated (st_blocks), "bytes" the file length. A
# hard-linked file counts once. A package's files are its dpkg .list, with symlinked directories
# (/lib -> /usr/lib) and dpkg diversions resolved; a file that two packages list counts for the
# first in alphabetical order. A file the build deleted is not counted, so disk can be far below
# Installed-Size. "gzip" is the package's files through one `gzip -6`: near what the package adds to
# a gzip-compressed download. On a compressed root (squashfs, erofs) st_blocks is not the space
# used on the card: compare partitions.txt then.
set -euo pipefail

[ $# -eq 2 ] || { echo "usage: measure-image.sh <image.img> <outdir>" >&2; exit 64; }
[ -f "$1" ] || { echo "measure-image.sh: no image file $1" >&2; exit 1; }
command -v docker > /dev/null || { echo "measure-image.sh: docker not found" >&2; exit 1; }
image=$(cd "$(dirname "$1")" && pwd -P)/$(basename "$1")
dockerfile=$(dirname "$0")/../Dockerfile
base=${MEASURE_DOCKER_IMAGE:-$(sed -n 's/^FROM \([^ ]*\).*/\1/p' "$dockerfile")}
[ -n "$base" ] || { echo "measure-image.sh: no FROM line in $dockerfile" >&2; exit 1; }
mkdir -p "$2"
out=$(cd "$2" && pwd -P)
name=${MEASURE_NAME:-tinnox-measure-$$}
work=$(mktemp -d "$out/.measure.XXXXXX")
trap 'rm -rf "$work"' EXIT

cat > "$work/in-container.sh" <<'IN_CONTAINER'
#!/bin/bash
set -euo pipefail
# The container's /dev is its own: give it nodes for loop devices made after it started.
for i in $(seq 0 63); do [ -e "/dev/loop$i" ] || mknod "/dev/loop$i" b 7 "$i"; done
cleanup() { cd /; umount /mnt/root/tmp /mnt/root/dev 2> /dev/null || true
  for m in /mnt/p*; do umount "$m" 2> /dev/null || true; done; umount /mnt/root /mnt/boot 2> /dev/null || true; }
trap cleanup EXIT
mkdir -p /mnt/root /mnt/boot
# number, start byte, length, type: of an MBR (primary partitions) or a GPT.
perl - /image.img > /run/parts.tsv <<'PERL'
open my $f, '<:raw', $ARGV[0] or die "open: $!"; read($f, my $m, 512) == 512 or die "short image";
substr($m, 510, 2) eq "\x55\xaa" or die "no partition table\n";
my @e = map { [unpack 'C a3 C a3 V V', substr($m, 446 + 16 * $_, 16)] } 0 .. 3;
if (grep { $_->[2] == 0xee } @e) {
  seek $f, 512, 0; read $f, my $h, 92; substr($h, 0, 8) eq 'EFI PART' or die "bad GPT\n";
  my ($lba, $n, $sz) = unpack 'Q< V V', substr($h, 72, 16);
  for my $i (0 .. $n - 1) {
    seek $f, $lba * 512 + $i * $sz, 0; read $f, my $p, $sz;
    next if substr($p, 0, 16) eq "\0" x 16;
    my ($a, $b) = unpack 'Q< Q<', substr($p, 32, 16);
    printf "%d\t%d\t%d\tgpt\n", $i + 1, $a * 512, ($b - $a + 1) * 512;
  }
} else {
  for my $i (0 .. 3) { my $e = $e[$i]; next unless $e->[2];
    printf "%d\t%d\t%d\t0x%02x\n", $i + 1, $e->[4] * 512, $e->[5] * 512, $e->[2]; }
}
PERL
rootp= bootp=
: > /run/mounted.tsv
while IFS=$'\t' read -r n start size type; do
  mkdir -p "/mnt/p$n"
  mounted=
  # noload: an ext4 journal is not replayed (it could not be, on a read-only file).
  for o in ",noload" ""; do
    if mount -o "ro,loop,offset=$start,sizelimit=$size$o" /image.img "/mnt/p$n" 2> "/run/mount.$n"; then mounted=yes; break; fi
  done
  if [ -z "$mounted" ]; then
    echo "measure-image.sh: partition $n not mounted: $(tr '\n' ' ' < "/run/mount.$n")" >&2
    echo "measure-image.sh: nothing measured: without partition $n the output would not be the whole image's" >&2
    exit 1
  fi
  fs=$(awk -v m="/mnt/p$n" '$2 == m { print $3 }' /proc/mounts)
  role=other
  if [ -z "$rootp" ] && [ -e "/mnt/p$n/usr/bin" ] && [ -e "/mnt/p$n/etc" ]; then role=root rootp=$n
  elif [ -z "$bootp" ] && [ "$fs" = vfat ]; then role=boot bootp=$n; fi
  printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$n" "$start" "$size" "$type" "$fs" "$role" >> /run/mounted.tsv
done < /run/parts.tsv
[ -n "$rootp" ] || { echo "measure-image.sh: no partition holds a root file system" >&2; exit 1; }
[ -n "$bootp" ] || echo "measure-image.sh: no boot (vfat) partition found" >&2
mount --bind "/mnt/p$rootp" /mnt/root
[ -z "$bootp" ] || mount --bind "/mnt/p$bootp" /mnt/boot
grep -q ' /mnt/root [^ ]* ro' /proc/mounts || { echo "measure-image.sh: the root is not mounted read-only" >&2; exit 1; }
perl /work/measure.pl

# What the initramfs files hold, listed with the image's own lsinitramfs in a chroot. The tmpfs
# and /dev below are mounts of this container, over directories of the image, not writes to it.
{
  if [ -x /mnt/root/usr/bin/lsinitramfs ] && mount -t tmpfs tmpfs /mnt/root/tmp && mount --rbind /dev /mnt/root/dev; then
    shopt -s nullglob
    for i in /mnt/boot/initramfs* /mnt/boot/initrd* /mnt/root/boot/initrd*; do
      [ -f "$i" ] && [ ! -L "$i" ] || continue
      cp "$i" /mnt/root/tmp/i
      echo "== ${i#/mnt/}: $(stat -c %s "$i") bytes compressed; magic $(head -c 4 "$i" | od -An -tx1)"
      if chroot /mnt/root /usr/bin/env PATH=/usr/sbin:/usr/bin TMPDIR=/tmp lsinitramfs -l /tmp/i > /run/initrd.list 2> /run/initrd.err; then
        awk '$1 ~ /^-/ { n++; s += $5; p = $9; k = split(p, a, "/"); d = a[1]; for (j = 2; j <= 3 && j < k; j++) d = d "/" a[j]; t[d] += $5
               if (p ~ /\/modules\//) m += $5; if (p ~ /\/firmware\//) f += $5 }
             END { printf "%d files, %.1f MiB unpacked; modules %.1f MiB, firmware %.1f MiB\n-- by directory (bytes)\n", n, s / 1048576, m / 1048576, f / 1048576
                   for (d in t) printf "%12d  %s\n", t[d], d | "sort -rn" }' /run/initrd.list
        echo "-- the 80 largest files (bytes)"
        awk '$1 ~ /^-/ { printf "%12d  %s\n", $5, $9 }' /run/initrd.list | sort -rn | sed -n 1,80p
      else echo "lsinitramfs failed: $(tail -n 2 /run/initrd.err)"; fi
      echo
    done
  else echo "no lsinitramfs in the image: not listed"; fi
} > /out/initrd.txt 2>&1
umount -l /mnt/root/dev 2> /dev/null || true
umount /mnt/root/tmp 2> /dev/null || true
IN_CONTAINER

cat > "$work/measure.pl" <<'MEASURE_PL'
use strict; use warnings; no warnings 'recursion';
my ($R, $B, $O) = ('/mnt/root', '/mnt/boot', '/out');
my $MiB = 1048576;
sub out { my ($n) = @_; open my $h, '>', "$O/$n" or die "$O/$n: $!"; $h }
sub mib { sprintf '%.2f', $_[0] / $MiB }
sub slurp { my ($p) = @_; open my $h, '<', $p or return; local $/; my $s = <$h>; $s }

# ---- partitions
my $P = out('partitions.txt');
print $P "image file: ", -s '/image.img', " bytes (", mib(-s '/image.img'), " MiB)\n\n";
print $P join("\t", qw(part role fs start_MiB size_MiB fs_size_MiB used_MiB free_MiB avail_MiB inodes inodes_used files_disk_MiB)), "\n";
my (@parts, %disk);
my $F = out('files.tsv'); print $F join("\t", qw(part path type mode owner size)), "\n";
my %type = (0100000 => 'f', 0040000 => 'd', 0120000 => 'l', 0020000 => 'c', 0060000 => 'b', 0010000 => 'p', 0140000 => 's');
for (split /\n/, slurp('/run/mounted.tsv')) {
  my ($n, $start, $size, $type, $fs, $role) = split /\t/;
  my @c = ($n, $role, "$fs($type)", mib($start), mib($size));
  my @d = split ' ', (split /\n/, `df -B1 --output=size,used,avail,itotal,iused /mnt/p$n`)[1];
  push @c, mib($d[0]), mib($d[1]), mib($d[0] - $d[1]), mib($d[2]), @d[3, 4];
  push @parts, { n => $n, fs => $fs, role => $role, size => $size, used => $d[1], offset => $start };
  my $t = 0; my %s;
  walk("/mnt/p$n", '', sub { my ($p, $st) = @_; $t += $st->[12] * 512 unless $s{$st->[1]}++;
    print $F join("\t", $role, $p, $type{$st->[2] & 0170000} // '?', sprintf('%04o', $st->[2] & 07777), "$st->[4]:$st->[5]", $st->[7]), "\n" });
  $disk{$role} = $t; push @c, mib($t);
  print $P join("\t", @c), "\n";
}
print $P "\nused_MiB is df's: on ext4 it holds the journal and other metadata but not the static\n",
  "overhead df subtracts from fs_size_MiB. files_disk_MiB is the sum over the files.\n";
open my $img, '<:raw', '/image.img' or die;
for my $p (grep { $_->{fs} eq 'ext4' } @parts) {
  seek $img, $p->{offset} + 1024, 0; read $img, my $s, 1024;
  my ($ino, $blk, $res, $fb, $fi, undef, $lb) = unpack 'V7', $s;
  my $bs = 1024 << $lb; my ($bpg, undef, $ipg) = unpack 'V3', substr($s, 32, 12);
  my $isz = unpack 'v', substr($s, 88, 2); my @j = unpack 'V17', substr($s, 0x10C, 68);
  printf $P "\next4 partition %d (%s): %d blocks of %d; free %.1f MiB; reserved for root %.1f MiB; %d inodes of %d bytes (tables %.1f MiB), %d free; journal %.1f MiB\n",
    $p->{n}, $p->{role}, $blk, $bs, $fb * $bs / $MiB, $res * $bs / $MiB, $ino, $isz, $ino * $isz / $MiB, $fi, $j[16] / $MiB;
}
close $P; close $F;

# ---- the root, walked once
sub walk { my ($base, $rel, $cb, $dev) = @_;
  my $d = "$base$rel"; my @st = lstat $d or return; $dev //= $st[0]; return if $st[0] != $dev;
  $cb->($rel eq '' ? '/' : $rel, \@st);
  return unless (($st[2] & 0170000) == 0040000);
  opendir my $h, $d or return; my @e = sort grep { $_ ne '.' && $_ ne '..' } readdir $h; closedir $h;
  walk($base, "$rel/$_", $cb, $dev) for @e }
my (%f, %seen, %du, $total, $files);     # %f: path => [disk, bytes, inode, regular]
walk($R, '', sub { my ($p, $st) = @_;
  my $disk = $seen{$st->[1]}++ ? 0 : $st->[12] * 512; my $m = $st->[2] & 0170000;
  $f{$p} = [$disk, $st->[7], $st->[1], $m == 0100000 ? 1 : 0, $m == 0040000 ? 1 : 0];
  $total += $disk; $files++ if $m != 0040000;
  $du{'/'} += $disk; next_dirs($p, $m == 0040000, $disk) if $p ne '/' });
sub next_dirs { my ($p, $isdir, $disk) = @_; my @c = split m{/}, $p; shift @c; pop @c unless $isdir;
  my $q = ''; for (@c) { $q .= "/$_"; $du{$q} += $disk } }
my @paths = sort keys %f;
sub du { $du{$_[0]} // 0 }
sub depth { my $n = () = $_[0] =~ m{/}g; $_[0] eq '/' ? 0 : $n }

my $D = out('du-root.txt'); print $D "MiB on disk\tdepth\tdirectory (the 300 largest, depth 1 to 4; hard links counted once)\n";
my @big = sort { $du{$b} <=> $du{$a} || $a cmp $b } grep { depth($_) <= 4 } keys %du;
print $D join("\t", mib($du{$_}), depth($_), $_), "\n" for grep { defined } @big[0 .. ($#big < 299 ? $#big : 299)]; close $D;

# ---- packages
my %dircache;
sub canon { my ($p, $deep) = @_; $deep //= 0; return $p if $deep > 20;   # resolve symlinked parents
  my ($d, $b) = $p =~ m{^(.*)/([^/]*)$}; return $p unless defined $d && $d ne '';
  return "$dircache{$d}/$b" if exists $dircache{$d};
  my $c = canon($d, $deep + 1);
  if (-l "$R$c") { my $l = readlink "$R$c"; my ($pd) = $c =~ m{^(.*)/};
    my $t = $l =~ m{^/} ? $l : "$pd/$l"; my @o; for (split m{/}, $t) { next if $_ eq '' || $_ eq '.'; if ($_ eq '..') { pop @o } else { push @o, $_ } }
    $c = canon('/' . join('/', @o), $deep + 1) }
  $dircache{$d} = $c; "$c/$b" }
my (%pkg, %prov); my $status = slurp("$R/var/lib/dpkg/status");
warn "measure-image.sh: no dpkg status in the image: no package figures\n" unless defined $status;
for (split /\n\n+/, $status // '') { my %h; my $k; for (split /\n/) { if (/^(\S+?):\s*(.*)$/) { $k = $1; $h{$k} = $2 } }
  next unless ($h{Status} // '') =~ / installed$/; $pkg{$h{Package}} = \%h;
  for my $v (split /,\s*/, $h{Provides} // '') { $v =~ s/[\s(].*//; push @{$prov{$v}}, $h{Package} } }
my %auto; for (split /\n\n+/, slurp("$R/var/lib/apt/extended_states") // '') {
  my ($n) = /^Package: (\S+)/m; $auto{$n} = 1 if defined $n && /^Auto-Installed: 1/m }
my %div; { my @l = split /\n/, slurp("$R/var/lib/dpkg/diversions") // ''; while (my ($a, $b, $c) = splice @l, 0, 3) { $div{$a} = [$b, $c] if defined $c } }
my %owner;
for my $n (sort keys %pkg) {
  my ($l) = grep { -e } "$R/var/lib/dpkg/info/$n.list", "$R/var/lib/dpkg/info/$n:$pkg{$n}{Architecture}.list";
  my $z = $pkg{$n}{_} = { disk => 0, bytes => 0, n => 0, missing => 0, files => [] };
  $z->{nolist} = 1, next unless $l;
  for my $p (split /\n/, slurp($l)) { next if $p eq '/.' || $p eq '';
    $p = $div{$p}[0] if $div{$p} && $div{$p}[1] ne $n; my $c = canon($p); my $e = $f{$c};
    if (!$e) { $z->{missing}++; next } next if $e->[4]; next if $owner{$c}; $owner{$c} = $n;
    $z->{disk} += $e->[0]; $z->{bytes} += $e->[1] if $e->[3]; $z->{n}++; push @{$z->{files}}, $c if $e->[3] && $e->[0] } }
unless ($ENV{MEASURE_NO_GZIP}) { for my $n (keys %pkg) { my $z = $pkg{$n}{_};
  if (!@{$z->{files}}) { $z->{gz} = 0; next }
  open my $h, '>', '/run/files' or die; print $h map { "$R$_\0" } @{$z->{files}}; close $h;
  ($z->{gz}) = `xargs -0 cat < /run/files | gzip -6 | wc -c` =~ /(\d+)/ } }
my @p = sort { $pkg{$b}{_}{disk} <=> $pkg{$a}{_}{disk} || $a cmp $b } keys %pkg;
my $T = out('packages-by-size.tsv');
print $T join("\t", qw(package disk_MiB gzip_MiB installed_size_MiB bytes files missing_files priority section essential mark version)), "\n";
my ($sd, $si, $sg) = (0, 0, 0);
for my $n (@p) { my $h = $pkg{$n}; my $z = $h->{_}; my $is = ($h->{'Installed-Size'} // 0) * 1024; $sd += $z->{disk}; $si += $is; $sg += $z->{gz} // 0;
  print $T join("\t", $n, mib($z->{disk}), defined $z->{gz} ? mib($z->{gz}) : '-', mib($is), $z->{bytes}, $z->{n}, $z->{missing}, $h->{Priority} // '-', $h->{Section} // '-',
    ($h->{Essential} // 'no') . (($h->{'Protected'} // '') eq 'yes' ? ',protected' : ''), $auto{$n} ? 'auto' : 'manual', $h->{Version}), "\n" }
close $T;
my (%dep, %rec);
for my $n (keys %pkg) { for my $x (['Depends', \%dep], ['Pre-Depends', \%dep], ['Recommends', \%rec]) {
  for my $g (split /,\s*/, $pkg{$n}{$x->[0]} // '') { my @a = map { s/[\s(:].*//r } split /\s*\|\s*/, $g; my %t;
    for my $a (@a) { $t{$_} = 1 for ($pkg{$a} ? $a : ()), @{$prov{$a} // []} }
    my $s = keys %t > 1 ? '|' : ''; $x->[1]{$_}{"$n$s"} = 1 for grep { $_ ne $n } keys %t } } }
my $W = out('package-why.tsv');
print $W "# name| = one of several installed alternatives satisfies it. mark: auto/manual as apt recorded it (the builder may mark all manual)\n",
  join("\t", qw(package disk_MiB mark depended_on_by recommended_by)), "\n";
print $W join("\t", $_, mib($pkg{$_}{_}{disk}), $auto{$_} ? 'auto' : 'manual', join(' ', sort keys %{$dep{$_} // {}}) || '-', join(' ', sort keys %{$rec{$_} // {}}) || '-'), "\n" for @p;
close $W;

# ---- boot
my ($bt, %bseen) = (0); my @b;
if (-d "$B/." && grep { $_->{role} eq 'boot' } @parts) { walk($B, '', sub { my ($p, $st) = @_; return if ($st->[2] & 0170000) == 0040000; push @b, [$st->[7], $p]; $bt += $st->[7] }) }
my $H = out('boot.txt'); printf $H "%d files, %.2f MiB\nbytes\tMiB\tfile\n", scalar @b, $bt / $MiB;
print $H join("\t", $_->[0], mib($_->[0]), $_->[1]), "\n" for sort { $b->[0] <=> $a->[0] || $a->[1] cmp $b->[1] } @b; close $H;

# ---- special
my $S = out('special.txt'); sub sec { print $S "\n== $_[0]\n" }
sub kids { my ($d, $n, $deep) = @_; $deep //= 1; my $k = depth($d) + $deep; my %t;   # entries below $d to a depth, by disk size
  for my $p (@paths) { next unless index($p, "$d/") == 0; my $e = $f{$p}; next if depth($p) > $k; $t{$p} = $e->[4] ? du($p) : $e->[0] }
  my @k = sort { $t{$b} <=> $t{$a} || $a cmp $b } keys %t; my $all = @k; splice @k, $n if @k > $n;
  printf $S "%10s MiB  %s%s\n", mib($t{$_}), $_, $f{$_}[4] ? '/' : '' for @k; print $S "  ... and ", $all - @k, " more\n" if $all > @k }
sub one { my ($p) = @_; $p = canon($p); my $e = $f{$p}; printf $S "%10s MiB  %s%s\n", !$e ? '-' : mib($e->[4] ? du($p) : $e->[0]), $p, $e ? '' : ' (absent)' }
sub filesin { my ($re, $n) = @_; my @k = sort { $f{$b}[0] <=> $f{$a}[0] || $a cmp $b } grep { $f{$_}[3] && $_ =~ $re } @paths; my $s = 0; $s += $f{$_}[0] for @k;
  printf $S "%d files, %s MiB\n", scalar @k, mib($s); printf $S "%10s MiB  %s  [%s]\n", mib($f{$_}[0]), $_, $owner{$_} // 'no package' for @k[0 .. ($#k < $n - 1 ? $#k : $n - 1)] }
print $S "MiB on disk throughout; hard links counted once.\n";
sec('kernels and /boot'); one($_) for grep { m{^/boot/[^/]+$} } @paths;
my @kv = grep { m{^/usr/lib/modules/[^/]+$} } @paths;
sec('/usr/lib/modules, by kernel'); one($_) for @kv;
for (@kv) { sec("$_ (depth 3, top 60)"); kids($_, 60, 3); sec("$_: the 40 largest modules"); filesin(qr{^\Q$_\E/.*\.ko}, 40) }
sec('/usr/lib/firmware'); one('/usr/lib/firmware'); kids('/usr/lib/firmware', 60);
sec('/usr/share, chosen'); one("/usr/share/$_") for qw(doc man locale info icons fonts zoneinfo i18n X11 mime bash-completion lintian perl perl5 python3 alsa glib-2.0 gtk-3.0 themes libdrm vulkan drirc.d initramfs-tools);
sec('/usr/share, all (top 40)'); kids('/usr/share', 40);
sec('/usr/share/fonts, by directory'); kids('/usr/share/fonts', 40, 3);
sec('/usr/share/icons, by theme'); kids('/usr/share/icons', 20);
sec('locale archive and C locales'); kids('/usr/lib/locale', 10);
sec('Chromium'); one('/usr/lib/chromium'); one('/usr/share/chromium');
{ my $l = 0; my $n = 0; for (@paths) { if (m{^/usr/lib/chromium/locales/}) { $l += $f{$_}[0]; $n++ } } print $S "locales: $n files, ", mib($l), " MiB\n" } filesin(qr{^/usr/(lib|share)/chromium/(?!locales/)}, 60);
sec('Chromium locales, 10 largest'); filesin(qr{^/usr/lib/chromium/locales/}, 10);
sec('apt, dpkg, caches, logs'); one($_) for qw(/var/lib/apt /var/lib/apt/lists /var/cache /var/cache/apt /var/cache/debconf /var/cache/ldconfig /var/cache/man /var/cache/fontconfig /var/lib/dpkg /var/lib/dpkg/info /var/log /var/lib/systemd /var/backups);
kids('/var/lib', 15); kids('/var/cache', 15);
sec('/opt/tinnox (depth 3)'); one('/opt/tinnox'); kids('/opt/tinnox', 60, 3);
sec('interpreters'); one($_) for grep { m{^/usr/lib/python3[^/]*$} || m{^/usr/share/perl[^/]*$} || m{^/usr/share/python3[^/]*$} || m{^/usr/lib/aarch64-linux-gnu/perl[^/]*$} || $_ eq '/usr/bin/node' } @paths;
sec('/usr/bin and /usr/sbin, 40 largest'); filesin(qr{^/usr/s?bin/}, 40);
sec('/usr/lib/aarch64-linux-gnu, 80 largest entries'); one('/usr/lib/aarch64-linux-gnu'); kids('/usr/lib/aarch64-linux-gnu', 80);
sec('/usr/lib and /usr/libexec, 30 largest entries'); kids('/usr/lib', 30); one('/usr/libexec'); kids('/usr/libexec', 15);
sec('development and static files'); filesin(qr{^/usr/include/|\.a$|\.la$|/pkgconfig/}, 10);
for my $p (grep { $_->{role} eq 'other' } @parts) { sec("partition $p->{n} ($p->{fs}): contents");
  walk("/mnt/p$p->{n}", '', sub { my ($q, $st) = @_; printf $S "%12d  %06o %d:%d  %s\n", $st->[7], $st->[2], $st->[4], $st->[5], $q }) }
close $S;

# ---- unowned
my ($un, $ut) = (0, 0); my (@u, %ud); for my $p (@paths) { my $e = $f{$p}; next if $e->[4] || $owner{$p}; $un++; $ut += $e->[0];
  my ($d) = $p =~ m{^(/[^/]+(?:/[^/]+){0,2})/}; $ud{$d // '/'} += $e->[0]; push @u, $p if $e->[3] && $e->[1] > 200 * 1024 }
my $U = out('unowned.txt'); printf $U "%d files owned by no package, %s MiB\n\n== by directory (depth 3, top 30), MiB\n", $un, mib($ut);
{ my @k = sort { $ud{$b} <=> $ud{$a} || $a cmp $b } keys %ud; splice @k, 30 if @k > 30; printf $U "%10s  %s\n", mib($ud{$_}), $_ for @k }
print $U "\n== files over 200 KiB, MiB\n"; printf $U "%10s  %s\n", mib($f{$_}[0]), $_ for sort { $f{$b}[0] <=> $f{$a}[0] || $a cmp $b } @u; close $U;

# ---- duplicates
my %sz; for (@paths) { push @{$sz{$f{$_}[1]}}, ["$R$_", $f{$_}[2]] if $f{$_}[3] && $f{$_}[0] && $f{$_}[1] > $MiB } push @{$sz{$_->[0]}}, ["$B$_->[1]", "b$_->[1]"] for grep { $_->[0] > $MiB } @b;
my %sum; for my $s (grep { @{$sz{$_}} > 1 } keys %sz) { for (@{$sz{$s}}) { open my $h, '-|', 'sha256sum', $_->[0] or die; my ($x) = split ' ', <$h>; push @{$sum{"$s $x"}}, $_->[0] } }
my $X = out('duplicates.txt'); my $waste = 0; my @g = sort { (split / /, $b)[0] <=> (split / /, $a)[0] || $a cmp $b } grep { @{$sum{$_}} > 1 } keys %sum;
$waste += (split / /, $_)[0] * (@{$sum{$_}} - 1) for @g; printf $X "%d groups of files over 1 MiB with the same content; the extra copies are %s MiB\n(hard links are not listed; paths under root/ and boot/ partitions)\n", scalar @g, mib($waste);
for (@g) { my ($s) = split / /; print $X "\n", mib($s), " MiB each\n"; print $X "  ", s{^/mnt/}{}r, "\n" for @{$sum{$_}} } close $X;

# ---- summary
my $Y = out('summary.txt'); my $ex = sub { my ($re) = @_; my $s = 0; for (@paths) { $s += $f{$_}[0] if $_ =~ $re } mib($s) };
printf $Y "image file              %10s MiB\n", mib(-s '/image.img');
printf $Y "partition %d %-6s     %10s MiB, files %s MiB\n", $_->{n}, $_->{role}, mib($_->{size}), mib($disk{$_->{role}} // 0) for @parts;
printf $Y "root: files on disk     %10s MiB in %d files\n", mib($total), $files;
printf $Y "root: %d packages      %10s MiB on disk (Installed-Size says %s; gzip %s)\n", scalar @p, mib($sd), mib($si), $ENV{MEASURE_NO_GZIP} ? '-' : mib($sg);
printf $Y "root: no package        %10s MiB\n", mib($ut);
printf $Y "boot: files             %10s MiB\n", mib($bt);
printf $Y "%-24s%10s MiB\n", @$_ for ['modules', $ex->(qr{^/usr/lib/modules/})], ['firmware', $ex->(qr{^/usr/lib/firmware/})], ['/boot on the root', $ex->(qr{^/boot/})], ['Chromium', $ex->(qr{^/usr/(lib|share)/chromium/})],
  ['doc', $ex->(qr{^/usr/share/doc/})], ['man', $ex->(qr{^/usr/share/man/})], ['locale', $ex->(qr{^/usr/share/locale/})], ['apt lists and caches', $ex->(qr{^/var/(lib/apt|cache)/})], ['dpkg database', $ex->(qr{^/var/lib/dpkg/})];
print $Y "\n30 largest packages (MiB on disk, gzip)\n"; printf $Y "%10s %8s  %s\n", mib($pkg{$_}{_}{disk}), defined $pkg{$_}{_}{gz} ? mib($pkg{$_}{_}{gz}) : '-', $_ for @p[0 .. ($#p < 29 ? $#p : 29)]; close $Y;
MEASURE_PL

docker run --rm --name "$name" --network none --privileged \
  -e MEASURE_NO_GZIP="${MEASURE_NO_GZIP:-}" \
  --mount "type=bind,source=$image,target=/image.img,readonly" \
  --mount "type=bind,source=$work,target=/work,readonly" \
  --mount "type=bind,source=$out,target=/out" \
  "$base" bash /work/in-container.sh
echo "measured $image into $out"
