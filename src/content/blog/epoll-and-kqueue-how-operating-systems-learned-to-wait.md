---
title: "epoll and kqueue: How Operating Systems Learned to Wait Without Burning CPU"
description: "Most network servers spend almost all their time waiting, not computing. Here is how select and poll broke at 10,000 connections, how Linux epoll (RB-tree + ready list) and BSD kqueue fixed waiting, and the hidden FD, Edge-Triggered, and fork traps that still catch senior engineers."
pubDate: 2026-11-29
category: 'software-engineering'
tags: ['linux', 'networking', 'kernel', 'concurrency', 'systems', 'performance']
draft: false
readingTime: '15 min'
---

Your server is holding ten thousand open WebSocket connections. Nine thousand nine hundred ninety-nine of them are sitting completely idle no bytes in flight, just quiet TCP keepalives while one single client sends a 64-byte JSON heartbeat.

Yet all sixteen CPU cores are pinned at 90% system time. Zero business logic is running. Zero database queries are slow.

Your server isn't choking on work. It is choking on *asking the operating system who is ready to work*.

*(Inspired by [The Coding Gopher's explainer on `epoll` and `kqueue`](https://thecodinggopher.substack.com/p/epoll-and-kqueue-how-operating-systems), unpacked down to kernel waitqueues, `FD_SETSIZE` memory bugs, Edge-Triggered starvation, and why Go, Nginx, and macOS all converge on the same trick.)*

---

## The Waiting Paradox: Blocking Threads vs. Blind Scanning

At the bottom of every socket `read()`, I/O is blocking by default. You hand the kernel a file descriptor (`fd`) and ask for bytes; if the NIC receive ring has nothing for that socket yet, the kernel puts your thread to sleep until a packet lands.

With fifty clients, spawning one OS thread per connection works fine. At ten thousand connections Dan Kegel's famous **C10K problem** from 1999 thread-per-connection hits a physical wall before a single request finishes:

$$
M_{\text{stacks}} = N \times S_{\text{stack}}
$$

Give $N = 10{,}000$ threads a standard $S_{\text{stack}} = 2\text{ MiB}$ thread stack (or even `8 MiB` on default Linux `ulimit -s`) and you reserve $20\text{ GiB}$ of virtual stack memory just to hold sleeping call frames before counting kernel `task_struct` allocations, scheduler runqueue contention, and L1/L2 cache eviction on every context switch.

So early Unix invented **I/O multiplexing**: one event-loop thread watching thousands of sockets simultaneously via `select(2)` or `poll(2)`.

Conceptually, both APIs work like an impatient manager checking a clipboard every millisecond. You pack an entire array (or bitmask) of all $N$ file descriptors in user space, copy the whole list across the user-kernel syscall boundary, and ask the kernel: *"Which of these $N$ sockets can I read or write right now?"*

The kernel walks every single slot from `0` to $N - 1$, checks its socket receive queue, marks the ready ones, and copies the whole structure back to user space. Even if only $K = 1$ socket has data:

$$
\text{Descriptor Checks/sec} = f_{\text{loop}} \times N
$$

At $N = 10{,}000$ idle connections and $f_{\text{loop}} = 1{,}000$ loop ticks per second, the kernel inspects **$10^7$ descriptors every second** just to read a few dozen real packets. An attacker opening 20,000 idle TCP sockets against a `poll()`-based proxy doesn't even need bandwidth your event loop burns itself to death scanning silence.

Worse, `select()` carries a notorious C memory-safety time bomb: **`FD_SETSIZE` is hardcoded to `1024`** in standard glibc headers. Because `fd_set` is a fixed 128-byte bitmask ($1024 / 8$ bytes), passing a socket whose integer descriptor is `1025` to `FD_SET(fd, &readfds)` writes **out of bounds straight onto your stack** silently corrupting adjacent local variables or crashing the server under load.

`poll()` removed the `1024` ceiling with a dynamic `struct pollfd[]` array, yet kept the $O(N)$ copy-and-scan tax on every single iteration. The bottleneck was never reading data. It was re-introducing the entire guest list to the kernel bouncer ten thousand times a second.

---

## Tell the Kernel Once: Inside `epoll` and `kqueue`

In 2002, Linux 2.5.44 merged `epoll` (building on FreeBSD's `kqueue` from 2000). Both flipped the contract from **stateless polling** to **stateful registration**.

Instead of passing $N$ descriptors on every `wait()` call, you create a kernel event table once, register each socket once when it connects, and then block until the kernel hands you *only* the $K$ sockets that actually woke up.

```mermaid
graph TB
    subgraph EpollModel["2. Stateful epoll() O(K) Per Loop"]
        direction TB
        EUser["1. epoll_ctl(ADD, fd)"] --> ERB["2. Kernel RB-Tree (rbr)<br/>O(log N) lookup"]
        NIC["NIC Packet (IRQ)"] -->|"ep_poll_callback()"| ERdy["3. Ready List (rdllist)<br/>Only K ready FDs"]
        ERB -.->|"Waitqueue"| ERdy
        ERdy -->|"4. epoll_wait()"| ERet["Return K=1 event<br/>Zero idle scan"]
    end

    subgraph PollModel["1. Stateless poll() O(N) Per Loop"]
        direction TB
        PUser["Pack all N FDs<br/>(10,000 sockets)"] -->|"Copy N structs"| PScan["Kernel scans 0..N-1<br/>(9,999 idle)"]
        PScan -->|"Copy N back"| PRet["Loop checks N<br/>to find K=1"]
    end
```

Under the hood in `fs/eventpoll.c`, `epoll_create1()` allocates an `eventpoll` kernel struct containing two complementary data structures:

1. **A Red-Black Tree (`rbr`)** holding every monitored file descriptor (`struct epitem`). Adding, modifying, or removing a socket via `epoll_ctl()` takes $O(\log N)$ time happening only once per connection lifecycle rather than on every event-loop tick.
2. **A Doubly-Linked Ready List (`rdllist`)** protected by spinlocks. When you call `epoll_ctl(EPOLL_CTL_ADD)`, the kernel attaches a lightweight callback (`ep_poll_callback`) to that socket's waitqueue. The microsecond a TCP segment lands from the NIC driver and enters the socket receive queue, the callback automatically appends that socket's `epitem` onto `rdllist` and wakes any sleeping `epoll_wait()` caller.

When `epoll_wait()` wakes up, it doesn't touch the `10,000` idle nodes in the red-black tree. It drains `rdllist`, copying only the $K$ active events back to user space an **$O(K)$ cost independent of $N$** (often called $O(1)$ per ready event).

Here is what that registration-and-wait loop actually looks like in Linux C:

```c
int epfd = epoll_create1(EPOLL_CLOEXEC);
struct epoll_event ev = { .events = EPOLLIN, .data.fd = listen_fd };
epoll_ctl(epfd, EPOLL_CTL_ADD, listen_fd, &ev);

struct epoll_event events[64];
for (;;) {
    // Sleeps until at least 1 FD lands on kernel rdllist
    int nready = epoll_wait(epfd, events, 64, -1);
    for (int i = 0; i < nready; i++) {
        handle_ready_fd(events[i].data.fd, events[i].events);
    }
}
```

### Why `kqueue` on BSD and macOS Goes Even Further

Engineers porting Linux event loops to macOS or FreeBSD often assume `kqueue` is just Apple's spelling of `epoll`. Architecturally, `kqueue` is cleaner and more general.

- **One syscall batches updates and waits:** On Linux, adding 500 new sockets and waiting for events takes 500 `epoll_ctl()` syscalls plus 1 `epoll_wait()` syscall ($501$ ring transitions). On BSD/macOS, `kevent(kq, changelist, nchanges, eventlist, nevents, timeout)` submits your entire `changelist` batch and harvests ready events in **a single system call**.
- **Arbitrary kernel filters, not just FDs:** `epoll` only understands file descriptors (which is why Linux had to bolt on `timerfd`, `signalfd`, and `eventfd` later so event loops could unify timers and POSIX signals). `kqueue` was built around typed `(ident, filter)` pairs from day one handling sockets (`EVFILT_READ` / `EVFILT_WRITE`), file modifications (`EVFILT_VNODE`), timers (`EVFILT_TIMER`), signals (`EVFILT_SIGNAL`), and child process exits (`EVFILT_PROC`) natively inside one queue.

| Primitive | Platform | Kernel Storage | Registration Cost | Wait / Harvest Cost | Non-Socket Events |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`select()`** | POSIX | Ephemeral 128B bitmask (`FD_SETSIZE=1024`) | $O(N)$ copy every call | $O(N)$ kernel scan | FDs only |
| **`poll()`** | POSIX | Ephemeral `pollfd[]` array | $O(N)$ copy every call | $O(N)$ kernel scan | FDs only |
| **`epoll`** | Linux | Persistent RB-tree + `rdllist` | $O(\log N)$ via `epoll_ctl` | **$O(K)$ ready events** | Needs `timerfd` / `signalfd` |
| **`kqueue`** | BSD / macOS | Persistent kernel hash/array filters | Batched in `kevent()` | **$O(K)$ ready events** | Native (`VNODE`, `TIMER`, `PROC`, `SIGNAL`) |

---

## Level-Triggered vs. Edge-Triggered: The Bug Every Event Loop Hits Once

By default, both `poll()` and `epoll` run in **Level-Triggered (`EPOLLLT`)** mode. Switch a socket to **Edge-Triggered (`EPOLLET`)** (or `EV_CLEAR` in `kqueue`) and you eliminate redundant kernel wakeups at the price of a classic starvation bug if your read loop is sloppy.

```mermaid
sequenceDiagram
    autonumber
    participant NIC as Socket (fd=12)
    participant Kern as Kernel epoll
    participant App as Event Loop

    Note over NIC,App: 4,096 bytes arrive on fd=12
    NIC->>Kern: Empty -> 4,096B
    Kern-->>App: epoll_wait() wakes<br/>(fd=12 readable)
    App->>NIC: read(fd=12, 1024)<br/>Reads only 1,024B
    Note over NIC: 3,072B remain unread

    alt Level-Triggered (Default)
        App->>Kern: Next epoll_wait()
        Kern-->>App: Wakes immediately<br/>(buffer non-empty)
    else Edge-Triggered (EPOLLET)
        App->>Kern: Next epoll_wait()
        Note over Kern,App: SLEEPS FOREVER!<br/>No new arrival edge,<br/>so 3,072B stay stranded.
    end
```

Level-Triggered asks: *"Is the buffer non-empty right now?"* So even if you only read 1,024 bytes out of 4,096, the next `epoll_wait()` wakes right back up.

Edge-Triggered asks: *"Did the state just change from empty to non-empty, or did fresh bytes arrive?"* You get **one** notification per arrival transition. Because there is no second reminder, `EPOLLET` forces two non-negotiable rules:
1. Mark every registered file descriptor `O_NONBLOCK`.
2. Wrap `read()` / `accept()` in a `while` loop until it returns `-1` with `errno == EAGAIN` (or `EWOULDBLOCK`).

Skip that loop and one partial read leaves half an HTTP header rotting in the kernel socket buffer while the client waits for a response that never comes. (And if one chatty socket blasts endless data inside that `while` loop, cap reads per tick so it doesn't starve the other 9,999 sockets in your loop!)

---

## Four Kernel Traps That Still Bite Production Systems

Even seasoned systems teams trip over how `epoll` behaves once processes fork, scale across CPU cores, or touch local disks:

### 1. `epoll` Tracks Open File Descriptions, Not Integer FD Numbers
Inside the Linux kernel, your process's file descriptor integer (`fd = 7`) points to an open file description (`struct file`), which in turn points to the socket. `epoll_ctl(EPOLL_CTL_ADD)` registers that underlying `struct file`, **not** your process's integer slot.

Call `dup(7)` or `fork()` a worker process, then call `close(7)` without calling `epoll_ctl(EPOLL_CTL_DEL, 7)` first. Because the duplicated FD or child process still holds a reference to the underlying `struct file`, **events for `fd = 7` keep firing out of the kernel** even after your parent process closed `7`! Always `EPOLL_CTL_DEL` before `close()` if any descriptor could be duplicated or inherited.

### 2. Multi-Worker Thundering Herd & `EPOLLEXCLUSIVE`
If Nginx or Envoy forks 16 worker processes that all share one listening socket and register it in their own `epoll` instances, a single incoming TCP SYN packet used to wake **all 16 sleeping worker processes at once**. One worker wins `accept()`; the other 15 hit `EAGAIN` and go right back to sleep wasting 15 context switches per connection.

Linux 4.5 introduced `EPOLLEXCLUSIVE` specifically to let the kernel wake only one (or a small subset) of waiting `epoll` instances on that shared waitqueue, while `SO_REUSEPORT` gives each worker core its own distinct listening socket and accept queue completely free of cross-core lock contention.

### 3. The `EPOLLONESHOT` Race in Multi-Threaded Pools
If multiple worker threads pull events from a *single* shared `epoll` fd under `EPOLLET`, two packets arriving back-to-back on socket `12` can wake Thread A and Thread B simultaneously for the exact same socket corrupting TLS state or scrambling frames. Registering with `EPOLLONESHOT` atomically disables the FD after one wakeup until the owning thread finishes processing and explicitly re-arms it with `EPOLL_CTL_MOD`.

### 4. Regular Disk Files Lie to `epoll`
This is the limitation we unpacked in [Exploring `io_uring` in Rust](/posts/exploring-io-uring-in-rust): **`epoll` cannot asynchronously wait on regular disk files**. Pass an open file on `ext4` or `XFS` to `epoll_ctl()` and it either returns `-EPERM` (for regular files on Linux!) or, on FIFOs/cached paths, blocks your entire event loop synchronously inside `read(2)` the moment a page fault hits NVMe storage.

---

## How Modern Runtimes Sit on Top of This

Almost every concurrent backend stack you use daily is a thin wrapper around `epoll` and `kqueue`:

- **Go's `netpoller`**: Multiplexes hundreds of thousands of lightweight goroutines onto a small pool of OS threads (`GOMAXPROCS`) by hooking non-blocking sockets into `epoll` on Linux and `kqueue` on macOS/BSD (`runtime/netpoll_epoll.go` and `runtime/netpoll_kqueue.go`). When a goroutine calls `conn.Read()`, it parks safely without blocking an OS thread until `epoll_wait` marks the socket ready.
- **Rust (`Tokio` / `mio`) & Node.js (`libuv`)**: Both run `epoll`/`kqueue` reactors for network sockets and offload blocking filesystem calls onto background thread pools until you move up to completion-based `io_uring` on modern Linux kernels.
- **Network Ports & Kernel Socket Tables**: Every `epoll` wakeup starts with the NIC DMA-writing an `sk_buff` and the kernel resolving the 5-tuple inside `inet_hashinfo`, the exact plumbing we traced in [What Actually Is a Port?](/posts/what-actually-is-a-network-port).

When `epoll` and `kqueue` arrived in the early 2000s, they didn't make CPUs faster or networks wider. They just taught the operating system to stop asking ten thousand times a second whether anything had changed and to sleep peacefully until the hardware tapped it on the shoulder.
