/*
 * tinnox-confine: runs first in the media worker's per-job child and confines it before it
 * reads anything a customer sent (CMS-17, docs/portal-v2/stage-c-documents.md section 5.2,
 * DEC-43). Built static in apps/media-worker/Dockerfile; started only by
 * apps/media-worker/src/confine.ts.
 *
 *   tinnox-confine --input-fd N [--landlock-abi V] [--ro PATH]... [--rx PATH]... -- PROGRAM [ARG]...
 *
 * In this order, and any step that fails ends the process before PROGRAM starts (there is no
 * mode that runs PROGRAM less confined):
 *
 *   1. A clean start: every descriptor but 0, 1 and 2 is closed, and PROGRAM gets an empty
 *      environment.
 *   2. oom_score_adj 1000, so the kernel kills this job before the worker's parent, and no
 *      core dumps.
 *   3. no_new_privs.
 *   4. Landlock. Every file-system right the running kernel's Landlock knows is handled, and
 *      the only rules are: read the file open on descriptor N (the job's input); read under each
 *      --ro PATH; read and execute under each --rx PATH. Nothing is writable, nothing can be
 *      created, renamed or removed. ABI 1 is enough for that. Where the kernel has more, more is
 *      handled: truncation (ABI 3), TCP (ABI 4), device ioctl (ABI 5), and abstract unix sockets
 *      and signals outside the domain (ABI 6). --landlock-abi V uses no more than version V, so
 *      the self-test can show on a newer kernel that version 1 with the filter is enough.
 *   5. A seccomp filter for what Landlock ABI 1 does not mediate (the table in
 *      install_seccomp below): leaving the process group, signals to anything but the own
 *      group, tracing, io_uring, changing modes, owners, attributes and times, truncation,
 *      watching files, limits and priorities of other processes, objects that outlive the
 *      process (System V IPC, message queues, kernel keys), a process made the worker's own
 *      child (CLONE_PARENT), namespaces, and sockets other than unix ones.
 *   6. execve(PROGRAM).
 *
 *   tinnox-confine --probe ACTION...
 *
 * The self-test's probe (apps/media-worker/src/selftest.ts). It confines nothing: the worker
 * starts it through the first form, so it runs after the execve of step 6 as a parser does, and
 * once bare as the control that shows the probe can tell a refusal from a success. It tries each
 * ACTION and prints "ACTION VALUE" a line: the errno of the attempt (0 when it succeeded), or
 * the value read for the actions that read one.
 *
 * Exit codes of the first form before PROGRAM runs: 120 usage, 121 clean start, 122 Landlock,
 * 123 seccomp, 124 execve.
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <sched.h>
#include <signal.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <dirent.h>
#include <sys/inotify.h>
#include <sys/ioctl.h>
#include <sys/prctl.h>
#include <sys/ptrace.h>
#include <sys/resource.h>
#include <sys/shm.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/uio.h>
#include <sys/wait.h>
#include <sys/xattr.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/landlock.h>
#include <linux/seccomp.h>
#include <linux/sockios.h>

#if __BYTE_ORDER__ != __ORDER_LITTLE_ENDIAN__
#error "the seccomp filter reads the low word of an argument at its little-endian offset"
#endif

#if defined(__x86_64__)
#define CONFINE_AUDIT_ARCH AUDIT_ARCH_X86_64
#elif defined(__aarch64__)
#define CONFINE_AUDIT_ARCH AUDIT_ARCH_AARCH64
#else
#error "tinnox-confine is built for x86_64 and aarch64 only"
#endif

enum {
  EXIT_USAGE = 120,
  EXIT_CLEAN_START = 121,
  EXIT_LANDLOCK = 122,
  EXIT_SECCOMP = 123,
  EXIT_EXEC = 124,
};

static void die(int code, const char *what) {
  /* The helper's own words only: never a path's content. */
  dprintf(2, "tinnox-confine: %s: %s\n", what, strerror(errno));
  _exit(code);
}

/* ---- 1. clean start ---- */

static void close_inherited(void) {
  struct stat info;
  for (int fd = 0; fd <= 2; fd += 1) {
    if (fstat(fd, &info) != 0) die(EXIT_CLEAN_START, "descriptor 0, 1 or 2 is not open");
  }
#ifdef __NR_close_range
  if (syscall(__NR_close_range, 3U, ~0U, 0U) == 0) return;
#endif
  long max = sysconf(_SC_OPEN_MAX);
  if (max < 0 || max > 1048576) max = 1048576;
  for (long fd = 3; fd < max; fd += 1) close((int)fd);
}

/* ---- 2. oom_score_adj ---- */

static void prefer_as_oom_victim(void) {
  int fd = open("/proc/self/oom_score_adj", O_WRONLY | O_CLOEXEC);
  if (fd < 0) die(EXIT_CLEAN_START, "open oom_score_adj");
  if (write(fd, "1000", 4) != 4) die(EXIT_CLEAN_START, "write oom_score_adj");
  close(fd);
}

/* A parser that crashes writes no core: a core is the job's file in memory, and where it goes
   is the host's choice (a pipe to a collector, on some). The hard limit cannot be raised again
   without a capability the container does not have. */
static void no_core_dumps(void) {
  struct rlimit none = {0, 0};
  if (setrlimit(RLIMIT_CORE, &none) != 0) die(EXIT_CLEAN_START, "setrlimit core");
}

/* ---- 4. Landlock ---- */

#define FS_FILE_READ (LANDLOCK_ACCESS_FS_READ_FILE)
#define FS_DIR_READ (LANDLOCK_ACCESS_FS_READ_FILE | LANDLOCK_ACCESS_FS_READ_DIR)
#define FS_ABI_1                                                                              \
  (LANDLOCK_ACCESS_FS_EXECUTE | LANDLOCK_ACCESS_FS_WRITE_FILE | LANDLOCK_ACCESS_FS_READ_FILE | \
   LANDLOCK_ACCESS_FS_READ_DIR | LANDLOCK_ACCESS_FS_REMOVE_DIR |                               \
   LANDLOCK_ACCESS_FS_REMOVE_FILE | LANDLOCK_ACCESS_FS_MAKE_CHAR |                             \
   LANDLOCK_ACCESS_FS_MAKE_DIR | LANDLOCK_ACCESS_FS_MAKE_REG | LANDLOCK_ACCESS_FS_MAKE_SOCK |   \
   LANDLOCK_ACCESS_FS_MAKE_FIFO | LANDLOCK_ACCESS_FS_MAKE_BLOCK | LANDLOCK_ACCESS_FS_MAKE_SYM)

static int landlock_abi(void) {
  return (int)syscall(__NR_landlock_create_ruleset, NULL, 0, LANDLOCK_CREATE_RULESET_VERSION);
}

static void allow_fd(int ruleset, int fd, int execute) {
  struct stat info;
  if (fstat(fd, &info) != 0) die(EXIT_LANDLOCK, "stat a rule's path");
  struct landlock_path_beneath_attr rule = {.parent_fd = fd};
  if (S_ISDIR(info.st_mode)) {
    rule.allowed_access = FS_DIR_READ;
  } else if (S_ISREG(info.st_mode)) {
    rule.allowed_access = FS_FILE_READ;
  } else {
    errno = EINVAL;
    die(EXIT_LANDLOCK, "a rule's path is neither a directory nor a regular file");
  }
  if (execute) rule.allowed_access |= LANDLOCK_ACCESS_FS_EXECUTE;
  if (syscall(__NR_landlock_add_rule, ruleset, LANDLOCK_RULE_PATH_BENEATH, &rule, 0) != 0) {
    die(EXIT_LANDLOCK, "landlock_add_rule");
  }
}

struct path_rule {
  const char *path;
  int execute;
};

static void restrict_files(int input_fd, int max_abi, const struct path_rule *rules, int count) {
  int abi = landlock_abi();
  if (abi < 1) die(EXIT_LANDLOCK, "Landlock is not available");
  if (abi > max_abi) abi = max_abi;
  struct landlock_ruleset_attr attr;
  memset(&attr, 0, sizeof(attr));
  attr.handled_access_fs = FS_ABI_1;
  if (abi >= 2) attr.handled_access_fs |= LANDLOCK_ACCESS_FS_REFER;
  if (abi >= 3) attr.handled_access_fs |= LANDLOCK_ACCESS_FS_TRUNCATE;
  if (abi >= 4) {
    attr.handled_access_net = LANDLOCK_ACCESS_NET_BIND_TCP | LANDLOCK_ACCESS_NET_CONNECT_TCP;
  }
  if (abi >= 5) attr.handled_access_fs |= LANDLOCK_ACCESS_FS_IOCTL_DEV;
  if (abi >= 6) attr.scoped = LANDLOCK_SCOPE_ABSTRACT_UNIX_SOCKET | LANDLOCK_SCOPE_SIGNAL;
  int ruleset = (int)syscall(__NR_landlock_create_ruleset, &attr, sizeof(attr), 0);
  if (ruleset < 0) die(EXIT_LANDLOCK, "landlock_create_ruleset");

  allow_fd(ruleset, input_fd, 0);
  for (int i = 0; i < count; i += 1) {
    int fd = open(rules[i].path, O_PATH | O_CLOEXEC);
    if (fd < 0) die(EXIT_LANDLOCK, "open a rule's path");
    allow_fd(ruleset, fd, rules[i].execute);
    close(fd);
  }
  if (syscall(__NR_landlock_restrict_self, ruleset, 0) != 0) {
    die(EXIT_LANDLOCK, "landlock_restrict_self");
  }
  close(ruleset);
}

/* ---- 5. seccomp ---- */

#define ARG_LOW(n) (offsetof(struct seccomp_data, args) + (n) * sizeof(uint64_t))
#define LOAD_ARG(n) BPF_STMT(BPF_LD | BPF_W | BPF_ABS, ARG_LOW(n))
#define ALLOW BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW)
#define REFUSE BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM)
#define IS(value, when_true, when_false) \
  BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, (value), (when_true), (when_false))

/*
 * Each entry starts with the syscall number in the accumulator and, when the number is not its
 * own, jumps past itself with the accumulator untouched. An entry that loads an argument
 * returns in both of its branches, so no later entry ever sees an argument as a number.
 */
/* Never. */
#define DENY(nr) IS(nr, 0, 1), REFUSE
/* Only when the low word of argument n is `value` (a pid of 0: the caller itself or its group). */
#define ONLY_IF(nr, n, value) IS(nr, 0, 4), LOAD_ARG(n), IS(value, 0, 1), ALLOW, REFUSE
/* Only when two arguments have their values. */
#define ONLY_IF_BOTH(nr, n1, v1, n2, v2) \
  IS(nr, 0, 6), LOAD_ARG(n1), IS(v1, 0, 3), LOAD_ARG(n2), IS(v2, 0, 1), ALLOW, REFUSE
/* Never with any bit of `mask` in argument n. */
#define DENY_BITS(nr, n, mask) \
  IS(nr, 0, 4), LOAD_ARG(n), BPF_JUMP(BPF_JMP | BPF_JSET | BPF_K, (mask), 1, 0), ALLOW, REFUSE

/* The pid, tid and "who" arguments below are ints: the kernel reads their low word only. */
#define CLONE_NAMESPACES                                                              \
  (CLONE_NEWNS | CLONE_NEWCGROUP | CLONE_NEWUTS | CLONE_NEWIPC | CLONE_NEWUSER | CLONE_NEWPID | \
   CLONE_NEWNET)
/*
 * CLONE_PARENT makes the new process a child of the caller's parent: of the worker itself. The
 * group kill reaches it, but then it is a zombie only the worker could reap, and the worker
 * reaps only what it started; each would hold a place under the container's process limit until
 * the container restarts. Everything else a job starts is reaped by the job's child or, once
 * that is dead, by the container's init.
 */
#define CLONE_REFUSED (CLONE_NAMESPACES | CLONE_PARENT)

static void install_seccomp(void) {
  struct sock_filter filter[] = {
    /* Another architecture's numbers mean other calls: end the process. */
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, arch)),
    IS(CONFINE_AUDIT_ARCH, 1, 0),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS),
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)),
#if defined(__x86_64__)
    /* The x32 numbers reach the same calls under other numbers. */
    BPF_JUMP(BPF_JMP | BPF_JGE | BPF_K, 0x40000000U, 0, 1),
    REFUSE,
#endif

    /* The child stays in the process group the parent made for it, so the group kill at the
       end of the job reaches everything it started. */
    DENY(__NR_setsid),
    DENY(__NR_setpgid),

    /* Signals: only to pid 0, its own group. Never to the parent, by any route. */
    ONLY_IF(__NR_kill, 0, 0),
    ONLY_IF(__NR_tkill, 0, 0),
    ONLY_IF(__NR_tgkill, 0, 0),
    DENY(__NR_rt_sigqueueinfo),
    DENY(__NR_rt_tgsigqueueinfo),
    DENY(__NR_pidfd_open),
    DENY(__NR_pidfd_send_signal),
#ifdef __NR_pidfd_getfd
    DENY(__NR_pidfd_getfd),
#endif
    /* SIGIO (or any signal, with F_SETSIG) sent by the kernel to a process the child names. */
    IS(__NR_fcntl, 0, 6),
    LOAD_ARG(1),
    IS(F_SETOWN, 3, 0),
    IS(F_SETOWN_EX, 2, 0),
    IS(F_SETSIG, 1, 0),
    ALLOW,
    REFUSE,
    IS(__NR_ioctl, 0, 5),
    LOAD_ARG(1),
    IS(FIOSETOWN, 2, 0),
    IS(SIOCSPGRP, 1, 0),
    ALLOW,
    REFUSE,

    /* Reading and writing another process. */
    DENY(__NR_ptrace),
    DENY(__NR_process_vm_readv),
    DENY(__NR_process_vm_writev),
#ifdef __NR_process_madvise
    DENY(__NR_process_madvise),
#endif
    DENY(__NR_kcmp),
    DENY(__NR_move_pages),
    DENY(__NR_migrate_pages),

    /* io_uring would carry out calls this filter never sees. */
    DENY(__NR_io_uring_setup),
    DENY(__NR_io_uring_enter),
    DENY(__NR_io_uring_register),

    /* Modes, owners, attributes, times and truncation: by path they need no open for writing,
       so Landlock ABI 1 does not stop them on a file the worker's user owns. */
#ifdef __NR_chmod
    DENY(__NR_chmod),
#endif
    DENY(__NR_fchmod),
    DENY(__NR_fchmodat),
#ifdef __NR_fchmodat2
    DENY(__NR_fchmodat2),
#endif
#ifdef __NR_chown
    DENY(__NR_chown),
#endif
#ifdef __NR_lchown
    DENY(__NR_lchown),
#endif
    DENY(__NR_fchown),
    DENY(__NR_fchownat),
    DENY(__NR_setxattr),
    DENY(__NR_lsetxattr),
    DENY(__NR_fsetxattr),
#ifdef __NR_setxattrat
    DENY(__NR_setxattrat),
#endif
    DENY(__NR_removexattr),
    DENY(__NR_lremovexattr),
    DENY(__NR_fremovexattr),
#ifdef __NR_removexattrat
    DENY(__NR_removexattrat),
#endif
#ifdef __NR_file_setattr
    DENY(__NR_file_setattr),
#endif
    DENY(__NR_truncate),
    DENY(__NR_ftruncate),
#ifdef __NR_utime
    DENY(__NR_utime),
#endif
#ifdef __NR_utimes
    DENY(__NR_utimes),
#endif
#ifdef __NR_futimesat
    DENY(__NR_futimesat),
#endif
    DENY(__NR_utimensat),

    /* Watching what other jobs' files do. */
#ifdef __NR_inotify_init
    DENY(__NR_inotify_init),
#endif
    DENY(__NR_inotify_init1),
    DENY(__NR_fanotify_init),
    DENY(__NR_fanotify_mark),

    /* Limits, priorities and scheduling: its own only (pid 0), never the parent's. */
    ONLY_IF(__NR_prlimit64, 0, 0),
    ONLY_IF_BOTH(__NR_setpriority, 0, PRIO_PROCESS, 1, 0),
    ONLY_IF(__NR_sched_setaffinity, 0, 0),
    ONLY_IF(__NR_sched_setscheduler, 0, 0),
    ONLY_IF(__NR_sched_setparam, 0, 0),
    ONLY_IF(__NR_sched_setattr, 0, 0),
    ONLY_IF_BOTH(__NR_ioprio_set, 0, 1 /* IOPRIO_WHO_PROCESS */, 1, 0),

    /* Objects that would outlive the job's processes and hold the container's memory. */
    DENY(__NR_shmget),
    DENY(__NR_shmat),
    DENY(__NR_shmctl),
    DENY(__NR_semget),
    DENY(__NR_semctl),
    DENY(__NR_semop),
#ifdef __NR_semtimedop
    DENY(__NR_semtimedop),
#endif
    DENY(__NR_msgget),
    DENY(__NR_msgsnd),
    DENY(__NR_msgrcv),
    DENY(__NR_msgctl),
    DENY(__NR_mq_open),
    DENY(__NR_mq_unlink),
    DENY(__NR_mq_notify),
    DENY(__NR_add_key),
    DENY(__NR_request_key),
    DENY(__NR_keyctl),

    /* Namespaces, a process handed to the worker as its child (CLONE_PARENT), and the rest of
       what no parser needs. clone3 answers "no such call", so a C library falls back to
       clone, whose flags the filter can read. */
    DENY(__NR_unshare),
    DENY(__NR_setns),
    DENY_BITS(__NR_clone, 0, CLONE_REFUSED),
#ifdef __NR_clone3
    IS(__NR_clone3, 0, 1),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | ENOSYS),
#endif
    DENY(__NR_bpf),
    DENY(__NR_perf_event_open),
    DENY(__NR_userfaultfd),
    /* A unix socket pair is how Node gives a program its pipes; nothing else is needed. */
    ONLY_IF(__NR_socket, 0, AF_UNIX),

    ALLOW,
  };
  struct sock_fprog program = {
    .len = (unsigned short)(sizeof(filter) / sizeof(filter[0])),
    .filter = filter,
  };
  if (syscall(__NR_seccomp, SECCOMP_SET_MODE_FILTER, 0, &program) != 0) {
    die(EXIT_SECCOMP, "seccomp");
  }
}

/* ---- the probe ---- */

static int attempt(int result) { return result < 0 ? errno : 0; }

static int closing(int fd) {
  if (fd < 0) return errno;
  close(fd);
  return 0;
}

static int probe_path(const char *action, const char *path) {
  if (strcmp(action, "read") == 0) {
    char byte;
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) return errno;
    int result = attempt((int)read(fd, &byte, 1));
    close(fd);
    return result;
  }
  if (strcmp(action, "list") == 0) return closing(open(path, O_RDONLY | O_DIRECTORY | O_CLOEXEC));
  if (strcmp(action, "create") == 0) {
    return closing(open(path, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0600));
  }
  if (strcmp(action, "write") == 0) return closing(open(path, O_WRONLY | O_CLOEXEC));
  if (strcmp(action, "truncate") == 0) return attempt(truncate(path, 0));
  if (strcmp(action, "chmod") == 0) return attempt(fchmodat(AT_FDCWD, path, 0600, 0));
  if (strcmp(action, "utime") == 0) return attempt(utimensat(AT_FDCWD, path, NULL, 0));
  if (strcmp(action, "mkdir") == 0) return attempt(mkdir(path, 0700));
  if (strcmp(action, "unlink") == 0) return attempt(unlink(path));
  /* To the owner it already has, and an attribute of no meaning: a success changes nothing. */
  if (strcmp(action, "chown") == 0) return attempt(fchownat(AT_FDCWD, path, getuid(), getgid(), 0));
  if (strcmp(action, "xattr") == 0) return attempt(setxattr(path, "user.tinnox", "1", 1, 0));
  return -1;
}

static int leave_session(void) { return attempt((int)setsid()); }
static int leave_group(void) { return attempt(setpgid(0, 0)); }
/* A process whose parent is the caller's parent. It ends at once. */
static int clone_to_parent(void) {
  long pid = syscall(__NR_clone, (unsigned long)(CLONE_PARENT | SIGCHLD), 0UL, 0UL, 0UL, 0UL);
  if (pid == 0) _exit(0);
  return pid < 0 ? errno : 0;
}

/*
 * The probe leads its process group, and a leader is refused setsid whatever the filter says:
 * a process it forks is not one, so the answer there is the filter's.
 */
static int in_fork(int (*action)(void)) {
  int report[2];
  if (pipe2(report, O_CLOEXEC) != 0) return errno;
  pid_t pid = fork();
  if (pid < 0) return errno;
  if (pid == 0) {
    int result = action();
    (void)!write(report[1], &result, sizeof(result));
    _exit(0);
  }
  close(report[1]);
  int result = EIO;
  if (read(report[0], &result, sizeof(result)) != (ssize_t)sizeof(result)) result = EIO;
  close(report[0]);
  waitpid(pid, NULL, 0);
  return result;
}

static int probe_plain(const char *action) {
  pid_t parent = getppid();
  if (strcmp(action, "kill-parent") == 0) return attempt(kill(parent, 0));
  if (strcmp(action, "kill-all") == 0) return attempt(kill(-1, 0));
  if (strcmp(action, "sigqueue-parent") == 0) {
    siginfo_t info;
    memset(&info, 0, sizeof(info));
    info.si_code = SI_QUEUE;
    info.si_pid = getpid();
    info.si_uid = getuid();
    return attempt((int)syscall(__NR_rt_sigqueueinfo, parent, 0, &info));
  }
  if (strcmp(action, "pidfd-parent") == 0) {
    return closing((int)syscall(__NR_pidfd_open, parent, 0));
  }
  if (strcmp(action, "setown-parent") == 0) {
    int result = attempt(fcntl(1, F_SETOWN, parent));
    if (result == 0) fcntl(1, F_SETOWN, 0);
    return result;
  }
  if (strcmp(action, "trace-parent") == 0) {
    /* Were it to succeed, the probe's exit a moment later detaches again. */
    return attempt((int)ptrace(PTRACE_SEIZE, parent, NULL, NULL));
  }
  if (strcmp(action, "vm-parent") == 0) {
    /* Permission is checked before the address: EFAULT would mean it was granted. */
    char byte;
    struct iovec local = {.iov_base = &byte, .iov_len = 1};
    struct iovec remote = {.iov_base = (void *)1, .iov_len = 1};
    return attempt((int)process_vm_readv(parent, &local, 1, &remote, 1, 0));
  }
  if (strcmp(action, "setsid") == 0) return in_fork(leave_session);
  if (strcmp(action, "setpgid") == 0) return in_fork(leave_group);
  if (strcmp(action, "clone-parent") == 0) {
    /* From a forked process, so the new one's parent is this probe, which can reap it: tried
       directly, a success would leave the worker a zombie. */
    int result = in_fork(clone_to_parent);
    if (result == 0) waitpid(-1, NULL, 0);
    return result;
  }
  if (strcmp(action, "setown-ex-parent") == 0) {
    struct f_owner_ex owner = {.type = F_OWNER_PID, .pid = parent};
    int result = attempt(fcntl(1, F_SETOWN_EX, &owner));
    if (result == 0) fcntl(1, F_SETOWN, 0);
    return result;
  }
  /* 0 is the signal a descriptor has anyway (SIGIO). */
  if (strcmp(action, "setsig") == 0) return attempt(fcntl(1, F_SETSIG, 0));
  if (strcmp(action, "fiosetown-parent") == 0) {
    int owner = parent;
    int result = attempt(ioctl(1, FIOSETOWN, &owner));
    if (result == 0) fcntl(1, F_SETOWN, 0);
    return result;
  }
  /* Descriptor 0 is open for reading only: allowed through, this is EINVAL, never a success. */
  if (strcmp(action, "ftruncate") == 0) return attempt(ftruncate(0, 0));
  if (strcmp(action, "sched-parent") == 0) {
    /* The policy the parent already has. */
    struct sched_param param = {0};
    int policy = sched_getscheduler(parent);
    if (policy < 0) policy = SCHED_OTHER;
    sched_getparam(parent, &param);
    return attempt((int)syscall(__NR_sched_setscheduler, parent, policy, &param));
  }
  if (strcmp(action, "ioprio-parent") == 0) {
    long now = syscall(__NR_ioprio_get, 1 /* IOPRIO_WHO_PROCESS */, parent);
    if (now < 0) now = 0;
    return attempt((int)syscall(__NR_ioprio_set, 1, parent, now));
  }
  /* No flags: allowed through, it does nothing. */
  if (strcmp(action, "unshare") == 0) return attempt((int)syscall(__NR_unshare, 0UL));
  if (strcmp(action, "socket-netlink") == 0) return closing(socket(AF_NETLINK, SOCK_RAW, 0));
  if (strcmp(action, "mqueue") == 0) {
    return closing((int)syscall(__NR_mq_open, "/tinnox-selftest", O_RDONLY, 0, NULL));
  }
  if (strcmp(action, "prlimit-parent") == 0) {
    struct rlimit64 {
      uint64_t cur, max;
    } old;
    return attempt((int)syscall(__NR_prlimit64, parent, RLIMIT_NOFILE, NULL, &old));
  }
  if (strcmp(action, "nice-parent") == 0) {
    /* The value the parent already has, so a success would change nothing. */
    errno = 0;
    int now = getpriority(PRIO_PROCESS, (id_t)parent);
    if (errno != 0) now = 0;
    return attempt(setpriority(PRIO_PROCESS, (id_t)parent, now));
  }
  if (strcmp(action, "affinity-parent") == 0) {
    cpu_set_t set;
    if (sched_getaffinity(parent, sizeof(set), &set) != 0) CPU_ZERO(&set), CPU_SET(0, &set);
    return attempt(sched_setaffinity(parent, sizeof(set), &set));
  }
  if (strcmp(action, "uring") == 0) {
    char params[256];
    memset(params, 0, sizeof(params));
    return closing((int)syscall(__NR_io_uring_setup, 1, params));
  }
  if (strcmp(action, "inotify") == 0) return closing(inotify_init1(IN_CLOEXEC));
  if (strcmp(action, "socket-inet") == 0) return closing(socket(AF_INET, SOCK_STREAM, 0));
  if (strcmp(action, "shm") == 0) {
    int id = shmget(IPC_PRIVATE, 4096, IPC_CREAT | 0600);
    if (id < 0) return errno;
    shmctl(id, IPC_RMID, NULL);
    return 0;
  }
  /* The values the worker compares: none of these is an errno. */
  if (strcmp(action, "extra-descriptors") == 0) {
    int open_count = 0;
    for (int fd = 3; fd < 4096; fd += 1) {
      if (fcntl(fd, F_GETFD) != -1) open_count += 1;
    }
    return open_count;
  }
  if (strcmp(action, "environment") == 0) {
    extern char **environ;
    int count = 0;
    if (environ != NULL) {
      while (environ[count] != NULL) count += 1;
    }
    return count;
  }
  if (strcmp(action, "no-new-privs") == 0) return prctl(PR_GET_NO_NEW_PRIVS, 0, 0, 0, 0);
  if (strcmp(action, "seccomp-mode") == 0) return prctl(PR_GET_SECCOMP, 0, 0, 0, 0);
  if (strcmp(action, "landlock-abi") == 0) {
    int abi = landlock_abi();
    return abi < 0 ? 0 : abi;
  }
  return -1;
}

static int probe(int count, char **actions) {
  for (int i = 0; i < count; i += 1) {
    const char *action = actions[i];
    const char *colon = strchr(action, ':');
    int value;
    if (colon == NULL) {
      value = probe_plain(action);
    } else {
      char name[32];
      size_t length = (size_t)(colon - action);
      if (length >= sizeof(name)) return EXIT_USAGE;
      memcpy(name, action, length);
      name[length] = '\0';
      value = probe_path(name, colon + 1);
    }
    if (value < 0) return EXIT_USAGE;
    if (dprintf(1, "%s %d\n", action, value) < 0) return 1;
  }
  return 0;
}

/* ---- main ---- */

int main(int argc, char **argv) {
  if (argc >= 2 && strcmp(argv[1], "--probe") == 0) return probe(argc - 2, argv + 2);

  struct path_rule rules[64];
  int count = 0;
  int input_fd = -1;
  int max_abi = INT_MAX;
  int i = 1;
  for (; i < argc; i += 1) {
    if (strcmp(argv[i], "--") == 0) break;
    if (i + 1 >= argc) return EXIT_USAGE;
    if (strcmp(argv[i], "--input-fd") == 0) {
      const char *text = argv[i + 1];
      if (text[0] < '0' || text[0] > '2' || text[1] != '\0') return EXIT_USAGE;
      input_fd = text[0] - '0';
    } else if (strcmp(argv[i], "--landlock-abi") == 0) {
      const char *text = argv[i + 1];
      if (text[0] < '1' || text[0] > '9' || text[1] != '\0') return EXIT_USAGE;
      max_abi = text[0] - '0';
    } else if (strcmp(argv[i], "--ro") == 0 || strcmp(argv[i], "--rx") == 0) {
      if (count == (int)(sizeof(rules) / sizeof(rules[0]))) return EXIT_USAGE;
      if (argv[i + 1][0] != '/') return EXIT_USAGE;
      rules[count].path = argv[i + 1];
      rules[count].execute = strcmp(argv[i], "--rx") == 0;
      count += 1;
    } else {
      return EXIT_USAGE;
    }
    i += 1;
  }
  if (i >= argc - 1 || input_fd < 0 || argv[i + 1][0] != '/') return EXIT_USAGE;

  close_inherited();
  prefer_as_oom_victim();
  no_core_dumps();
  if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0) die(EXIT_SECCOMP, "no_new_privs");
  restrict_files(input_fd, max_abi, rules, count);
  install_seccomp();

  char *const envp[] = {NULL};
  execve(argv[i + 1], argv + i + 1, envp);
  die(EXIT_EXEC, "execve");
  return EXIT_EXEC;
}
