---
title: "MVCC, WAL, Raft, and 7 Other Database Internals That Decide Whether You Page at 2 AM"
description: "Most database outages happen below SQL. A systems field guide to the ten internal mechanisms—MVCC, WAL, B+ trees vs. LSM-trees, query optimizers, Raft, 2PC, OCC vs. PCC, consistent hashing, CDC, and CRDTs—and the hidden failure modes behind each."
pubDate: 2026-11-15
category: 'software-engineering'
tags: ['databases', 'distributed-systems', 'postgres', 'storage', 'architecture', 'concurrency']
draft: false
readingTime: '16 min'
---

ACID transactions, B-tree indexes, and `JOIN` clauses look effortless on `localhost` with five hundred rows in Docker. Then traffic grows, a single NVMe drive stops being enough, and the database starts behaving in ways that contradict every mental model you picked up from an introductory SQL tutorial.

A read-only analytics query doesn't lock your checkout table, yet your database suddenly eats 300 GB of extra disk and grinds to a halt. An index exists on the exact column in your `WHERE` clause, yet the query takes four seconds instead of four milliseconds. A four-node consensus cluster costs more than a three-node cluster and survives the exact same number of machine failures.

None of that is random. Every one of those surprises traces back to the machinery sitting underneath SQL.

*(Inspired by [The Coding Gopher's field guide](https://thecodinggopher.substack.com/p/mvcc-wal-raft-and-7-more-database), rebuilt from the storage engine up with production edge cases, storage physics, and the parts textbooks usually gloss over.)*

```mermaid
graph TB
    subgraph SingleNode["Single-Node Core"]
        direction TB
        Opt["Query Optimizer<br/>(Cost Model & Stats)"] --> Conc["Concurrency Control<br/>(MVCC / OCC vs. PCC)"]
        Conc --> Engine["Storage Engine<br/>(B+ Tree vs. LSM-Tree)"]
        Conc --> WAL["Write-Ahead Log<br/>(Sequential Fsync)"]
    end

    Engine -->|"Hash Sharding"| Hash["Consistent Hashing<br/>(Ring & Virtual Nodes)"]
    WAL -->|"Physical Replication"| Cons["Distributed Consensus<br/>(Raft Quorum)"]
    WAL -->|"Logical Decoding"| CDC["Change Data Capture<br/>(Logical WAL Stream)"]

    Hash --> Cons
    Cons --> TwoPC["Two-Phase Commit<br/>(Cross-Shard Atomicity)"]
    Cons -.->|"Relax Coordination"| CRDT["CRDTs<br/>(Leaderless Merge)"]
```

---

## 1. MVCC: Reads Without Read-Locks, and the Debt in Dead Tuples

If a database took a shared read lock on every row it touched, one slow reporting query would stall every concurrent `UPDATE` behind it. Write-heavy services would lock up inside thirty seconds.

Multi-Version Concurrency Control (MVCC) removes that read-write lock fight. Instead of overwriting bytes in place while readers are watching, writers create a **new version** of the row tagged with transaction metadata. Readers inspect a consistent **snapshot** of visible versions without blocking writers, and writers advance without waiting on readers.

Two things go wrong when engineers treat MVCC as free magic.

First, **snapshot lifetime depends on your isolation level**. Under `REPEATABLE READ` (true Snapshot Isolation in PostgreSQL and MySQL InnoDB), your snapshot freezes when the transaction begins its first statement. Under PostgreSQL's default `READ COMMITTED`, a fresh snapshot is taken *at the start of every single statement*—meaning two identical `SELECT` queries inside the same transaction can legitimately see different committed rows.

Second, those old row versions have to live somewhere, and storage engines pay that tax differently:

| Engine | Where Old Versions Live | Cleanup Mechanism | Classic Production Failure Mode |
| :--- | :--- | :--- | :--- |
| **PostgreSQL** | Inline in the main heap page (`xmin` / `xmax` headers) | `VACUUM` / `autovacuum` marks dead space reusable | Table & index bloat; **32-bit XID wraparound** shutdown |
| **MySQL InnoDB** | Clustered index stays updated in place; old deltas move to **Undo Logs** | Background purge thread drops obsolete undo segments | Long-running `SELECT` balloons the **History List Length** and undo tablespace |

In PostgreSQL, `VACUUM` isn't optional housekeeping. Transaction IDs (XIDs) are 32-bit unsigned integers ($\sim 4.29 \times 10^9$ values), compared via modulo-$2^{32}$ arithmetic so roughly $2.14 \times 10^9$ IDs count as "past" and $2.14 \times 10^9$ count as "future." Before old tuples get lapped by that 2-billion horizon (`autovacuum_freeze_max_age`), `VACUUM` must freeze them. Let autovacuum fall behind on a high-churn table and Postgres eventually refuses all new writes to prevent silent history corruption.

And remember: MVCC under Snapshot Isolation does **not** eliminate all concurrency anomalies. Two transactions can read overlapping snapshots and update *disjoint* rows without hitting a single write-write conflict—producing **write skew** (such as two doctors both taking themselves off-call because each saw two doctors currently on duty). Avoiding that requires `SERIALIZABLE` isolation—in PostgreSQL, Serializable Snapshot Isolation (SSI) tracks predicate read locks (`SIREAD`) and aborts one transaction if a dangerous read-write dependency cycle forms.

---

## 2. Write-Ahead Logging (WAL): Durability Without Random Seeks

Durability—the "D" in ACID—is the promise that once the database tells your client `COMMIT OK`, a power loss one millisecond later won't erase that transaction.

Updating B-tree leaf pages directly on disk before acknowledging `COMMIT` would wreck throughput. A single transaction often dirties an index leaf, a heap page, and a secondary index page scattered across gigabytes of storage. Turning every commit into three random 8 KB writes destroys IOPS budgets.

So the database cheats safely with a **Write-Ahead Log (WAL)**.

Before a transaction modifies dirty pages in memory (`shared_buffers`), it appends a sequential record describing the change to an append-only log file and flushes it to durable storage. Sequential appends saturate NVMe write queues without hunting across random block addresses. The dirty data pages themselves get written back lazily in the background.

Two traps separate real WAL implementations from whiteboard diagrams.

First, `write(2)` is not durability—it only copies bytes into the OS page cache. Until the engine calls `fsync()` or `fdatasync()` (or issues `O_DIRECT` writes with drive flush semantics, as we tore down in [our `io_uring` WAL pipeline post](/posts/distributed-journaling-io-uring-and-kernel-rcu)), committed rows still sit in volatile DRAM. Calling `fdatasync()` once per transaction caps you at around 2,500 commits/sec on a 0.4 ms NVMe drive, so engines use **group commit** to bundle dozens of concurrent transactions into a single physical disk flush.

Second, power loss halfway through writing an 8 KB heap page leaves a **torn page** on disk—half-old, half-new. Replaying a logical delta against torn bytes produces silent corruption. PostgreSQL guards against this with `full_page_writes` (logging the full 8 KB page image the first time it's dirtied after a checkpoint); InnoDB writes dirty pages sequentially to a **doublewrite buffer** before touching the main tablespace. Periodic checkpoints flush dirty buffer-pool pages up to a specific Log Sequence Number (LSN) so crash recovery replays only from the last checkpoint forward rather than from day one.

That same WAL stream also powers physical replication: a read replica is just another machine continuously shipping and replaying the primary's LSN stream.

---

## 3. B+ Trees vs. LSM-Trees: Picking Which Amplification Tax You Pay

On disk, almost every production database stores ordered keys using one of two data structures. Neither is universally faster. Each optimizes one side of the **RUM Conjecture**—the rule that you cannot simultaneously minimize **Read**, **Update/Write**, and **Memory/Space** amplification.

Traditional relational engines (PostgreSQL, InnoDB, SQL Server, SQLite) rely on **B+ Trees**: balanced, high-fan-out trees (often 100–500 keys per 8 KB or 16 KB page) where internal nodes store routing keys and leaf nodes hold data pointers or inline rows. Because tree depth stays around 3 or 4 levels even at hundreds of millions of rows, point lookups and ordered range scans take predictable, bounded page reads. The tax is **write amplification**: changing 80 bytes inside a row forces the engine to rewrite an entire 8 KB page in place (plus a full-page WAL image after a checkpoint) and causes random flash block garbage collection on SSDs.

Write-heavy engines (RocksDB, Cassandra, ScyllaDB, CockroachDB's Pebble) flip that trade-off with **Log-Structured Merge-Trees (LSM-Trees)**. Incoming writes hit the WAL and an in-memory sorted **MemTable** (typically a lock-free SkipList). When the MemTable fills up, it freezes and flushes sequentially to disk as an immutable **Sorted String Table (SSTable)**. Updates never mutate existing SSTables; deletes simply append a **tombstone** marker.

| Dimension | B+ Tree (Postgres, InnoDB) | LSM-Tree (RocksDB, Cassandra) |
| :--- | :--- | :--- |
| **Write Path** | Random in-place page mutation + WAL | Sequential WAL + RAM MemTable + sequential L0 flush |
| **Read Path** | Single tree descent ($O(\log_B N)$) | Check MemTable + overlapping L0 SSTables + L1..Lk |
| **Point Lookup Guard** | Page cache + B+ tree internal nodes | Per-SSTable **Bloom filters** skip missing files |
| **Space / Maintenance Debt** | Internal page fragmentation (`VACUUM` / `OPTIMIZE`) | Background **compaction** storms + tombstone scan slowdowns |
| **Best Workload Fit** | Balanced OLTP, low-latency point reads, complex joins | High-ingest telemetry, time-series, write-saturated KV stores |

In an LSM-Tree, the cost you didn't pay on write comes due later during **compaction**. Background threads continuously merge overlapping SSTables, discard overwritten versions, and purge expired tombstones—consuming disk bandwidth and CPU right when user traffic peaks. (We walked through Size-Tiered vs. Leveled Compaction and write stalls in detail in [Inside the LSM-Tree](/posts/inside-the-lsm-tree).)

---

## 4. Query Optimizers: When Stale Statistics Turn a Seek Into a Scan

SQL is declarative. You write *what* rows you want; the **cost-based optimizer (CBO)** decides *how* to fetch them—picking join algorithms (`Nested Loop`, `Hash Join`, `Merge Join`), join order, and whether to touch an index at all.

In SQL Server terminology, an **Index Seek** jumps straight down the B+ tree to matching keys, while a **Scan** (`Seq Scan` in Postgres, `Table Scan` or `Index Scan` in SQL Server) sweeps through pages end to end. Beginners assume indexes always win. The optimizer knows better: if a predicate matches 20% of a table, hopping randomly from an index leaf back to scattered heap pages costs *more* I/O than reading the heap sequentially in large prefetch batches—or building a sorted page list via a **Bitmap Index Scan** first.

To price those plans, the optimizer consults table statistics: estimated row counts, null fractions, histograms, and Most Common Values (MCV) lists. When statistics go stale, the math breaks:

```sql
-- 1. Bulk-load 10 million rows for tenant_id = 999
COPY events FROM '/tmp/tenant_999.csv' CSV;

-- 2. Planner still thinks tenant_id = 999 has 12 rows (stale pg_statistic)
--    It chooses a Nested Loop Join, burning minutes of CPU.
EXPLAIN (ANALYZE, BUFFERS)
SELECT e.id, u.email
FROM events e
JOIN users u ON u.id = e.user_id
WHERE e.tenant_id = 999;

-- 3. Refresh planner statistics immediately after large loads
ANALYZE events;
```

Two traps catch even experienced engineers here. First, **`EXPLAIN` estimates; `EXPLAIN ANALYZE` executes**. Run `EXPLAIN ANALYZE` on an `UPDATE` or `DELETE` without wrapping it in `BEGIN; ... ROLLBACK;` and you just mutated production data while profiling. Second, optimizers assume columns are statistically independent unless told otherwise. If `city = 'Bengaluru'` and `country = 'IN'` appear together, multiplying their individual selectivities ($P(A \land B) = P(A) \cdot P(B)$) severely underestimates row counts and triggers catastrophic join plans—which is why PostgreSQL provides `CREATE STATISTICS` for multivariate column correlation.

---

## 5. Optimistic vs. Pessimistic Concurrency: Queues vs. Retry Storms

Once multiple transactions target the same row simultaneously, you have to pick a collision strategy.

**Pessimistic Concurrency Control (PCC)** assumes conflict is likely and acquires locks before touching data—typically via Strict Two-Phase Locking (`2PL`), holding row locks until `COMMIT` or `ROLLBACK`. In SQL, that looks like:

```sql
BEGIN;
SELECT balance FROM accounts WHERE id = 42 FOR UPDATE;
-- Row 42 is locked; concurrent writers block in a lock queue
UPDATE accounts SET balance = balance - 500 WHERE id = 42;
COMMIT;
```

PCC delivers predictable queueing under heavy contention, at two costs: lock-table overhead on every read/write, and **deadlocks** whenever Transaction A locks row 1 then wants row 2 while Transaction B holds row 2 and wants row 1. Engines break deadlocks with a background wait-for cycle detector (PostgreSQL checks after `deadlock_timeout`, defaulting to 1 second) and abort one victim transaction. Enforcing a strict canonical lock order (always lock lower IDs first) prevents cycles outright.

**Optimistic Concurrency Control (OCC)** flips the bet. Transactions read freely without holding locks, compute updates locally, and verify at commit time that no other transaction modified the target rows since the read phase—usually via a version column or timestamp:

```sql
UPDATE inventory
SET stock = stock - 1, version = version + 1
WHERE sku = 'GPU-H100' AND version = 17 AND stock >= 1;
-- If affected_rows == 0, someone else won the race: abort and retry.
```

OCC shines when contention is low or transactions span slow application logic where holding DB locks would starve connections. Under **hot-key contention** (flash sales, celebrity counters), OCC collapses into **livelock**: dozens of transactions do full read-compute work, collide at commit, fail, and immediately retry—amplifying CPU load while throughput drops toward zero.

---

## 6. Distributed Consensus (Raft): Odd Quorums and the Stale-Leader Trap

When data lives on a single primary node, the kernel arbitrates truth. Split state across multiple servers over an unreliable network and you hit the consensus problem: nodes crash, packets arrive out of order, and links partition, yet the cluster must agree on a single ordered log without splitting into two competing primaries.

Raft solves this by breaking consensus into three clean subproblems: **leader election**, **log replication**, and **safety**. Every cluster runs in numbered **terms** (logical clocks). A candidate wins election only if it holds a log at least as up-to-date as a strict majority—a **quorum**—of nodes, and all writes route through the elected leader until a majority of nodes durably append the entry.

For a cluster of $N$ nodes tolerating $f$ crash failures, the quorum size $Q$ must satisfy:

$$
Q = \left\lfloor \frac{N}{2} \right\rfloor + 1, \qquad N = 2f + 1
$$

Plug in small integers and the "always deploy odd numbers" rule explains itself immediately:

- **$N = 3$**: $Q = 2$, tolerates $f = 1$ dead node.
- **$N = 4$**: $Q = 3$, **still tolerates only $f = 1$ dead node** ($4 - 3 = 1$), while paying for an extra server and waiting on a larger quorum!
- **$N = 5$**: $Q = 3$, tolerates $f = 2$ dead nodes.

Raft guarantees **Election Safety**—at most one leader can be elected in any given term—which stops two primaries from committing conflicting writes in the same term. Here is the catch people miss: **an isolated old leader does not instantly know it was deposed.**

If a network partition cuts the old leader off from the majority, the remaining nodes elect a new leader in term $T + 1$. Until the old leader's heartbeat quorum check fails, a client routed to that partitioned old leader can receive **stale reads** if the leader serves directly from local memory. Linearizable reads in Raft (used by `etcd` and CockroachDB) require either a `ReadIndex` quorum heartbeat check to prove leadership hasn't been superseded, or tightly bounded **leader leases** backed by hardware clock drift bounds.

---

## 7. Two-Phase Commit (2PC): The Blocking Protocol

Raft keeps *one* replicated state machine consistent across nodes. **Two-Phase Commit (2PC)** tries to make an atomic commit span *multiple independent databases or shards*—debiting Shard A while inserting an order into Shard B so either both commit or both roll back.

```mermaid
sequenceDiagram
    autonumber
    participant Coord as Transaction Coordinator
    participant ShardA as Participant A (Accounts)
    participant ShardB as Participant B (Orders)

    Note over Coord,ShardB: Phase 1 — Prepare (Voting)
    Coord->>ShardA: PREPARE tx_91
    Coord->>ShardB: PREPARE tx_91
    ShardA-->>Coord: YES (WAL fsynced, locks held)
    ShardB-->>Coord: YES (WAL fsynced, locks held)

    Note over Coord: Coordinator logs COMMIT...<br/>OR CRASHES HERE!

    alt Normal Phase 2 — Commit
        Coord->>ShardA: COMMIT tx_91
        Coord->>ShardB: COMMIT tx_91
        ShardA-->>Coord: ACK (Locks released)
        ShardB-->>Coord: ACK (Locks released)
    else Coordinator Crash Window
        Note over ShardA,ShardB: BLOCKED INDEFINITELY!<br/>Participants voted YES so they<br/>cannot unilaterally commit or abort.<br/>Row locks stay frozen until recovery.
    end
```

That middle crash window is why 2PC has a terrible reputation across microservice architectures. Once Participant A writes its `PREPARE` record to its WAL and answers `YES`, it has **surrendered its unilateral right to abort**. For all it knows, the coordinator already told Participant B to `COMMIT` before dying. So Participant A must keep those row locks frozen until the coordinator reboots and reads its own decision log.

Modern distributed SQL engines (Google Spanner, CockroachDB, TiDB) don't abandon 2PC—they fix its single point of failure by **backing the coordinator state itself with Raft/Paxos**. When the "coordinator" is a fault-tolerant Raft group rather than one ephemeral process, a crashed coordinator leader simply fails over in milliseconds. Across independent microservices (Postgres + Stripe + Kafka), you don't share a Raft group—which is why teams replace 2PC with the **Transactional Outbox pattern** and **Sagas** built on idempotency keys and compensating actions.

---

## 8. Consistent Hashing: Scaling Without Rehashing Everything

Suppose you shard a cache or database cluster across $N$ nodes using naive modulo hashing:

$$
\text{shard} = \text{hash}(\text{key}) \bmod N
$$

With $N = 4$, `hash(k) % 4` works cleanly—until traffic spikes and you scale to $N = 5$. Almost every single key changes its modulo remainder simultaneously. Roughly $80\%$ of your data has to migrate across the network at once, while cache hit rates collapse straight to the origin database.

**Consistent hashing** maps both server identifiers and data keys onto the same fixed circular hash space (for instance $[0, 2^{32})$ or $[0, 2^{64})$). Each key walks clockwise around the ring and lands on the first server it meets. Adding or removing a node only shifts keys owned by that specific arc—roughly $1/N$ of the dataset instead of $(N-1)/N$.

In production, plain consistent hashing still breaks without **virtual nodes (vnodes)**. Put only four physical servers on a ring and random hash spacing will hand one server $45\%$ of the ring while another gets $10\%$. Worse: if Server B crashes, $100\%$ of Server B's traffic slams directly into Server C clockwise, triggering a cascading overload.

Assigning 128 to 256 virtual tokens per physical server scatters each machine across the entire ring:
1. Key-space variance shrinks proportionally to $1 / \sqrt{v}$.
2. When a node dies, its traffic spreads across dozens of healthy neighbors instead of crushing one machine.
3. Beefier servers can hold proportionally more vnodes for weighted capacity.

One honest caveat from real cluster engineering: pure consistent hashing rings struggle with ordered range scans (`WHERE created_at BETWEEN ...`) and make shard-placement introspection awkward. That's why many modern storage systems (Redis Cluster's 16,384 fixed hash slots, CockroachDB's Raft-backed key ranges, or our earlier breakdown of [query-router hash sharding in Postgres](/posts/the-lifecycle-of-a-sharded-postgres-query)) prefer **explicit virtual buckets or dynamic range splits** stored in a lightweight metadata directory. You still get bounded data movement without ring arithmetic headaches.

---

## 9. Change Data Capture (CDC): Tail the Log, Never Dual-Write

Every growing product eventually needs the same user write in three places: PostgreSQL for transactions, Elasticsearch for full-text search, and Snowflake or ClickHouse for analytics.

The naive solution is **application dual-writes**: write to Postgres, then publish an event to Kafka. Dual-writes fail silently in two ways:
1. Your app pod crashes *after* the Postgres `COMMIT` and *before* the Kafka `produce()`. Now your search index is permanently missing an order.
2. Two concurrent updates race across the network: Request 1 writes `status = 'PAID'` to Postgres first, Request 2 writes `status = 'SHIPPED'` second, and Kafka receives them in reverse order. Postgres says `SHIPPED`; Elasticsearch says `PAID`.

Polling tables (`SELECT * FROM orders WHERE updated_at > $last_cursor`) isn't much better: it misses hard `DELETE`s, hammers read indexes, and silently skips rows whose transactions started *before* the cursor timestamp but committed *after* the poller swept past.

**Change Data Capture (CDC)** solves this cleanly by treating the database's own WAL as the single source of truth. Tools like Debezium attach as a logical replication consumer, stream committed changes in exact LSN commit order, and publish row-level change events to Kafka without touching the application's hot write path.

```mermaid
graph TB
    App["App Service"] -->|"1. Single Atomic Write"| PG["Primary DB (Postgres)<br/>wal_level = logical"]
    PG -->|"2. Sequential Append"| WAL["Write-Ahead Log<br/>(Commit Order LSN)"]
    WAL -->|"3. Logical Decoding<br/>(pgoutput / Replication Slot)"| CDC["CDC Connector<br/>(Debezium)"]
    CDC -->|"4. Ordered Event Stream"| Kafka["Kafka Topics"]
    Kafka --> Search["Search Index<br/>(Elasticsearch)"]
    Kafka --> DW["Analytics Warehouse<br/>(ClickHouse / Iceberg)"]
```

Three operational rules keep CDC from taking down your primary:
- **Physical WAL isn't enough.** Physical WAL logs low-level disk page byte offsets (`page 412, offset 88`). Downstream consumers need logical row schemas (`wal_level = logical` in Postgres; `binlog_format = ROW` in MySQL).
- **Guard your replication slots.** In Postgres, if a CDC consumer crashes and leaves an active replication slot unacknowledged, the primary **refuses to recycle old WAL segments**. Left unmonitored over a weekend, a dead Debezium worker will fill your primary SSD to 100% and crash the database. Always cap `max_slot_wal_keep_size`.
- **Expect at-least-once delivery.** CDC crashes and restarts replay from the last committed offset. Downstream consumers must be idempotent (keyed by LSN or event version).

---

## 10. CRDTs: Convergence Without a Leader, and What They Cannot Do

Consensus algorithms like Raft pay a real latency tax: every write requires a cross-network majority round trip, and during a network partition the minority side stops accepting writes altogether.

**Conflict-free Replicated Data Types (CRDTs)** take the AP side of [the CAP spectrum](/posts/distributed-systems-primer). Replicas accept concurrent writes locally—even while completely offline—and exchange updates later without a central coordinator.

That coordination-free merge works only if the data structure forms a **join-semilattice** where the merge operator $\sqcup$ satisfies three algebraic laws:

$$
\begin{aligned}
a \sqcup (b \sqcup c) &= (a \sqcup b) \sqcup c && \text{(Associative)} \\
a \sqcup b &= b \sqcup a && \text{(Commutative)} \\
a \sqcup a &= a && \text{(Idempotent)}
\end{aligned}
$$

Because order and duplicates mathematically do not matter, any two replicas that have received the same set of updates—in *any* arrival sequence, even with retried duplicate packets—converge to the exact same state (**Strong Eventual Consistency**).

In practice, CRDTs come in two flavors: **State-based (CvRDTs)** ship full state structs and merge via $\sqcup$ (dead simple over lossy networks, heavier payloads), while **Operation-based (CmRDTs)** broadcast compact mutations (smaller bandwidth, but require causal, exactly-once delivery from the transport layer). Real systems use structures like **G-Counters** (each node increments only its own slot in a `{node_id: count}` vector, summed on read), **Observed-Remove Sets (OR-Sets)**, and **Sequence CRDTs** powering collaborative editors like Figma, Automerge, and Yjs.

Two engineering traps separate hype from reality with CRDTs:
1. **Last-Write-Wins (LWW-Register) silently eats data.** Using wall-clock NTP timestamps to break ties sounds clean until one server's clock runs 80 ms behind another's—causing newer writes to be silently discarded on merge. If you need LWW semantics, pair timestamps with **Hybrid Logical Clocks (HLC)** and a deterministic node-ID tiebreaker.
2. **CRDTs cannot enforce cross-key or bounded invariants.** A CRDT counter can merge concurrent increments and decrements all day, yet it *cannot* guarantee `bank_balance >= 0` or `unique_username` or `last_concert_ticket` across two partitioned replicas. Global invariants require coordination—either Raft, 2PC, or an explicit escrow quota.

---

## The Cost Never Vanishes—It Just Moves

Every mechanism on this list is a physical trade-off disguised as a feature.

MVCC buys lock-free reads and hands you dead-tuple bloat and `VACUUM` wraparound pressure. WAL buys sequential commit speed and demands `fsync` group commits plus full-page torn-write insurance. LSM-Trees escape B+ tree write amplification and pay it back in compaction storms. Raft buys linearizable single-primary truth and gives up minority-partition availability; CRDTs keep every replica writable offline and give up global cross-key invariants.

When a database stalls at 2 AM, it isn't misbehaving. It is simply sending you the bill for a trade-off you didn't realize you signed up for.
