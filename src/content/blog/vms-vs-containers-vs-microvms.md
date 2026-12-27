---
title: "VMs, Containers, and MicroVMs Explained So Simply a School Kid Could Build One"
description: "Why virtual machines take twenty seconds to wake up, why Docker containers share one dangerous secret, and how stripping away a fake 1990s computer lets MicroVMs boot in 125 milliseconds."
pubDate: 2026-11-22
category: 'software-engineering'
tags: ['virtualization', 'containers', 'linux', 'architecture', 'cloud', 'systems']
draft: false
readingTime: '14 min'
---

Imagine you are running a school science fair, and fifty students all want to build baking-soda volcanoes at the exact same time.

Some students are careful. Others are messy. One kid brought red food coloring that stains everything it touches, and another kid might accidentally pull the fire alarm if left unsupervised.

If you want to run all fifty experiments safely in one building without turning the hallway into a disaster zone, you have three ways to separate the students:

1. **Build fifty completely separate tiny houses** across the playground, each with its own front door, own kitchen, own water pipes, and even an old rotary telephone nobody uses. Safe? Yes. Slow and ridiculously expensive? Also yes.
2. **Put all fifty students inside one big apartment building** with locked bedroom doors and cardboard blinders on their desks. Fast to set up! Only one catch: every apartment still shares the **exact same water pipes in the basement**. If one kid stuffs a firecracker down their sink, all fifty apartments flood.
3. **Drop fifty steel shipping-container pods on the field**, each with its own tiny private sink and steel walls, stripped of every extra room, garage, and rotary phone. They lock tight like houses, yet snap open almost as fast as apartment bedrooms.

Replace "students" with **programs running in the cloud**, and you just learned the difference between **Virtual Machines**, **Containers**, and **MicroVMs**.

*(Inspired by [The Coding Gopher's breakdown](https://thecodinggopher.substack.com/p/vms-vs-containers-vs-microvms), rebuilt from first principles so anyone—from a middle-schooler curious about cloud computers to a systems engineer—can see exactly what happens inside the CPU.)*

---

## First, One Secret About How Your Computer Works

Before comparing houses and apartments, you need to know one rule that every computer obeys.

Programs you write—like a game, a web browser, or a Python script—are **not trusted** to touch your laptop's hardware directly. Your Python script cannot just grab your SSD, poke your Wi-Fi chip, or overwrite someone else's homework in memory.

Instead, programs live in a restricted playground called **User Space** (on x86 processors, engineers call this **Ring 3**). The only boss allowed to touch real silicon—disks, memory chips, network cards—is the **Operating System Kernel** (like the Linux kernel), which lives in **Kernel Space** (**Ring 0**).

Whenever a program wants to open a file, send a message over the internet, or ask for more memory, it has to raise its hand and ask the kernel. That polite request is called a **system call** (or **syscall**).

Every single difference between a Virtual Machine, a Container, and a MicroVM comes down to two questions:
- **Do the programs share one kernel, or does each get its own?**
- **How much fake hardware do you build around it?**

```mermaid
graph TB
    subgraph MVM["3. MicroVM<br/>(Steel Pod)"]
        direction TB
        MApp["App (User Space)"] --> MKernel["Tiny Guest Kernel"]
        MKernel --> FC["Firecracker VMM<br/>(~50k lines Rust)"]
        FC --> MKVM["Host KVM"]
    end

    subgraph CT["2. Container<br/>(Apartment)"]
        direction TB
        CApp["App (User Space)"] --> CNote["Namespaces, cgroups<br/>& OverlayFS"]
        CNote --> CHost["Shared Host Kernel"]
    end

    subgraph VM["1. Traditional VM<br/>(Full House)"]
        direction TB
        VApp["App (User Space)"] --> VKernel["Full Guest Kernel"]
        VKernel --> QEMU["QEMU PC Emulator<br/>(~1.5M lines C)"]
        QEMU --> VKVM["Host KVM"]
    end

    VKVM --> CPU["Physical Silicon (CPU & RAM)"]
    CHost --> CPU
    MKVM --> CPU
```

Keep that picture in your head. It explains everything that follows.

---

## 1. Traditional Virtual Machines: Building a Whole Fake Computer

A **Virtual Machine (VM)** pretends an entire physical computer exists inside software.

If you run a Linux VM on a Windows laptop (or rent a cloud server on AWS EC2), the host computer creates a virtual motherboard, a virtual BIOS chip, a virtual hard drive controller, a virtual network card, and even a virtual graphics card. Inside that pretend computer, you boot a **completely separate operating system** with its own kernel.

On Linux servers, two pieces usually team up to pull off this trick:
- **KVM (Kernel-based Virtual Machine)** turns the host Linux kernel into a traffic cop (a **hypervisor**) using special hardware switches built right into Intel (**VT-x**) and AMD (**AMD-V**) CPUs.
- **QEMU** is a giant program in user space that pretends to be all the physical parts of a PC—a PCI bus, USB ports, a VGA monitor, a sound card, even a floppy drive controller.

Inside the CPU chip itself, Intel VT-x and AMD-V add a special super-boss mode underneath Ring 0 called **VMX Root Mode** (many engineers informally nickname it "Ring -1"). Your guest VM gets its own fake Ring 0 for its guest kernel, plus Ring 3 for its apps. The moment the guest kernel tries to touch real hardware, the CPU silicon freezes the VM in a hardware trap called a **VMEXIT** and hands control back to the host hypervisor.

To keep one VM from peeking at another VM's RAM, the CPU uses **Extended Page Tables (EPT)** on Intel (or **RVI** on AMD) to translate memory addresses in hardware: Guest Virtual → Guest Physical → Host Physical. Even if a hacker breaks the guest kernel completely, the CPU silicon itself locks the door.

### Why VMs Are Safe—and Why They Feel So Heavy

That hardware wall is rock-solid. You can even run a Windows Server VM, an old Ubuntu 18.04 VM, and a FreeBSD VM side by side on the exact same machine because every VM brings its own kernel.

So what is the catch? **Speed and waste.**

Look at why a traditional VM takes **5 to 30 seconds** to wake up and burns **hundreds of megabytes of RAM** before your code runs a single line:
- It has to wake up a virtual BIOS and hunt around a virtual PCI bus looking for keyboards, mice, and graphics cards from 1998.
- It boots an entire Linux desktop/server setup (`systemd`, logging daemons, `sshd`, `udev`, timers) just so you can run one tiny web API.
- Worse, QEMU carries **over 1.5 million lines of C code** emulating dozens of dusty hardware devices. Historically, most real-world "VM escape" security bugs haven't happened in the CPU hardware—they happened inside bugs in that massive fake-hardware code.

---

## 2. Containers: Fast Apartments With Shared Plumbing

Around 2013, **Docker** made **Containers** famous because engineers were tired of waiting twenty seconds and burning 500 MB of RAM just to start one small microservice.

Here is the plot twist that surprises almost everyone: **a container is not a tiny virtual machine.**

There is no fake motherboard. There is no second operating system. There is no second kernel.

A container is just a **normal Linux program running directly on the host computer**, wearing three clever disguises managed by the shared host Linux kernel:

| Kernel Trick | School Analogy | What Linux Actually Does |
| :--- | :--- | :--- |
| **Namespaces** | Cardboard blinders on every desk | Hides the rest of the computer. A **PID namespace** tricks process `#4821` into thinking it is `PID 1` all alone. A **Network namespace** gives it its own fake network card and ports. A **Mount namespace** gives it its own `/` folder tree. |
| **cgroups (Control Groups)** | A lunch allowance & power limit | Stops one noisy kid from eating all the pizza. Caps a container at, say, `512 MB` of RAM and `2` CPU cores. |
| **OverlayFS** | One master textbook + clear plastic tracing sheets | If you launch 100 Ubuntu containers, Linux keeps **one** read-only copy of Ubuntu on disk and hands each container a thin writable sheet on top for its own changes. |

If you open a terminal on the host server running fifty Docker containers and type `ps aux`, you will literally see all fifty programs sitting right there in the host's process list!

Starting a container doesn't boot a BIOS or probe a PCI bus. The host kernel just spawns a new process (`clone()` + `execve()`) with namespace blinders snapped on. That takes **50 milliseconds** and costs almost **zero extra RAM**.

### Why "Containers Do Not Contain"

Dan Walsh, a longtime Linux security engineer at Red Hat, popularized a famous warning: *"Containers do not contain."*

Remember the apartment building? Every container on that server still sends its **300+ system calls** straight into the **same single host Linux kernel**.

Suppose a container running untrusted code—say, Python generated by an AI agent, or code submitted by a stranger in an online coding contest—triggers a single bug inside that shared Linux kernel (like Dirty COW or Dirty Pipe). Because there is no hardware wall between the container and the kernel, the attacker isn't just trapped in their bedroom anymore. They just took over **Ring 0** on the host machine—which means they own **every other container** living in that building too.

You can pile on extra locks like **seccomp-bpf** (blocking ~44+ risky syscalls out of 300+) and **Linux capabilities**, and for your *own* trusted company code, containers work brilliantly. For running *someone else's untrusted code*? Sharing a kernel makes security teams lose sleep.

---

## 3. MicroVMs: Throwing Away the Fake 1990s Computer

In the late 2010s, cloud platforms like **AWS Lambda**, **AWS Fargate**, and **Fly.io** ran into a wall.

They run code written by millions of different customers—sometimes on the exact same physical server—so they **cannot** trust shared-kernel containers. Yet when someone clicks a button and triggers a serverless function, nobody wants to wait 15 seconds for a traditional QEMU VM to check whether a virtual floppy disk is plugged in.

In 2018, AWS open-sourced **Firecracker**, and the **MicroVM** went mainstream. (WSL 2 on Windows uses a close cousin—a lightweight Hyper-V utility VM—to boot a full Linux kernel in [under 800 milliseconds](/posts/the-pragmatic-redemption-how-wsl-and-vs-code-won-the-developer-desktop), while [serverless architectures](/posts/the-monolithic-secret-behind-your-microservices) lean heavily on Firecracker.)

Firecracker asked one brilliantly simple question:

> *"If we keep the CPU's real KVM hardware wall, how much fake hardware can we throw in the trash?"*

Almost all of it.

```mermaid
graph TB
    subgraph Legacy["Traditional VM Boot (~5 to 30 sec)"]
        direction TB
        L1["1. Virtual BIOS / UEFI"] --> L2["2. Probe PCI Bus, VGA,<br/>USB, Floppy & PS/2"]
        L2 --> L3["3. Boot Full Distro<br/>(systemd, sshd, udev)"]
        L3 --> L4["4. Start Your App<br/>(150-500+ MB Overhead)"]
    end

    subgraph Micro["Firecracker MicroVM Boot (~125 ms)"]
        direction TB
        M1["1. Load Linux Kernel Directly<br/>(Zero BIOS, Zero PCI Bus)"] --> M2["2. Attach 5 Minimal Devices<br/>(virtio-net, block, vsock, serial)"]
        M2 --> M3["3. Minimal Init -> Your App<br/>(< 5 MiB VMM Overhead)"]
    end
```

Written in **Rust** (roughly 50,000 lines of code instead of QEMU's 1.5M+ lines of C), a Firecracker MicroVM throws out the virtual BIOS, the virtual PCI bus, the VGA monitor, USB controllers, and floppy drives. It keeps only **bare-minimum paravirtualized `virtio` devices**—essentially a network pipe (`virtio-net`), a storage pipe (`virtio-block`), a host-guest socket (`virtio-vsock`), a serial console, and a tiny reset button (`i8042`) so the VM can shut down cleanly.

The results change cloud math completely:
- **Silicon walls:** Every MicroVM runs its own private Linux kernel behind Intel VT-x / AMD-V and KVM—the exact same hardware isolation boundary as a full VM.
- **125-millisecond startup:** Skipping BIOS and legacy probes lets Firecracker boot a minimal kernel to user space in roughly **125 ms** (even faster when restoring pre-warmed memory snapshots).
- **Under 5 MiB of VMM memory overhead:** One physical bare-metal server can pack **thousands** of MicroVMs side by side.

Even better, you don't have to give up Docker ergonomics to use them. Projects like **Kata Containers**, **Firecracker-containerd**, and **Fly Machines** take your normal Docker/OCI container image, unpack its files onto a tiny virtual disk, and wrap a fresh MicroVM around it automatically. You still write a `Dockerfile`; production just builds a steel pod instead of a cardboard divider.

---

## Side-by-Side: Which One Should You Actually Pick?

| Dimension | Traditional VM (QEMU + KVM) | Container (Docker / OCI) | MicroVM (Firecracker / Kata) |
| :--- | :--- | :--- | :--- |
| **House Analogy** | Standalone full-size house | Apartment with locked bedroom | Prefab steel pod with own pipes |
| **Isolation Boundary** | Hardware (VT-x / AMD-V + EPT) | Software (Namespaces + cgroups) | Hardware (VT-x / AMD-V + EPT) |
| **Kernel** | Dedicated guest kernel | **Shared** host Linux kernel | Dedicated stripped guest kernel |
| **Boot Time** | ~5 to 30 seconds | ~50 to 200 milliseconds | ~125 milliseconds |
| **Memory Overhead** | ~150 to 500+ MB per VM | Near zero | **< 5 MiB** VMM overhead |
| **OS Flexibility** | Linux, Windows, BSD—anything | Linux only (must match host OS) | Minimal Linux guests |
| **Where It Shines** | Legacy OSes, GPUs (VFIO), pets | Trusted microservices, local dev | Serverless, multi-tenant, AI sandboxes |

---

## Three Real-World Traps Nobody Mentions in Beginner Tutorials

Before you rush to replace every Docker container in your homelab with Firecracker, check the fine print:

1. **You need bare metal (or nested virtualization) to run MicroVMs.** Because Firecracker talks directly to Linux `/dev/kvm`, you cannot spin it up inside a cheap cloud VM unless your cloud provider turns on nested virtualization—which often adds overhead or restricts instance types.
2. **Firecracker intentionally drops GPU and PCI passthrough.** If your workload needs direct access to an NVIDIA H100 GPU, QEMU/VFIO or **Cloud Hypervisor** is the tool for the job, not Firecracker.
3. **Snapshot cloning has a sneaky random-number trap.** To boot even faster than 125 ms, platforms sometimes freeze a warmed-up MicroVM into a memory snapshot and clone it 500 times. If two clones wake up with the exact same pseudo-random number generator state, they can generate colliding UUIDs or weak cryptographic nonces unless the guest kernel re-seeds its entropy pool on resume (`vmgenid` / `virtio-rng`).

---

## The Simple Rule to Remember

If you only run **your own trusted code** and want maximum speed on laptops and standard cloud VMs, **Containers** win every time.

If you need to boot **Windows, legacy software, or attach physical GPUs**, use a **Traditional VM**.

And the moment you have to execute **someone else's untrusted code**—student submissions, multi-tenant serverless webhooks, or [an autonomous AI agent writing and running shell scripts](/posts/your-ai-agent-wants-your-database)—never bet your server on shared kernel namespaces alone. Put steel walls around it with a **MicroVM**.
