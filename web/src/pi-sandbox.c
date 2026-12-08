#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/landlock.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <linux/audit.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>

// Unprivileged, deny-by-default filesystem policy, inherited by all descendants.
// Never continue unsandboxed when the kernel or a required rule is unavailable.
static void fail(void) { perror("Pi sandbox unavailable"); _exit(126); }
static void rule(int fd, const char *path, uint64_t access) {
  int file = open(path, O_PATH | O_CLOEXEC);
  if (file < 0) fail();
  struct stat st;
  if (fstat(file, &st)) fail();
  if (!S_ISDIR(st.st_mode)) access &= ~(LANDLOCK_ACCESS_FS_READ_DIR | LANDLOCK_ACCESS_FS_REMOVE_DIR | LANDLOCK_ACCESS_FS_MAKE_DIR | LANDLOCK_ACCESS_FS_MAKE_REG | LANDLOCK_ACCESS_FS_REMOVE_FILE | LANDLOCK_ACCESS_FS_REFER);
  struct landlock_path_beneath_attr attr = {.allowed_access = access, .parent_fd = file};
  if (syscall(SYS_landlock_add_rule, fd, LANDLOCK_RULE_PATH_BENEATH, &attr, 0)) fail();
  close(file);
}
#define DENY(call) BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_##call, 0, 1), BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM)
static void process_policy(int offline) {
  struct sock_filter code[] = {
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, arch)),
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, AUDIT_ARCH_X86_64, 1, 0),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS),
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)),
    BPF_JUMP(BPF_JMP | BPF_JGE | BPF_K, 0x40000000, 0, 1),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS),
    DENY(ptrace), DENY(process_vm_readv), DENY(process_vm_writev), DENY(pidfd_getfd),
    DENY(kill), DENY(tkill), DENY(pidfd_send_signal), DENY(mount), DENY(umount2),
    DENY(unshare), DENY(setns), DENY(bpf), DENY(open_by_handle_at),
    DENY(fork), DENY(vfork), DENY(execveat), DENY(io_uring_setup),
    DENY(setpriority), DENY(sched_setparam), DENY(sched_setscheduler), DENY(sched_setaffinity),
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_prlimit64, 0, 5),
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[0])),
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, 0, 1, 0),
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, (unsigned int)getpid(), 0, 1),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM),
    // Node can create threads, never child processes. ENOSYS lets libc fall
    // back from clone3 to clone, where CLONE_THREAD can be inspected.
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_clone3, 0, 1),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | ENOSYS),
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_clone, 0, 4),
    BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[0])),
    BPF_STMT(BPF_ALU | BPF_AND | BPF_K, 0x10000),
    BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, 0x10000, 1, 0),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM),
    BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
  };
  struct sock_fprog policy = {.len = sizeof(code) / sizeof(code[0]), .filter = code};
  if (prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &policy)) fail();
  if (offline) {
    struct sock_filter net[] = {
      BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)),
      DENY(socket), DENY(socketpair), DENY(connect),
      BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
    };
    struct sock_fprog block = {.len = sizeof(net) / sizeof(net[0]), .filter = net};
    if (prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &block)) fail();
  } else {
    // Only IPv4/IPv6 sockets. Host Unix sockets (including local services)
    // and privileged socket families are not part of model access.
    struct sock_filter net[] = {
      BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)),
      BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, SYS_socket, 0, 4),
      BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, args[0])),
      BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, 2, 2, 0),
      BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, 10, 1, 0),
      BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM),
      BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
    };
    struct sock_fprog block = {.len = sizeof(net) / sizeof(net[0]), .filter = net};
    if (prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &block)) fail();
  }
}
int main(int argc, char **argv) {
  int abi = syscall(SYS_landlock_create_ruleset, NULL, 0, LANDLOCK_CREATE_RULESET_VERSION);
  if (argc == 2 && !strcmp(argv[1], "--check")) {
    if (abi < 6) fail();
    printf("Landlock ABI %d\n", abi);
    return 0;
  }
  if (abi < 6 || argc < 5) fail();
  uint64_t all = (1ULL << 15) - 1; // ABI 3: includes rename/refer and truncate.
  if (abi >= 5) all |= 1ULL << 15; // Device ioctl.
  // ABI 6 scopes block signals and abstract Unix sockets outside this sandbox.
  int offline = argc > 1 && !strcmp(argv[1], "--offline");
  struct { uint64_t handled_access_fs, handled_access_net, scoped; } attr = {all, 3, 3};
  const size_t attr_size = abi >= 6 ? sizeof(attr) : 16;
  int fd = syscall(SYS_landlock_create_ruleset, &attr, attr_size, 0);
  if (fd < 0) fail();
  if (!offline) {
    struct landlock_net_port_attr https = {.allowed_access = LANDLOCK_ACCESS_NET_CONNECT_TCP, .port = 443};
    if (syscall(SYS_landlock_add_rule, fd, LANDLOCK_RULE_NET_PORT, &https, 0)) fail();
  }
  const uint64_t read = LANDLOCK_ACCESS_FS_READ_FILE | LANDLOCK_ACCESS_FS_READ_DIR;
  int i = offline ? 2 : 1;
  for (; i < argc && strcmp(argv[i], "--"); i += 2) {
    if (i + 1 >= argc) fail();
    if (!strcmp(argv[i], "--read")) rule(fd, argv[i + 1], read);
    else if (!strcmp(argv[i], "--exec")) rule(fd, argv[i + 1], read | LANDLOCK_ACCESS_FS_EXECUTE);
    else if (!strcmp(argv[i], "--write")) rule(fd, argv[i + 1], read | LANDLOCK_ACCESS_FS_WRITE_FILE | LANDLOCK_ACCESS_FS_TRUNCATE | LANDLOCK_ACCESS_FS_MAKE_REG | LANDLOCK_ACCESS_FS_REMOVE_FILE | LANDLOCK_ACCESS_FS_MAKE_DIR | LANDLOCK_ACCESS_FS_REMOVE_DIR | LANDLOCK_ACCESS_FS_REFER);
    else fail();
  }
  if (++i >= argc || prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)) fail();
  if (syscall(SYS_landlock_restrict_self, fd, 0)) fail();
  close(fd);
  process_policy(offline);
  execv(argv[i], &argv[i]); fail();
}
