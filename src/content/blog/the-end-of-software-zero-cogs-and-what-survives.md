---
title: 'The End of Software: What Happens When Translation COGS Hit Zero'
description: "Why LLMs trigger a media-style Cambrian explosion in code, hollow out 90% SaaS gross margins, and push real engineering leverage into state, distribution, and verification."
pubDate: 2026-12-20
category: 'software-engineering'
tags: ['ai', 'software-engineering', 'economics', 'saas', 'architecture', 'systems-engineering']
draft: false
readingTime: '12 min'
---

Majoring in computer science today looks uncomfortably like majoring in print journalism in 1998.

People think LLMs merely automate boilerplate or make senior engineers slightly faster at clearing Jira tickets. That misses the actual structural break. If you want to see how the next decade of software plays out, ignore SaaS keynotes and watch what the consumer internet did to newspapers.

History doesn't repeat syntax. It repeats unit economics.

---

## What Happened When Content Stopped Needing Revenue

Before the internet, producing media carried steep upfront Cost of Goods Sold (COGS). You paid beat reporters, line editors, typesetters, printing plants, and delivery trucks before a single copy touched a doorstep.

Because content cost real money to make, every column inch **had** to pay rent. Consumers paid for newspapers, magazines, cable bundles, and paperbacks — creating the local monopolies Warren Buffett loved buying. When browsers arrived in the mid-1990s, legacy publishers looked at HTTP and saw one thing: *cheaper distribution*. Shut down the printing press, put the same newsroom on a domain name, keep the margins.

Nobody priced in the second-order shock.

The internet didn't just drop distribution COGS to zero. It collapsed **creation COGS** to zero. And the moment content costs nothing to produce, it no longer needs to make money to justify existing. Take a blurry photo of your morning espresso, upload it, get zero likes or four million views — the market clears at cost either way.

Once economic gravity disappeared, human supply triggered a Cambrian explosion. Millions of tiny videos, threads, and clips flooded the pipe simultaneously, burying editorial calendars alive. Users drowned in abundance, which created an immediate power vacuum for products that ranked, routed, and packaged attention: algorithmic feeds and user-generated distribution platforms.

Traditional media got T-boned on payroll math:

| Era | Creation COGS | Clearing Threshold | Competitive Moat | Who Captured the Surplus |
| :--- | :--- | :--- | :--- | :--- |
| **Pre-Internet Print** | High (newsrooms, presses, freight) | Must generate paid subscription or ad yield per issue | Proprietary reporting staff + physical territory | Legacy publishers & cable monopolies |
| **Post-Internet Media** | Near \$0 (phones, uploads, social pipes) | Zero required ROI (coffee pic at 0 views still clears) | Attention routing, ranking graph, ad telemetry | Distribution platforms & 10,000 solo creators |
| **Post-LLM Software** | Collapsing toward \$0 (agents + synthesis) | Ephemeral utility beats per-seat SaaS ROI | Trusted state, verification harness, identity routing | Data layers, agent runtimes & systems architects |

Notice why legacy outlets couldn't "innovate" their way out. *Vogue* was not defeated by a sharper, better-run fashion magazine down the street. It got atomized by ten thousand independent creators carrying zero institutional payroll. Competing for the exact same eyeballs with higher fixed COGS is structural suicide.

---

## Developers Were the Translation Moat

Now run that exact balance sheet on enterprise software.

SaaS spent twenty years boasting 80% to 90%+ gross margins with zero marginal distribution cost. Why did companies pay \$30 to \$150 per employee every single month for ticket trackers, expense portals, and clunky CRM forms?

Not because shipping an `INSERT INTO` row costs thirty dollars.

Software was expensive solely because **developers are expensive translators**. Business operators speak messy human edge cases; silicon executes unforgiving formal logic. Bridging those two worlds required teams of specialized engineers paid six figures to translate requirements into code, wire UI states, debug CSS regressions, and babysit schemas. That payroll expense was the invisible moat hiding behind every ARR slide.

LLMs eat human-to-code translation for breakfast.

When code generation COGS drop toward zero, software stops requiring a commercial business model before someone builds it. An operations lead who used to wait six months on an engineering roadmap — or sign a \$40k annual contract for bloated SaaS — spins up a disposable internal tool around a Postgres table over lunch. Whether ten people use it twice or a thousand use it daily, the creation bill already cleared.

```mermaid
graph TB
    subgraph OldWorld["High-COGS Software Era (80-90% SaaS Margins)"]
        direction TB
        O1["Expensive Human Translation:<br/>Intent -> Code -> UI"] --> O2["High Fixed R&D Payroll"]
        O2 --> O3["Bundled Per-Seat Monoliths:<br/>Must Clear High ARR"]
    end

    subgraph NewWorld["Zero-COGS Software Era (LLM Translation)"]
        direction TB
        N1["Near-Free Synthesis:<br/>Intent -> Ephemeral Tooling"] --> N2["Cambrian Explosion:<br/>Disposable & Micro Software"]
        N2 --> N3["Monoliths Hollowed Out;<br/>Value Shifts to Control Layers"]
    end

    OldWorld -->|"COGS -> $0"| NewWorld
```

Salesforce won't get dethroned by a slightly prettier CRM charging 15% less per seat. Monolithic application wrappers get hollowed out from ten thousand directions by dynamic tools synthesized straight around the underlying data and intent — just as we are already seeing agents wire directly into tools via [Model Context Protocol servers](/posts/mcp-the-new-interface-for-everything) instead of clicking SaaS tabs.

---

## Where the Coffee Photo Analogy Stops Bleeding

Stop right there, though, because this is where hype newsletters lose touch with systems physics.

An Instagram photo of a cup of coffee has zero failure modes. If the exposure looks terrible, nobody loses a million dollars, zero customer passwords leak to stdout, and no kernel thread corrupts memory.

Software carries **persistent state and blast radius**. Writing code became nearly free; owning what happens when generated code executes against disks, networks, and adversaries did not move an inch. Write out the real Total Cost of Ownership of any piece of software $S$:

$$
\text{TCO}(S) = \underbrace{C_{\text{create}}}_{\to 0} + \underbrace{C_{\text{verify}} + p_{\text{defect}} \cdot B_{\text{blast}}}_{\text{Non-Zero Production Physics}}
$$

Watch what happens when teams ignore that second bracket because $C_{\text{create}}$ feels free.

We have seen this exact movie in bare metal and distributed storage. An LLM spits out a syntactically clean GNU `ld` file in two seconds, misses one `VMA` versus `LMA` load offset, and your firmware compiles clean before hitting a `HardFault` three cycles after reset — the exact failure mode we pulled apart in [writing linker scripts](/posts/the-art-of-writing-linker-scripts). Hand an agent a database schema migration without thinking through concurrency, and unit tests pass green while live traffic falls straight into [Snapshot Isolation write skew](/posts/mvcc-wal-raft-and-the-10-database-internals). Ask for a fast container runner without specifying trust boundaries, and it drops multi-tenant workloads onto one shared host Linux kernel instead of locking syscalls inside [MicroVMs](/posts/vms-vs-containers-vs-microvms).

In media, dropping creation COGS pushed all power into **distribution and ranking**. In software, dropping creation COGS pushes all power into two places:

1. **System-of-Record State & Distribution**: Whoever holds canonical data, identity graphs, billing rails, audit logs, and permissions wins — regardless of which generated UI or agent touches it.
2. **Deterministic Verification Harnesses**: Compilers, formal type invariants, lock-free memory checks, static policy proxies, and sandbox boundaries.

---

## What Remains After Typing Becomes Worthless

When I look at our own work across [agent harnesses](/posts/harness-engineering-for-ai-agents), kernel queues, and database engines, the split feels harsher — and much clearer — than most engineers want to admit.

Ninety percent of traditional day-to-day software craft — translating product specs into boilerplate endpoints, CRUD forms, YAML glue, and routine glue tests — is rushing toward commodity zero. If your primary identity as an engineer is *"I memorize frameworks faster than my manager can type prompts,"* the floor under your salary just vanished.

What stayed expensive — and suddenly carries ten times the leverage — is everything upstream and downstream of syntax:

```mermaid
graph TB
    subgraph ZeroMoat["Collapsed Moat (~$0 Marginal Value)"]
        direction TB
        Z1["Framework & CRUD Glue"]
        Z2["Generic UI Wrappers"]
        Z3["Syntax Translation"]
    end

    subgraph RealLeverage["Compounding Leverage (Hard Physics & Control)"]
        direction TB
        L1["State Integrity:<br/>Schemas, WAL & Invariants"]
        L2["Execution Safety:<br/>Harnesses, Isolation & Security"]
        L3["Distribution & Taste:<br/>Knowing What Not to Build"]
    end

    ZeroMoat -->|"Automated by LLMs"| Commodity["Disposable Software Flood"]
    Commodity -->|"Requires Guardrails & Data"| RealLeverage
```

Notice the uncomfortable parallel with media again. Journalism didn't disappear because typing got cheap; high-margin legacy middlemen got crushed, average commodity writers starved, and anyone owning trusted investigation, curation, or direct audience distribution became disproportionately powerful.

In engineering, cheap code floods repositories with plausible-looking complexity faster than human review queues can digest. Just like [managing cognitive capacity to avoid burnout](/posts/debugging-burnout), mistaking high token velocity for engineering progress guarantees system failure under real load.

SaaS wrapper moats are done. Memorizing APIs as a career identity is done.

What survives isn't typing computer language faster. It is owning the messy physics where generated code meets real databases, real silicon, and real users — and refusing to let cheap creation outrun your ability to verify what ships.
