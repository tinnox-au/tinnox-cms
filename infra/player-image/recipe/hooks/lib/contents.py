"""What a player image's file system holds, for the source tree hooks beside this folder.

  contents.py check <test|field> <policy folder> <file system> [--only <section>[,<section>]]
      Refuses a file system that is not as the policy says; without --only, by every section but
      the three of postbuild60-check-pi5 (boot, modules, firmware).
      Every refusal is a line `tinnox: <variant> build: ...`.
  contents.py record <file system> <folder>
      Writes package-names.actual and privileged.actual, in the form of the policy's lists;
      chromium-opens.actual, which check-opens.sh holds against the policy; and excluded-paths.txt,
      what the packages hold and the image does not, which a release publishes.

It reads the tree with the builder's Python and readelf, and changes nothing in it. The section
`starts` runs programs of the image, on a throwaway overlay of the tree. A file or folder it cannot
read ends it with an error.
"""

import argparse
import contextlib
import errno
import filecmp
import glob
import hashlib
import json
import os
import re
import stat
import subprocess
import tempfile
from fnmatch import fnmatchcase


def read(*path):
    with open(os.path.join(*path), encoding="utf-8") as file:
        return file.read()


def packages(fs):
    """Every entry of dpkg's record: its Package, Status and Architecture among the fields."""
    entries = []
    for stanza in read(fs, "var/lib/dpkg/status").split("\n\n"):
        fields = dict(re.findall(r"^([A-Za-z-]+): (.*)$", stanza, re.MULTILINE))
        if "Package" in fields:
            entries.append(fields)
    return entries


def package_names(fs):
    """The names of the installed packages, the kernel's release in them as <abi>."""
    releases = os.listdir(os.path.join(fs, "usr/lib/modules"))
    if len(releases) != 1:
        raise SystemExit("contents.py: /usr/lib/modules holds not one kernel's folder: %s" % " ".join(releases))
    return sorted(
        entry["Package"].replace(releases[0], "<abi>")
        for entry in packages(fs)
        if entry["Status"].split()[2] == "installed"
    )


def rules(policy, variant, name, lengths):
    """A policy file with sections: for each, the words after the build of its lines for this one.
    `lengths` has every section of the file that is wanted, and the number of words of its lines."""
    sections = {section: [] for section in lengths}
    section = None
    for number, line in enumerate(read(policy, name).splitlines(), 1):
        words = line.split("#")[0].split()
        if not words:
            continue
        header = re.fullmatch(r"\[(.*)\]", line.strip())
        if header and header[1] in lengths:
            section = header[1]
            continue
        if section is None or words[0] not in ("both", "field", "test") or len(words) != 1 + lengths[section]:
            raise SystemExit("contents.py: %s:%d is not a line of its section: %s" % (name, number, line))
        if words[0] in ("both", variant):
            sections[section].append(words[1:])
    return sections


def check_packages(fs, policy, variant):
    rule = rules(policy, variant, "packages.rules", {"status-exceptions": 2, "absent": 1, "present": 1})
    wants = dict(rule["status-exceptions"])
    installed = packages(fs)
    names = {entry["Package"] for entry in installed}
    for entry in installed:
        name = entry["Package"]
        status, reviewed = entry.get("Status"), wants.get(name, "install") + " ok installed"
        if status != reviewed:
            yield "the package %s is '%s' in dpkg's record, not '%s'" % (name, status, reviewed)
        if entry.get("Architecture") not in ("arm64", "all"):
            yield "the package %s is for %s, not for arm64 or all" % (name, entry.get("Architecture"))
    for name in sorted(wants.keys() - names):
        yield "policy/packages.rules has a status exception for %s, which is not installed" % name
    for (pattern,) in rule["absent"]:
        for name in sorted(names):
            if fnmatchcase(name, pattern):
                yield "the package %s is installed; policy/packages.rules says absent: %s" % (name, pattern)
    for (name,) in rule["present"]:
        if name not in names:
            yield "the package %s is not installed; policy/packages.rules says present" % name
    # tinnox-debian: one architecture, and apt on a device installs what a package needs, no more.
    known = read(fs, "var/lib/dpkg/arch").split() if is_file(fs, "/var/lib/dpkg/arch") else []
    if known != ["arm64"]:
        yield "dpkg's architectures are '%s', not 'arm64' alone" % " ".join(known)
    # Every line of apt's configuration that names the option: a later one would win.
    said = [
        "%s: %s" % (inside(fs, path), line)
        for path in sorted(glob.glob(fs + "/etc/apt/apt.conf.d/*") + glob.glob(fs + "/etc/apt/apt.conf"))
        for line in read(path).splitlines()
        if "install-recommends" in line.lower()
    ]
    if said != ['/etc/apt/apt.conf.d/99mmdebstrap: APT::Install-Recommends "false";']:
        yield "apt's one line about Recommends is not 99mmdebstrap's \"false\", but: %s" % (" ".join(said) or "none")


def capability(path):
    """A file's capabilities as getcap writes them, or `-`."""
    try:
        os.getxattr(path, "security.capability", follow_symlinks=False)
    except OSError as error:
        if error.errno == errno.ENODATA:
            return "-"
        raise
    said = subprocess.run(["getcap", path], stdout=subprocess.PIPE, encoding="utf-8", check=True).stdout
    return said.strip().removeprefix(path).strip()


def owners(fs, database):
    """The names in the image's own passwd or group file by number: the numbers of most groups are
    whatever was free when their package was installed."""
    return {int(line.split(":")[2]): line.split(":")[0] for line in read(fs, "etc", database).splitlines()}


def regular_files(fs, *folders):
    """The path and status of every regular file under the folders of the tree that exist (or in all
    of it), no link followed."""

    def refuse(error):
        raise error

    for top in folders or ("",):
        top = os.path.join(fs, top.lstrip("/"))
        for folder, _, files in os.walk(top, onerror=refuse) if os.path.isdir(top) else ():
            for name in files:
                path = os.path.join(folder, name)
                status = os.lstat(path)
                if stat.S_ISREG(status.st_mode):
                    yield path, status


def inside(fs, path):
    """A path of the builder as the image names it."""
    return "/" + os.path.relpath(path, fs)


def privileged(fs):
    """Every setuid file, setgid file and file with a capability: path, owner, mode, capability."""
    users, groups = owners(fs, "passwd"), owners(fs, "group")
    found = []
    for path, status in regular_files(fs):
        has = capability(path)
        if status.st_mode & (stat.S_ISUID | stat.S_ISGID) or has != "-":
            owner = "%s:%s" % (users.get(status.st_uid, status.st_uid), groups.get(status.st_gid, status.st_gid))
            mode = "%04o" % stat.S_IMODE(status.st_mode)
            found.append("\t".join((inside(fs, path), owner, mode, has)))
    return sorted(found)


def check_privileged(fs, policy, variant):
    reviewed = "privileged-%s.list" % variant
    has, may = set(privileged(fs)), set(read(policy, reviewed).splitlines())
    for line in sorted(has - may):
        yield "a file with more rights than who starts it, not in policy/%s: %s" % (reviewed, line.replace("\t", " "))
    for line in sorted(may - has):
        yield "policy/%s has a file that is not so on the image: %s" % (reviewed, line.replace("\t", " "))


def in_tree(fs, path):
    """Where a path of the image is in the tree, its links followed as the image follows them; None
    when it is not there."""
    at, left, links = fs, path.split("/"), 0
    while left:
        part = left.pop(0)
        if part in ("", "."):
            continue
        if part == "..":
            at = at if at == fs else os.path.dirname(at)
            continue
        step = os.path.join(at, part)
        if os.path.islink(step):
            links += 1
            if links > 40:
                return None
            target = os.readlink(step)
            at = fs if target.startswith("/") else at
            left = target.split("/") + left
        elif os.path.lexists(step):
            at = step
        else:
            return None
    return at


def is_file(fs, path):
    """Whether the image has a regular file with something in it there, links followed."""
    at = in_tree(fs, path)
    return at is not None and os.path.isfile(at) and os.path.getsize(at) > 0


def is_program(fs, path):
    return is_file(fs, path) and bool(os.stat(in_tree(fs, path)).st_mode & 0o111)


def found_program(fs, name):
    """Whether a program is there, by its path or by a bare name as systemd looks one up."""
    folders = ("",) if "/" in name else ("/usr/local/sbin/", "/usr/local/bin/", "/usr/sbin/", "/usr/bin/")
    return any(is_program(fs, folder + name) for folder in folders)


def library_folders(fs):
    """Where the image's dynamic linker looks: ld.so.conf's folders, then its own."""
    folders = []
    for path in sorted(glob.glob(os.path.join(fs, "etc/ld.so.conf.d/*.conf"))):
        folders += [line.strip() for line in read(path).splitlines() if line.startswith("/")]
    return folders + ["/usr/lib/aarch64-linux-gnu", "/usr/lib"]


def found_library(fs, name, folders):
    return any(is_file(fs, os.path.join(folder, name)) for folder in folders)


def dynamic(fs, paths):
    """What the ELF files among the paths ask of the dynamic linker: path, NEEDED names, RUNPATH folders."""
    elf = []
    for path in paths:
        with open(path, "rb") as file:
            if file.read(4) == b"\x7fELF":
                elf.append(path)
    # The file named twice, because readelf says which one it reads only when it gets more than one.
    said = subprocess.run(
        ["readelf", "--dynamic", "--wide", *elf, *elf[:1]], stdout=subprocess.PIPE, encoding="utf-8", check=True
    ).stdout
    parts = re.split(r"^File: (.*)\n", said, flags=re.MULTILINE)[1:-2]
    if parts[::2] != elf:
        raise SystemExit("contents.py: readelf did not read every ELF file")
    for path, part in zip(elf, parts[1::2]):
        origin = os.path.dirname(inside(fs, path))
        runpath = ":".join(re.findall(r"\((?:RUNPATH|RPATH)\).*\[(.*)\]", part))
        folders = [folder for folder in re.sub(r"\$ORIGIN|\$\{ORIGIN\}", origin, runpath).split(":") if folder]
        yield path, re.findall(r"\(NEEDED\).*\[(.*)\]", part), folders


def check_elf(fs, policy, variant):
    """Every library a program or library names (NEEDED) is there."""
    system = library_folders(fs)
    there = {}  # the answers for the linker's own folders, which most names are asked of again and again
    for path, needed, folders in dynamic(fs, [path for path, _ in regular_files(fs)]):
        for name in needed:
            if name not in there:
                there[name] = found_library(fs, name, system)
            if not there[name] and not found_library(fs, name, [*folders, os.path.dirname(inside(fs, path))]):
                yield "%s needs the library %s, which is not there" % (inside(fs, path), name)


def needs(policy, variant, section):
    """A section of runtime-needs.list: the words of its lines for this build."""
    lengths = {"dlopen": 1, "systemd-opens": 2, "chromium-opens": 2, "nss-absent": 1, "programs": 1, "exec-absent": 2}
    lengths.update({"boot": 1, "modules": 1, "firmware": 1})
    lines = rules(policy, variant, "runtime-needs.list", lengths)[section]
    for how in {words[0] for words in lines if section.endswith("-opens")} - {"required", "present", "absent"}:
        raise SystemExit("contents.py: runtime-needs.list: %s is not a class of %s" % (how, section))
    return lines


def dlopen_notes(libraries):
    """What systemd's shared library says it opens by name: for each use, the names it tries."""
    said = subprocess.run(
        ["readelf", "--string-dump=.note.dlopen", *libraries], stdout=subprocess.PIPE, encoding="utf-8", check=True
    ).stdout
    notes = [note["soname"] for found in re.findall(r"\[\{.*\}\]", said) for note in json.loads(found)]
    if not notes:
        raise SystemExit("contents.py: systemd's shared library has no .note.dlopen")
    return notes


def check_dlopen(fs, policy, variant):
    """What is opened by name, without a dependency that says so, is there."""
    folders = library_folders(fs)
    for (name,) in needs(policy, variant, "dlopen"):
        if name.startswith("/"):
            # A path; `*` stands for a version in it.
            there = any(is_file(fs, inside(fs, path)) for path in glob.glob(fs + name))
        else:
            there = found_library(fs, name, folders)
        if not there:
            yield "%s is not there; policy/runtime-needs.list says dlopen" % name
    mesa = "/usr/share/glvnd/egl_vendor.d/50_mesa.json"
    if not is_file(fs, mesa):
        yield "%s, which names Mesa's EGL library, is not there" % mesa
    else:
        vendor = json.loads(read(in_tree(fs, mesa)))["ICD"]["library_path"]
        if not found_library(fs, vendor, folders):
            yield "Mesa's EGL library %s, which 50_mesa.json names, is not there" % vendor
    systemd = "/usr/lib/aarch64-linux-gnu/systemd/libsystemd-shared-*.so"
    libraries = glob.glob(fs + systemd)
    if not libraries:
        yield "%s, which says what systemd opens by name, is not there" % systemd
        return
    classes = {name: how for how, name in needs(policy, variant, "systemd-opens")}
    notes = dlopen_notes(libraries)
    for name, how in classes.items():
        there = found_library(fs, name, folders)
        if not any(name in names for names in notes):
            yield "policy/runtime-needs.list has %s in systemd-opens, which systemd does not name" % name
        elif there == (how == "absent"):
            yield "systemd opens %s, which is %s; policy/runtime-needs.list says %s" % (name, "there" if there else "not there", how)
    for names in notes:
        if not classes.keys() & set(names):
            yield "systemd opens %s by name, which is not in policy/runtime-needs.list" % " or ".join(names)


CHROMIUM = "/usr/lib/chromium"


def in_chromium(fs, name):
    """Whether Chromium finds a file it opens by name: in its own folder, or as a library."""
    return found_library(fs, name, [CHROMIUM, *library_folders(fs)])


def chromium_opens_now(fs):
    """Every library Chromium names without needing it, and every library and list of Vulkan drivers
    in its folder: whether the image has it, and its name."""
    program = os.path.join(fs, CHROMIUM[1:], "chromium")
    ((_, needed, _),) = dynamic(fs, [program])
    with open(program, "rb") as file:
        names = {name.decode() for name in re.findall(rb"lib[A-Za-z0-9_+.-]*\.so(?:\.[0-9]+)*", file.read())}
    folder = os.listdir(os.path.dirname(program))
    names = names - set(needed) | {name for name in folder if ".so" in name or name.endswith("_icd.json")}
    return sorted("%s %s" % ("there" if in_chromium(fs, name) else "absent", name) for name in names)


def check_chromium_opens(fs, policy, variant):
    """What the policy says Chromium finds is there. A name the policy does not have, and one that
    turned up, are check-opens.sh's."""
    for how, name in needs(policy, variant, "chromium-opens"):
        if how != "absent" and not in_chromium(fs, name):
            yield "Chromium opens %s, which is not there; policy/runtime-needs.list says %s" % (name, how)


def check_nss(fs, policy, variant):
    """The libraries of /etc/nsswitch.conf's services, and the modules of /etc/pam.d, are there."""
    folders = library_folders(fs)
    services = {"files", "dns"}
    for line in read(fs, "etc/nsswitch.conf").splitlines():
        services.update(re.sub(r"\[[^]]*\]", "", line.split("#")[0].partition(":")[2]).split())
    absent = {service for (service,) in needs(policy, variant, "nss-absent")}
    for service in sorted(services | absent):
        library = "libnss_%s.so.2" % service
        there = found_library(fs, library, folders)
        if not there and service not in absent:
            yield "/etc/nsswitch.conf's service %s has no %s" % (service, library)
        elif service in absent and (there or service not in services):
            yield "policy/runtime-needs.list has the service %s in nss-absent, which is not so" % service
    for path, _ in regular_files(fs, "/etc/pam.d"):
        # A module after a leading `-` may be absent.
        for module in re.findall(r"^[^#\n-].*?([^\s\]]*pam_\w+\.so)", read(path), re.MULTILINE):
            if not is_file(fs, os.path.join("/usr/lib/aarch64-linux-gnu/security", module)):
                yield "%s names %s, which is not there" % (inside(fs, path), module)


UNITS = ("/usr/lib/systemd/system", "/etc/systemd/system", "/usr/lib/systemd/user", "/etc/systemd/user")
SCRIPTS = (
    "/usr/bin",
    "/usr/sbin",
    "/usr/libexec",
    "/usr/lib/tinnox",
    "/opt/tinnox",
    "/etc/kernel",
    "/etc/initramfs",
    "/etc/initramfs-tools",
    "/usr/share/initramfs-tools",
    "/etc/NetworkManager/dispatcher.d",
    "/usr/lib/NetworkManager/dispatcher.d",
)


def unit_programs(fs):
    """The program of every Exec line of every unit file and drop-in: the unit, and the program as
    the line names it."""
    line = re.compile(r"^[ \t]*Exec(?:Condition|Reload|(?:Start|Stop)(?:Pre|Post)?)[ \t]*=[ \t]*(\S.*)$", re.MULTILINE)
    for path, _ in regular_files(fs, *UNITS):
        for command in line.findall(read(path).replace("\\\n", " ")):
            yield inside(fs, path), command.lstrip("-@:+!| ").split()[0].strip("\"'")


def interpreters(path):
    """What the `#!` line of a file starts: its interpreter, and with env the program it looks up."""
    with open(path, "rb") as file:
        first = file.readline(256)
    if not first.startswith(b"#!"):
        return []
    words = first[2:].decode(errors="replace").split()
    if not words or os.path.basename(words[0]) != "env":
        return words[:1]
    return words[:1] + [word for word in words[1:] if not word.startswith("-") and "=" not in word][:1]


def check_programs(fs, policy, variant):
    """What units start, what scripts run under, and what nothing names, is there and may be run."""
    reviewed = {(unit, program) for unit, program in needs(policy, variant, "exec-absent")}
    absent = {(unit, program) for unit, program in unit_programs(fs) if not found_program(fs, program)}
    for unit, program in sorted(absent - reviewed):
        yield "%s starts %s, which is not there" % (unit, program)
    for unit, program in sorted(reviewed - absent):
        yield "policy/runtime-needs.list has %s of %s in exec-absent, which is not so" % (program, unit)
    for path, status in regular_files(fs, *SCRIPTS):
        for program in interpreters(path) if status.st_mode & 0o111 else ():
            if not found_program(fs, program):
                yield "%s runs under %s, which is not there" % (inside(fs, path), program)
    for (program,) in needs(policy, variant, "programs"):
        if not found_program(fs, program):
            yield "the program %s is not there; policy/runtime-needs.list says programs" % program


def check_links(fs, policy, variant):
    """No link to nothing where programs, libraries, firmware and units are looked up."""
    links = [path for name in ("vmlinuz*", "initrd.img*") for path in glob.glob(os.path.join(fs, name))]
    for top in ("usr/bin", "usr/sbin", "usr/lib/aarch64-linux-gnu", "usr/lib/firmware", "etc/alternatives", "etc/systemd"):
        for folder, folders, files in os.walk(os.path.join(fs, top)):
            links += [os.path.join(folder, name) for name in folders + files]
    for path in sorted(links):
        if os.path.islink(path) and os.readlink(path) != "/dev/null" and in_tree(fs, inside(fs, path)) is None:
            yield "%s is a link to %s, which is not there" % (inside(fs, path), os.readlink(path))


@contextlib.contextmanager
def throwaway(fs):
    """The tree as an overlay whose changes are in memory and end with it: the only place where a
    program of the image may be started."""
    with tempfile.TemporaryDirectory(prefix="tinnox-throwaway.") as own:
        subprocess.run(["mount", "-t", "tmpfs", "tmpfs", own], check=True)
        try:
            for name in ("root", "upper", "work"):
                os.mkdir(os.path.join(own, name))
            options = "lowerdir=%s,upperdir=%s/upper,workdir=%s/work" % (fs, own, own)
            subprocess.run(["mount", "-t", "overlay", "-o", options, "overlay", own + "/root"], check=True)
            try:
                yield own + "/root"
            finally:
                subprocess.run(["umount", own + "/root"], check=True)
        finally:
            subprocess.run(["umount", own], check=True)


STARTS = (
    (("/usr/lib/chromium/chromium", "--version"), "Chromium [0-9]"),
    (("/usr/bin/labwc", "--version"), "labwc [0-9]"),
    (("/usr/bin/fc-match", "-f", "%{family} %{style}", "Arial"), "Liberation Sans Regular$"),
    (("/usr/bin/fc-match", "-f", "%{family} %{style}", "system-ui"), "DejaVu Sans Book$"),
)


def check_starts(fs, policy, variant):
    """The browser and the compositor start, and the pages' fonts are the ones they were laid out with."""
    environment = {"PATH": "/usr/sbin:/usr/bin", "HOME": "/root", "LANG": "C.UTF-8"}
    with throwaway(fs) as root:
        for command, wanted in STARTS:
            ran = subprocess.run(
                ["chroot", root, *command],
                env=environment,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                encoding="utf-8",
                errors="replace",
                timeout=60,
            )
            if ran.returncode != 0 or not re.match(wanted, ran.stdout):
                said = " ".join(ran.stdout.split())[:100]
                yield "`%s` does not answer '%s': status %d, '%s'" % (" ".join(command), wanted, ran.returncode, said)


def enabled(fs):
    """What is enabled, added to a unit or masked in /etc/systemd, as postbuild10-check-variant lists
    it for the field build: the links and drop-ins below /etc/systemd/system, its masks, and
    everything below /etc/systemd/user."""
    system, user = os.path.join(fs, "etc/systemd/system"), os.path.join(fs, "etc/systemd/user")
    for folder, folders, files in os.walk(system):
        for name in folders + files:
            path = os.path.join(folder, name)
            unit = os.path.relpath(path, system)
            mask = folder == system and os.path.islink(path) and os.readlink(path) == "/dev/null"
            if mask or re.search(r"\.(wants|requires|upholds|d)/", unit):
                yield unit
    for folder, folders, files in os.walk(user):
        for name in folders + files:
            path = os.path.join(folder, name)
            if os.path.islink(path) or os.path.isfile(path):
                yield "user/" + os.path.relpath(path, user)


def units(fs, policy, name):
    """A list of the policy, the number of the user kiosk in place of <kiosk>."""
    kiosk = next(str(number) for number, user in owners(fs, "passwd").items() if user == "kiosk")
    lines = [line.split("#")[0].strip() for line in read(policy, name).splitlines()]
    return [line.replace("<kiosk>", kiosk) for line in lines if line]


def check_units(fs, policy, variant):
    """What must start is enabled; on the test build, nothing is that nobody reviewed (the field
    build's list is in postbuild10-check-variant)."""
    for unit in units(fs, policy, "units-required.list"):
        path = os.path.join("/etc/systemd/system", unit)
        if not os.path.islink(fs + path) or not is_file(fs, path):
            yield "%s is not enabled; it is in policy/units-required.list" % unit
    if variant == "test":
        for unit in sorted(set(enabled(fs)) - set(units(fs, policy, "units-allowed-test.list"))):
            yield "%s is enabled, masked or added to, and not in policy/units-allowed-test.list" % unit


def in_place(fs, path):
    """Where a path of the image is in the tree, itself and not what it links to; None when it is not
    there."""
    folder = in_tree(fs, os.path.dirname(path))
    at = os.path.join(folder or "", os.path.basename(path))
    return at if folder and os.path.lexists(at) else None


def records(fs, ending):
    """dpkg's records of one kind (list or md5sums): the package, and the record's lines."""
    for name in sorted(glob.glob(os.path.join(fs, "var/lib/dpkg/info/*." + ending))):
        yield os.path.basename(name).removesuffix("." + ending).split(":")[0], read(name).splitlines()


def packages_without(fs, ending):
    return sorted({entry["Package"] for entry in packages(fs)} - {package for package, _ in records(fs, ending)})


# The files of /etc/dpkg/dpkg.cfg.d that dpkg reads, by their names: valid_config_filename() in its
# lib/dpkg/options.c (1.22.22). It passes over any other without a word.
DPKG_READS = re.compile(r"[0-9a-zA-Z_-]+")


def filters(fs):
    """dpkg's path filters on the image, in its order: the pattern, and the line when it excludes."""
    lines = []
    for name in sorted(filter(DPKG_READS.fullmatch, os.listdir(os.path.join(fs, "etc/dpkg/dpkg.cfg.d")))):
        lines += re.findall(r"^(path-(exclude|include)=(.*))$", read(fs, "etc/dpkg/dpkg.cfg.d", name), re.MULTILINE)
    return [(pattern, line if kind == "exclude" else None) for line, kind, pattern in lines]


def excluded_by(rule, path):
    """The filter that keeps a path off the image, or None. As in dpkg, the last one that matches
    decides, and `*` matches `/` too."""
    return next((line for pattern, line in reversed(rule) if fnmatchcase(path, pattern)), None)


def trims(fs):
    return read(fs, "usr/share/tinnox/image/trims").splitlines()


def removed(fs):
    """What the hooks of trims recorded as deleted after the packages were installed: path, package, trim."""
    return [line.split("\t") for line in read(fs, "usr/share/tinnox/image/removed-paths").splitlines()]


def left_out(fs):
    """Every packaged path that is not on the image: the package, the path, and what keeps it off, a
    filter or `hook:<trim>`; None when nothing says so."""
    rule, built_with = filters(fs), trims(fs)
    hooks = {path: "hook:" + trim for path, _, trim in removed(fs) if trim in built_with}
    for package, paths in records(fs, "list"):
        for path in paths:
            if in_place(fs, path) is None:
                yield package, path, excluded_by(rule, path) or hooks.get(path)


def excluded_paths(fs):
    """left_out() as the lines of excluded-paths.txt. The first names the columns, so that the file of an
    image that lacks nothing is not empty: GitHub takes no empty file into a release."""
    yield "package\tpath\tleft out by"
    for package, path, why in left_out(fs):
        if why is None:
            raise SystemExit("contents.py: %s of the package %s went after the build's check" % (path, package))
        yield "\t".join((package, path, why))


LICENCES = ("copyright*", "LICEN[CS]E*", "NOTICE*", "*LEGAL*", "COPYING*", "AUTHORS*")


def check_paths(fs, policy, variant):
    """What a package holds is on the image, or a filter or a trim's record says why not; and what
    these say is so."""
    for package in packages_without(fs, "list"):
        yield "the package %s has no list of its files" % package
    for name in sorted(os.listdir(os.path.join(fs, "etc/dpkg/dpkg.cfg.d"))):
        if not DPKG_READS.fullmatch(name):
            yield "/etc/dpkg/dpkg.cfg.d/%s has a name that dpkg does not read, so no filter in it is in force" % name
    rule, absent = filters(fs), list(left_out(fs))
    decided = {why for _, _, why in absent}
    for package, path, why in absent:
        if why is None:
            yield "%s of the package %s is not there, and no filter or removed-paths says why" % (path, package)
    for _, line in rule:
        if line and line not in decided:
            yield "the filter %s keeps nothing off the image" % line
    for package, paths in records(fs, "list") if rule else ():
        for path in paths:
            # Only a file: dpkg keeps an excluded folder or link that a path-include may need.
            line, at = excluded_by(rule, path), in_place(fs, path)
            if line and at and stat.S_ISREG(os.lstat(at).st_mode):
                yield "%s of the package %s is there, though %s keeps it off" % (path, package, line)
    for path, _, trim in removed(fs):
        if in_place(fs, path):
            yield "removed-paths names %s, which is there" % path
        if trim not in trims(fs):
            yield "removed-paths names %s for %s, which is not a trim of this image" % (path, trim)
    # Whatever a filter says: the licences, and glibc's other names of locales.
    for package, path, _ in absent:
        licence = path.startswith("/usr/share/doc/") and any(fnmatchcase(os.path.basename(path), name) for name in LICENCES)
        if licence or path == "/usr/share/locale/locale.alias":
            yield "%s of the package %s is not there; no trim may take it" % (path, package)
    yield from check_licences(fs)


def check_licences(fs):
    """Each package's licence, those of what is on the image without a package, and the one locale."""
    for package in sorted(entry["Package"] for entry in packages(fs)):
        if not is_file(fs, "/usr/share/doc/%s/copyright" % package):
            yield "the package %s has no /usr/share/doc/%s/copyright" % (package, package)
    for path in ("/usr/lib/raspi-firmware/LICENCE.broadcom", "/boot/firmware/LICENCE.broadcom"):
        if not is_file(fs, path):
            yield "the licence of the VideoCore files, %s, is not there" % path
    # The pinned Node is no package: customize05-node installs its licence with it.
    node = in_place(fs, "/usr/share/doc/node/LICENSE")
    status = node and os.lstat(node)
    if not status or (status.st_mode, status.st_uid, status.st_gid) != (stat.S_IFREG | 0o644, 0, 0) or not status.st_size:
        yield "Node's licence, /usr/share/doc/node/LICENSE, is not a file with something in it, root's, 0644"
    if not is_file(fs, "/usr/lib/locale/C.utf8/LC_CTYPE"):
        yield "the locale C.UTF-8 has no /usr/lib/locale/C.utf8/LC_CTYPE"
    if not is_file(fs, "/etc/locale.conf") or read(fs, "etc/locale.conf") != "LANG=C.UTF-8\nLANGUAGE=C\n":
        yield "/etc/locale.conf is not exactly LANG=C.UTF-8 and LANGUAGE=C"


def check_content(fs, policy, variant):
    """A packaged file that is there is as its package brought it, by the MD5 sum that dpkg keeps of
    every file but configuration files. Not seen: where a link points, an owner, a mode."""
    reviewed = {path for (path,) in rules(policy, variant, "content-exceptions.list", {"changed": 1})["changed"]}
    changed = set()
    for package in packages_without(fs, "md5sums"):
        yield "the package %s has no MD5 sums of its files" % package
    for package, sums in records(fs, "md5sums"):
        for line in sums:
            md5, path = line.split(None, 1)
            path = "/" + path
            at = in_place(fs, path)
            if at is None:
                continue  # check_paths()'s
            if stat.S_ISREG(os.lstat(at).st_mode):
                with open(at, "rb") as file:
                    if hashlib.file_digest(file, "md5").hexdigest() == md5:
                        continue
            changed.add(path)
            if path not in reviewed:
                yield "%s is not the file that the package %s brought" % (path, package)
    for path in sorted(reviewed - changed):
        yield "policy/content-exceptions.list has %s, which is as its package brought it" % path


def kernels(fs):
    return sorted(os.listdir(os.path.join(fs, "usr/lib/modules")))


def named(fs, folder, patterns):
    """The names in a folder that match a pattern; none when it is not there."""
    at = in_tree(fs, folder)
    return {name for name in (os.listdir(at) if at else ()) if any(fnmatchcase(name, one) for one in patterns)}


def same_file(fs, path, other):
    return is_file(fs, path) and is_file(fs, other) and filecmp.cmp(in_tree(fs, path), in_tree(fs, other), shallow=False)


def check_boot(fs, policy, variant):
    """What the bootloader of a Pi 5 loads is on the boot partition, as the packages brought it. Not
    here: cmdline.txt and config.txt, which are made later and have hooks of their own."""
    for (name,) in needs(policy, variant, "boot"):
        if not is_file(fs, "/boot/firmware/" + name):
            yield "the boot partition has no %s with something in it; policy/runtime-needs.list says boot" % name
    copied = [("/boot/firmware", "/usr/lib/raspi-firmware", ("start*.elf", "fixup*.dat", "bootcode.bin"))]
    if len(kernels(fs)) == 1:  # else check_modules() refuses
        trees = "/usr/lib/modules/%s/dtb/" % kernels(fs)[0]
        copied += [
            ("/boot/firmware", trees + "broadcom", ("bcm2712*.dtb",)),
            ("/boot/firmware/overlays", trees + "overlays", ("*",)),
        ]
    for ours, theirs, patterns in copied:
        has, brought = named(fs, ours, patterns), named(fs, theirs, patterns)
        # The VideoCore files, which a Pi 5 does not load, may be on neither side.
        if not brought and theirs != "/usr/lib/raspi-firmware":
            yield "the kernel package has no %s in %s" % (" or ".join(patterns), theirs)
        for name in sorted(has | brought):
            if name not in brought:
                yield "%s is in %s and not in %s" % (name, ours, theirs)
            elif name not in has:
                yield "%s is in %s and not in %s" % (name, theirs, ours)
            elif not same_file(fs, os.path.join(ours, name), os.path.join(theirs, name)):
                yield "%s/%s is not the file in %s" % (ours, name, theirs)


def check_modules(fs, policy, variant):
    """One kernel, and every module that its own list or the policy names."""
    if len(kernels(fs)) != 1:
        yield "/usr/lib/modules holds not one kernel's folder: %s" % " ".join(kernels(fs))
        return
    folder = "/usr/lib/modules/" + kernels(fs)[0]

    def listed(name):
        """The files that one of the kernel's two lists names, in its order."""
        return [line.split(":")[0] for line in read(fs, folder[1:], name).splitlines()]

    def module(path):
        """A module's name as the kernel writes it. Two files may have one name."""
        return os.path.basename(path).split(".ko")[0].replace("-", "_")

    there = {module(path) for path in listed("modules.builtin")}  # in the kernel itself: these have no file
    for path in listed("modules.dep"):
        if is_file(fs, os.path.join(folder, path)):
            there.add(module(path))
        else:
            yield "modules.dep names %s, which is not there" % path
    for (name,) in needs(policy, variant, "modules"):
        if name.replace("-", "_") not in there:
            yield "the kernel's module %s is not there; policy/runtime-needs.list says modules" % name


def check_firmware(fs, policy, variant):
    """What the Wi-Fi driver loads for each board is there, its links followed."""
    for (path,) in needs(policy, variant, "firmware"):
        if not is_file(fs, path):
            yield "%s is not there, or leads to nothing; policy/runtime-needs.list says firmware" % path


SECTIONS = {
    "packages": check_packages,
    "priv": check_privileged,
    "paths": check_paths,
    "content": check_content,
    "elf": check_elf,
    "dlopen": check_dlopen,
    "chromium-opens": check_chromium_opens,
    "nss": check_nss,
    "programs": check_programs,
    "links": check_links,
    "starts": check_starts,
    "units": check_units,
    "boot": check_boot,
    "modules": check_modules,
    "firmware": check_firmware,
}
PI5 = ("boot", "modules", "firmware")  # run by postbuild60-check-pi5, which names them


def check(options):
    chosen = options.only.split(",") if options.only else [name for name in SECTIONS if name not in PI5]
    refused = 0
    for section in chosen:
        for problem in SECTIONS[section](options.fs, options.policy, options.variant):
            print("tinnox: %s build: %s" % (options.variant, problem), flush=True)
            refused += 1
    if refused:
        raise SystemExit(1)
    print("tinnox: %s contents (%s) checked" % (options.variant, ", ".join(chosen)))


def record(options):
    for name, lines in (
        ("package-names.actual", package_names(options.fs)),
        ("privileged.actual", privileged(options.fs)),
        ("chromium-opens.actual", chromium_opens_now(options.fs)),
        ("excluded-paths.txt", excluded_paths(options.fs)),
    ):
        with open(os.path.join(options.folder, name), "w", encoding="utf-8") as file:
            file.writelines(line + "\n" for line in lines)


parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
modes = parser.add_subparsers(required=True)
checking = modes.add_parser("check")
checking.add_argument("variant", choices=("test", "field"))
checking.add_argument("policy")
checking.add_argument("fs")
checking.add_argument("--only")
checking.set_defaults(run=check)
recording = modes.add_parser("record")
recording.add_argument("fs")
recording.add_argument("folder")
recording.set_defaults(run=record)
arguments = parser.parse_args()
arguments.run(arguments)
