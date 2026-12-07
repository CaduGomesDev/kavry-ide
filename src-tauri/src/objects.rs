//! Database objects beyond tables (functions, sequences, types, triggers) and
//! their DDL ("CREATE ..." source), like Navicat's object list and DDL tab.

use crate::db::{client, DbState};
use serde::Serialize;
use tauri::State;
use tokio_postgres::Client;

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DbObject {
    /// For functions the full signature (`name(int, text)`), unique per schema.
    pub name: String,
    /// function | procedure | aggregate | sequence | type | trigger
    pub kind: String,
    pub detail: String,
}

#[tauri::command]
pub async fn list_objects(state: State<'_, DbState>, id: String, schema: String) -> Result<Vec<DbObject>, String> {
    let c = client(&state, &id).await?;
    objects(&c, &schema).await
}

#[tauri::command]
pub async fn object_ddl(state: State<'_, DbState>, id: String, schema: String, name: String, kind: String) -> Result<String, String> {
    let c = client(&state, &id).await?;
    ddl(&c, &schema, &name, &kind).await
}

pub async fn objects(c: &Client, schema: &str) -> Result<Vec<DbObject>, String> {
    let rows = c
        .query(
            "select quote_ident(p.proname) || '(' || pg_get_function_identity_arguments(p.oid) || ')', case p.prokind when 'p' then 'procedure' when 'a' then 'aggregate' else 'function' end,
                    coalesce(pg_get_function_result(p.oid), '')
               from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = $1 and p.prokind in ('f','p','a')
                and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
             union all
             select c.relname, 'sequence', format_type(s.seqtypid, null)
               from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_sequence s on s.seqrelid = c.oid
              where n.nspname = $1 and c.relkind = 'S'
             union all
             select t.typname, 'type', case t.typtype when 'e' then 'enum' when 'd' then 'domain' when 'c' then 'composto' else 'tipo' end
               from pg_type t join pg_namespace n on n.oid = t.typnamespace
              where n.nspname = $1 and t.typtype in ('e','d','c')
                and (t.typtype <> 'c' or exists (select 1 from pg_class c where c.oid = t.typrelid and c.relkind = 'c'))
                and not exists (select 1 from pg_depend d where d.objid = t.oid and d.deptype = 'e')
             union all
             select c.relname || '.' || tg.tgname, 'trigger', c.relname
               from pg_trigger tg join pg_class c on c.oid = tg.tgrelid join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = $1 and not tg.tgisinternal
             order by 2, 1",
            &[&schema.to_string()],
        )
        .await
        .map_err(|e| crate::db::friendly_error(&e))?;
    Ok(rows.iter().map(|r| DbObject { name: r.get(0), kind: r.get(1), detail: r.get(2) }).collect())
}

fn q(ident: &str) -> String {
    format!("\"{}\"", ident.replace('"', "\"\""))
}

/// `CREATE ...` source of an object.
pub async fn ddl(c: &Client, schema: &str, name: &str, kind: &str) -> Result<String, String> {
    let one = |sql: &'static str, args: Vec<String>| async move {
        let params: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = args.iter().map(|a| a as _).collect();
        c.query_opt(sql, &params)
            .await
            .map_err(|e| crate::db::friendly_error(&e))?
            .map(|r| r.get::<_, String>(0))
            .ok_or_else(|| format!("Objeto não encontrado: {schema}.{name}"))
    };
    let fq = format!("{}.{}", q(schema), q(name));
    match kind {
        "table" | "foreign" => table_ddl(c, schema, name, true).await,
        "view" => Ok(format!(
            "create or replace view {fq} as\n{}",
            one("select pg_get_viewdef(format('%I.%I', $1::text, $2::text)::regclass, true)", vec![schema.into(), name.into()]).await?
        )),
        "matview" => Ok(format!(
            "create materialized view {fq} as\n{}",
            one("select pg_get_viewdef(format('%I.%I', $1::text, $2::text)::regclass, true)", vec![schema.into(), name.into()]).await?
        )),
        "function" | "procedure" => {
            // `name` is the signature from list_objects, e.g. soma(a integer, b integer).
            Ok(one(
                "select pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = $1 and quote_ident(p.proname) || '(' || pg_get_function_identity_arguments(p.oid) || ')' = $2",
                vec![schema.into(), name.into()],
            )
            .await?
                + ";")
        }
        "aggregate" => Err("Agregados não têm DDL exibível.".into()),
        "sequence" => one(
            "select format('create sequence %I.%I as %s increment by %s minvalue %s maxvalue %s start with %s cache %s%s;',
                    n.nspname, c.relname, format_type(s.seqtypid, null), s.seqincrement, s.seqmin, s.seqmax, s.seqstart, s.seqcache,
                    case when s.seqcycle then ' cycle' else '' end)
               from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_sequence s on s.seqrelid = c.oid
              where n.nspname = $1 and c.relname = $2",
            vec![schema.into(), name.into()],
        )
        .await,
        "type" => type_ddl(c, schema, name).await,
        "trigger" => {
            let (table, trigger) = name.split_once('.').ok_or("Gatilho inválido")?;
            Ok(one(
                "select pg_get_triggerdef(tg.oid, true) from pg_trigger tg join pg_class c on c.oid = tg.tgrelid
                   join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relname = $2 and tg.tgname = $3",
                vec![schema.into(), table.into(), trigger.into()],
            )
            .await?
                + ";")
        }
        other => Err(format!("Tipo de objeto desconhecido: {other}")),
    }
}

async fn type_ddl(c: &Client, schema: &str, name: &str) -> Result<String, String> {
    let r = c
        .query_opt(
            "select t.typtype::text,
                    (select string_agg(quote_literal(e.enumlabel), ', ' order by e.enumsortorder) from pg_enum e where e.enumtypid = t.oid),
                    format_type(t.typbasetype, t.typtypmod), t.typnotnull, t.typdefault,
                    (select string_agg(' ' || pg_get_constraintdef(k.oid), '' order by k.conname) from pg_constraint k where k.contypid = t.oid),
                    (select string_agg(quote_ident(a.attname) || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum)
                       from pg_attribute a where a.attrelid = t.typrelid and a.attnum > 0 and not a.attisdropped)
               from pg_type t join pg_namespace n on n.oid = t.typnamespace
              where n.nspname = $1 and t.typname = $2",
            &[&schema.to_string(), &name.to_string()],
        )
        .await
        .map_err(|e| crate::db::friendly_error(&e))?
        .ok_or_else(|| format!("Tipo não encontrado: {schema}.{name}"))?;
    let fq = format!("{}.{}", q(schema), q(name));
    Ok(match r.get::<_, String>(0).as_str() {
        "e" => format!("create type {fq} as enum ({});", r.get::<_, Option<String>>(1).unwrap_or_default()),
        "d" => {
            let mut s = format!("create domain {fq} as {}", r.get::<_, String>(2));
            if let Some(d) = r.get::<_, Option<String>>(4) {
                s += &format!(" default {d}");
            }
            if r.get::<_, bool>(3) {
                s += " not null";
            }
            s + &r.get::<_, Option<String>>(5).unwrap_or_default() + ";"
        }
        _ => format!("create type {fq} as ({});", r.get::<_, Option<String>>(6).unwrap_or_default()),
    })
}

/// CREATE TABLE with columns, constraints, indexes, owned sequences and comments.
/// Without `with_fks` the foreign keys are left out (backups add them after the data).
pub async fn table_ddl(c: &Client, schema: &str, table: &str, with_fks: bool) -> Result<String, String> {
    let rel = format!("{}.{}", q(schema), q(table));
    let oid: u32 = c
        .query_opt(
            "select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relname = $2",
            &[&schema.to_string(), &table.to_string()],
        )
        .await
        .map_err(|e| crate::db::friendly_error(&e))?
        .ok_or_else(|| format!("Tabela não encontrada: {schema}.{table}"))?
        .get(0);
    let e = |e: tokio_postgres::Error| crate::db::friendly_error(&e);
    let mut out = String::new();

    // Sequences owned by columns (serial), created first so the defaults resolve.
    let seqs = c
        .query(
            "select format('%I.%I', sn.nspname, s.relname), a.attname, format_type(q.seqtypid, null)
               from pg_depend d join pg_class s on s.oid = d.objid and s.relkind = 'S'
               join pg_namespace sn on sn.oid = s.relnamespace join pg_sequence q on q.seqrelid = s.oid
               join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
              where d.refobjid = $1 and d.deptype = 'a' order by 1",
            &[&oid],
        )
        .await
        .map_err(e)?;
    for s in &seqs {
        out += &format!("create sequence if not exists {} as {};\n", s.get::<_, String>(0), s.get::<_, String>(2));
    }
    if !seqs.is_empty() {
        out += "\n";
    }

    let cols = c
        .query(
            "select quote_ident(a.attname), format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid),
                    a.attidentity::text, a.attgenerated::text,
                    case when a.attcollation <> t.typcollation then (select quote_ident(cl.collname) from pg_collation cl where cl.oid = a.attcollation) end
               from pg_attribute a join pg_type t on t.oid = a.atttypid
               left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
              where a.attrelid = $1 and a.attnum > 0 and not a.attisdropped order by a.attnum",
            &[&oid],
        )
        .await
        .map_err(e)?;
    let mut lines: Vec<String> = cols
        .iter()
        .map(|r| {
            let mut l = format!("  {} {}", r.get::<_, String>(0), r.get::<_, String>(1));
            if let Some(coll) = r.get::<_, Option<String>>(6) {
                l += &format!(" collate {coll}");
            }
            match (r.get::<_, String>(4).as_str(), r.get::<_, String>(5).as_str(), r.get::<_, Option<String>>(3)) {
                ("a", _, _) => l += " generated always as identity",
                ("d", _, _) => l += " generated by default as identity",
                (_, "s", Some(expr)) => l += &format!(" generated always as ({expr}) stored"),
                (_, _, Some(expr)) => l += &format!(" default {expr}"),
                _ => {}
            }
            if r.get::<_, bool>(2) {
                l += " not null";
            }
            l
        })
        .collect();

    let cons = c
        .query(
            "select quote_ident(conname), pg_get_constraintdef(oid, true) from pg_constraint
              where conrelid = $1 and contype in ('p','u','c','f','x') and ($2 or contype <> 'f')
              order by case contype when 'p' then 0 when 'u' then 1 when 'c' then 2 when 'x' then 3 else 4 end, conname",
            &[&oid, &with_fks],
        )
        .await
        .map_err(e)?;
    lines.extend(cons.iter().map(|r| format!("  constraint {} {}", r.get::<_, String>(0), r.get::<_, String>(1))));
    out += &format!("create table {rel} (\n{}\n);\n", lines.join(",\n"));

    for s in &seqs {
        out += &format!("alter sequence {} owned by {rel}.{};\n", s.get::<_, String>(0), q(&s.get::<_, String>(1)));
    }

    // Indexes not created by constraints.
    let idx = c
        .query(
            "select pg_get_indexdef(i.indexrelid) from pg_index i
              where i.indrelid = $1 and not exists (select 1 from pg_constraint k where k.conindid = i.indexrelid and k.conrelid = $1)
              order by 1",
            &[&oid],
        )
        .await
        .map_err(e)?;
    if !idx.is_empty() {
        out += "\n";
    }
    for r in &idx {
        out += &format!("{};\n", r.get::<_, String>(0));
    }

    let comments = c
        .query(
            "select case when d.objsubid = 0 then null else quote_ident(a.attname) end, quote_literal(d.description)
               from pg_description d left join pg_attribute a on a.attrelid = d.objoid and a.attnum = d.objsubid
              where d.objoid = $1 and d.classoid = 'pg_class'::regclass order by d.objsubid",
            &[&oid],
        )
        .await
        .map_err(e)?;
    if !comments.is_empty() {
        out += "\n";
    }
    for r in &comments {
        match r.get::<_, Option<String>>(0) {
            None => out += &format!("comment on table {rel} is {};\n", r.get::<_, String>(1)),
            Some(col) => out += &format!("comment on column {rel}.{col} is {};\n", r.get::<_, String>(1)),
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn connect() -> Option<Client> {
        let addr = std::env::var("KAVRY_TEST_PG").ok()?;
        let (host, port) = addr.split_once(':')?;
        let (c, conn) = tokio_postgres::Config::new()
            .host(host)
            .port(port.parse().ok()?)
            .user("postgres")
            .password("kavry")
            .dbname("postgres")
            .connect(tokio_postgres::NoTls)
            .await
            .ok()?;
        tokio::spawn(conn);
        Some(c)
    }

    /// Catalog fingerprint of a schema's tables (columns, constraints, indexes, comments).
    async fn shape(c: &Client, schema: &str) -> Vec<String> {
        let sql = "select string_agg(x, E'\\n' order by x) from (
              select c.relname || ' col ' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || ' ' || a.attnotnull
                     || ' ' || coalesce(replace(pg_get_expr(d.adbin, d.adrelid), n.nspname || '.', ''), '-') || ' ' || a.attidentity::text || a.attgenerated::text
                from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid
                left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
               where n.nspname = $1 and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
              union all select c.relname || ' con ' || k.conname || ' ' || replace(pg_get_constraintdef(k.oid), n.nspname || '.', '')
                from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1
              union all select replace(replace(pg_get_indexdef(i.indexrelid), n.nspname || '.', ''), ' ' || n.nspname, '')
                from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1
              union all select c.relname || ' comment ' || d.objsubid || ' ' || d.description
                from pg_description d join pg_class c on c.oid = d.objoid join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1
            ) t(x)";
        let r: Option<String> = c.query_one(sql, &[&schema]).await.unwrap().get(0);
        r.unwrap_or_default().lines().map(String::from).collect()
    }

    #[tokio::test]
    async fn ddl_recria_tabela_igual() {
        let Some(c) = connect().await else { return };
        c.batch_execute(
            "drop schema if exists d1 cascade; drop schema if exists d2 cascade; create schema d1; create schema d2;
             create type d1.humor as enum ('feliz', 'triste');
             create domain d1.email as text check (value like '%@%');
             create table d1.clientes (id serial primary key, nome varchar(80) not null collate \"C\", email text unique,
                criado timestamptz not null default now(), saldo numeric(12,2) default 0 check (saldo >= 0));
             create table d1.\"Pedidos\" (id bigint generated always as identity primary key,
                cliente_id int not null references d1.clientes(id) on delete cascade,
                total numeric(12,2), dobro numeric generated always as (total * 2) stored, tags text[] default '{}',
                unique (cliente_id, total));
             create index pedidos_total on d1.\"Pedidos\" (total desc) where total > 0;
             comment on table d1.clientes is 'Quem compra';
             comment on column d1.clientes.nome is 'Nome d''ele';
             create view d1.ricos as select id, nome from d1.clientes where saldo > 1000;
             create function d1.soma(a int, b int) returns int language sql immutable as $$ select a + b $$;
             create function d1.toca() returns trigger language plpgsql as $$ begin new.criado := now(); return new; end $$;
             create trigger t_toca before update on d1.clientes for each row execute function d1.toca();",
        )
        .await
        .unwrap();

        // Objects list.
        let objs = objects(&c, "d1").await.unwrap();
        let names: Vec<_> = objs.iter().map(|o| format!("{}:{}", o.kind, o.name)).collect();
        for want in ["function:soma(a integer, b integer)", "sequence:clientes_id_seq", "type:humor", "type:email", "trigger:clientes.t_toca"] {
            assert!(names.iter().any(|n| n == want || n.replace("d1.", "") == want.replace("d1.", "")), "faltou {want} em {names:?}");
        }

        // Recreate everything from the DDL in another schema; the catalog must match.
        let mut script = String::new();
        script += &ddl(&c, "d1", "humor", "type").await.unwrap();
        script += "\n";
        script += &ddl(&c, "d1", "email", "type").await.unwrap();
        script += "\n";
        script += &ddl(&c, "d1", "clientes", "table").await.unwrap();
        script += &ddl(&c, "d1", "Pedidos", "table").await.unwrap();
        script += &ddl(&c, "d1", "ricos", "view").await.unwrap();
        script += ";\n";
        let soma = objs.iter().find(|o| o.kind == "function" && o.name.contains("soma")).unwrap();
        script += &ddl(&c, "d1", &soma.name, "function").await.unwrap();
        script += "\n";
        let toca = objs.iter().find(|o| o.kind == "function" && o.name.contains("toca")).unwrap();
        script += &ddl(&c, "d1", &toca.name, "function").await.unwrap();
        script += "\n";
        script += &ddl(&c, "d1", "clientes.t_toca", "trigger").await.unwrap();
        let script = script.replace("\"d1\".", "\"d2\".").replace("d1.", "d2.");
        c.batch_execute(&script).await.unwrap_or_else(|e| panic!("{e}\n---\n{script}"));

        let d1 = shape(&c, "d1").await;
        assert!(d1.len() >= 20, "{d1:?}");
        assert_eq!(d1, shape(&c, "d2").await, "\n{script}");
        assert!(ddl(&c, "d1", "sequencia_que_nao_existe", "sequence").await.is_err());
        assert!(ddl(&c, "d1", "clientes_id_seq", "sequence").await.unwrap().starts_with("create sequence \"d1\".\"clientes_id_seq\"")
            || ddl(&c, "d1", "clientes_id_seq", "sequence").await.unwrap().starts_with("create sequence d1.clientes_id_seq"));
        c.batch_execute("drop schema d1 cascade; drop schema d2 cascade").await.unwrap();
    }
}
