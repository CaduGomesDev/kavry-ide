// Queries of the server monitor (all read-only). Kept here so they can be
// tested against a real server with plain node.

/** Sessions on the server, except the monitor's own. */
export const SESSIONS = `
select pid::text, usename as "user", datname as "database", application_name as app,
       coalesce(client_addr::text, 'local') as client, state,
       to_char(now() - coalesce(query_start, backend_start), 'HH24:MI:SS') as "duration",
       extract(epoch from now() - coalesce(query_start, backend_start))::int::text as seconds,
       coalesce(wait_event_type || ': ' || wait_event, '') as waiting,
       backend_type as kind, left(query, 2000) as query
  from pg_stat_activity
 where pid <> pg_backend_pid()
 order by (state = 'active') desc, query_start nulls last`;

/** Who is blocked by whom (pg_blocking_pids), with both queries. */
export const LOCKS = `
select w.pid::text as blocked_pid, w.usename as blocked_user, left(w.query, 500) as blocked_query,
       to_char(now() - w.query_start, 'HH24:MI:SS') as waiting_for,
       b.pid::text as blocking_pid, b.usename as blocking_user, b.state as blocking_state, left(b.query, 500) as blocking_query
  from pg_stat_activity w
  join lateral unnest(pg_blocking_pids(w.pid)) as bp(pid) on true
  join pg_stat_activity b on b.pid = bp.pid
 order by w.query_start`;

/** Largest tables with index/toast split and dead rows. */
export const SIZES = `
select n.nspname as "schema", c.relname as "table",
       pg_size_pretty(pg_total_relation_size(c.oid)) as total,
       pg_size_pretty(pg_relation_size(c.oid)) as data,
       pg_size_pretty(pg_indexes_size(c.oid)) as indexes,
       pg_total_relation_size(c.oid)::text as bytes,
       (case when c.reltuples >= 0 then c.reltuples::bigint else coalesce(s.n_live_tup, 0) end)::text as live_rows, coalesce(s.n_dead_tup, 0)::text as dead_rows,
       coalesce(to_char(greatest(s.last_vacuum, s.last_autovacuum), 'DD/MM HH24:MI'), '—') as last_vacuum
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  left join pg_stat_user_tables s on s.relid = c.oid
 where c.relkind in ('r','p','m') and n.nspname not in ('pg_catalog','information_schema') and n.nspname not like 'pg_toast%'
 order by pg_total_relation_size(c.oid) desc
 limit 200`;

/** Indexes never used since the stats reset (candidates to drop). */
export const UNUSED_INDEXES = `
select s.schemaname as "schema", s.relname as "table", s.indexrelname as "index",
       pg_size_pretty(pg_relation_size(s.indexrelid)) as size, s.idx_scan::text as scans
  from pg_stat_user_indexes s join pg_index i on i.indexrelid = s.indexrelid
 where s.idx_scan = 0 and not i.indisunique and not i.indisprimary
 order by pg_relation_size(s.indexrelid) desc
 limit 100`;

export const OVERVIEW = `
select current_database() as "database", pg_size_pretty(pg_database_size(current_database())) as size,
       split_part(version(), ',', 1) as version,
       to_char(now() - pg_postmaster_start_time(), 'DD"d" HH24"h"MI"m"') as uptime,
       (select count(*) from pg_stat_activity where backend_type = 'client backend')::text as connections,
       current_setting('max_connections') as max_connections,
       (select count(*) from pg_stat_activity where state = 'active' and pid <> pg_backend_pid())::text as active,
       coalesce((select round(100.0 * sum(blks_hit) / nullif(sum(blks_hit) + sum(blks_read), 0), 1)::text
                   from pg_stat_database where datname = current_database()), '—') as cache_hit,
       (select xact_commit::text from pg_stat_database where datname = current_database()) as commits,
       (select xact_rollback::text from pg_stat_database where datname = current_database()) as rollbacks,
       (select deadlocks::text from pg_stat_database where datname = current_database()) as deadlocks`;

export const cancelSql = (pid: string) => `select pg_cancel_backend(${Number(pid)})`;
export const terminateSql = (pid: string) => `select pg_terminate_backend(${Number(pid)})`;
