//! Backup and restore without pg_dump: a plain `.sql` file in pg_dump's
//! format (DDL + `COPY ... FROM stdin` data blocks), which `psql` can also run.
//!
//! Backups use their own connection with `search_path = pg_catalog`, so every
//! name the server prints comes schema-qualified, inside one REPEATABLE READ
//! snapshot (a consistent copy even while others write).

use crate::db::{friendly_error, open_dedicated};
use crate::objects::{ddl, table_ddl};
use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use std::io::Write;
use tauri::{AppHandle, Emitter};
use tokio_postgres::Client;

fn q(ident: &str) -> String {
    format!("\"{}\"", ident.replace('"', "\"\""))
}

fn e(err: tokio_postgres::Error) -> String {
    friendly_error(&err)
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub step: String,
    pub done: usize,
    pub total: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSummary {
    pub tables: usize,
    pub rows: u64,
    pub bytes: u64,
}

/// Writes the backup of `schemas` to `out`.
pub async fn dump<W: Write>(
    c: &Client,
    schemas: &[String],
    with_data: bool,
    out: &mut W,
    mut progress: impl FnMut(Progress),
) -> Result<BackupSummary, String> {
    let w = |out: &mut W, s: &str| out.write_all(s.as_bytes()).map_err(|e| format!("Erro ao gravar o arquivo: {e}"));
    c.batch_execute("begin isolation level repeatable read read only; set local search_path = pg_catalog;").await.map_err(e)?;

    w(out, &format!(
        "-- Backup do Kavry · schemas: {}\n-- Restaure pelo Kavry ou com: psql -f arquivo.sql\n\n\
         set statement_timeout = 0;\nset client_encoding = 'UTF8';\nset standard_conforming_strings = on;\n\
         set check_function_bodies = false;\nset client_min_messages = warning;\nselect pg_catalog.set_config('search_path', '', false);\n\n",
        schemas.join(", ")
    ))?;

    let mut tables: Vec<(String, String)> = Vec::new();
    for s in schemas {
        let rows = c
            .query(
                "select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = $1 and c.relkind in ('r','p') and not c.relispartition order by c.oid",
                &[s],
            )
            .await
            .map_err(e)?;
        tables.extend(rows.iter().map(|r| (s.clone(), r.get(0))));
    }
    let total = tables.len();

    // 1. Schemas, types, functions, standalone sequences.
    for s in schemas {
        if s != "public" {
            w(out, &format!("create schema if not exists {};\n", q(s)))?;
        }
        let types = c
            .query(
                "select t.typname from pg_type t join pg_namespace n on n.oid = t.typnamespace
                  where n.nspname = $1 and (t.typtype in ('e','d') or (t.typtype = 'c' and exists (select 1 from pg_class c where c.oid = t.typrelid and c.relkind = 'c')))
                    and not exists (select 1 from pg_depend d where d.objid = t.oid and d.deptype = 'e')
                  order by case t.typtype when 'e' then 0 when 'c' then 1 else 2 end, t.oid",
                &[s],
            )
            .await
            .map_err(e)?;
        for t in &types {
            w(out, &format!("{}\n", ddl(c, s, &t.get::<_, String>(0), "type").await?))?;
        }
        let funcs = c
            .query(
                "select quote_ident(p.proname) || '(' || pg_get_function_identity_arguments(p.oid) || ')', p.prokind::text
                   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = $1 and p.prokind in ('f','p')
                    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') order by p.oid",
                &[s],
            )
            .await
            .map_err(e)?;
        for f in &funcs {
            let kind = if f.get::<_, String>(1) == "p" { "procedure" } else { "function" };
            w(out, &format!("\n{}\n", ddl(c, s, &f.get::<_, String>(0), kind).await?))?;
        }
        let seqs = c
            .query(
                "select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = $1 and c.relkind = 'S'
                    and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype in ('a','i')) order by c.oid",
                &[s],
            )
            .await
            .map_err(e)?;
        for sq in &seqs {
            w(out, &format!("{}\n", ddl(c, s, &sq.get::<_, String>(0), "sequence").await?))?;
        }
    }

    // 2. Tables (foreign keys come after the data).
    w(out, "\n")?;
    for (i, (s, t)) in tables.iter().enumerate() {
        progress(Progress { step: format!("estrutura de {s}.{t}"), done: i, total });
        w(out, &format!("\n{}", table_ddl(c, s, t, false).await?))?;
    }

    // 3. Data, as COPY blocks.
    let mut rows_total = 0u64;
    if with_data {
        for (i, (s, t)) in tables.iter().enumerate() {
            progress(Progress { step: format!("dados de {s}.{t}"), done: i, total });
            let cols: Vec<String> = c
                .query(
                    "select quote_ident(a.attname) from pg_attribute a join pg_class c on c.oid = a.attrelid
                       join pg_namespace n on n.oid = c.relnamespace
                      where n.nspname = $1 and c.relname = $2 and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
                      order by a.attnum",
                    &[s, t],
                )
                .await
                .map_err(e)?
                .iter()
                .map(|r| r.get(0))
                .collect();
            let target = format!("{}.{} ({})", q(s), q(t), cols.join(", "));
            w(out, &format!("\ncopy {target} from stdin;\n"))?;
            let stream = c.copy_out(&format!("copy {target} to stdout")).await.map_err(e)?;
            futures_util::pin_mut!(stream);
            let mut last = b'\n';
            while let Some(chunk) = stream.next().await {
                let chunk = chunk.map_err(e)?;
                rows_total += chunk.iter().filter(|&&b| b == b'\n').count() as u64;
                if let Some(&b) = chunk.last() {
                    last = b;
                }
                out.write_all(&chunk).map_err(|e| format!("Erro ao gravar o arquivo: {e}"))?;
            }
            if last != b'\n' {
                w(out, "\n")?;
            }
            w(out, "\\.\n")?;
        }
    }

    // 4. Sequence positions, foreign keys, views, triggers.
    w(out, "\n")?;
    for s in schemas {
        let seqs = c
            .query(
                "select format('%I.%I', schemaname, sequencename), last_value from pg_sequences
                  where schemaname = $1 and last_value is not null order by 1",
                &[s],
            )
            .await
            .map_err(e)?;
        for r in &seqs {
            w(out, &format!("select pg_catalog.setval('{}', {}, true);\n", r.get::<_, String>(0).replace('\'', "''"), r.get::<_, i64>(1)))?;
        }
    }
    for (s, t) in &tables {
        let fks = c
            .query(
                "select quote_ident(k.conname), pg_get_constraintdef(k.oid, true) from pg_constraint k
                   join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = $1 and c.relname = $2 and k.contype = 'f' order by k.conname",
                &[s, t],
            )
            .await
            .map_err(e)?;
        for r in &fks {
            w(out, &format!("alter table {}.{} add constraint {} {};\n", q(s), q(t), r.get::<_, String>(0), r.get::<_, String>(1)))?;
        }
    }
    for s in schemas {
        let views = c
            .query(
                "select c.relname, c.relkind::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = $1 and c.relkind in ('v','m') order by c.oid",
                &[s],
            )
            .await
            .map_err(e)?;
        for v in &views {
            let (name, kind): (String, String) = (v.get(0), v.get(1));
            let src = ddl(c, s, &name, if kind == "m" { "matview" } else { "view" }).await?;
            w(out, &format!("\n{};\n", src.trim_end().trim_end_matches(';')))?;
        }
        let triggers = c
            .query(
                "select c.relname || '.' || tg.tgname from pg_trigger tg join pg_class c on c.oid = tg.tgrelid
                   join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and not tg.tgisinternal order by 1",
                &[s],
            )
            .await
            .map_err(e)?;
        for tg in &triggers {
            w(out, &format!("{}\n", ddl(c, s, &tg.get::<_, String>(0), "trigger").await?))?;
        }
    }
    c.batch_execute("commit").await.map_err(e)?;
    out.flush().map_err(|e| e.to_string())?;
    progress(Progress { step: "concluído".into(), done: total, total });
    Ok(BackupSummary { tables: total, rows: rows_total, bytes: 0 })
}

/// A piece of a script: a statement, or a COPY statement with its data.
#[derive(Debug, PartialEq)]
pub enum Piece {
    Sql(String),
    Copy { sql: String, data: String },
}

/// Splits a plain SQL script (ours or pg_dump's) into statements and COPY
/// blocks. Respects quotes, dollar quotes and comments; skips psql meta-commands.
pub fn split_script(text: &str) -> Vec<Piece> {
    let c: Vec<char> = text.chars().collect();
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut i = 0;
    let at_line_start = |cur: &str| cur.trim().is_empty();
    while i < c.len() {
        let ch = c[i];
        // psql meta-command (\connect, \restrict...) at the start of a statement: skip the line.
        if ch == '\\' && at_line_start(&cur) {
            while i < c.len() && c[i] != '\n' {
                i += 1;
            }
            continue;
        }
        match ch {
            '-' if c.get(i + 1) == Some(&'-') => {
                while i < c.len() && c[i] != '\n' {
                    i += 1;
                }
            }
            '/' if c.get(i + 1) == Some(&'*') => {
                let mut depth = 0;
                while i < c.len() {
                    if c[i] == '/' && c.get(i + 1) == Some(&'*') {
                        depth += 1;
                        i += 2;
                    } else if c[i] == '*' && c.get(i + 1) == Some(&'/') {
                        depth -= 1;
                        i += 2;
                        if depth == 0 {
                            break;
                        }
                    } else {
                        i += 1;
                    }
                }
            }
            '\'' | '"' => {
                let backslash = ch == '\'' && i > 0 && matches!(c[i - 1], 'e' | 'E');
                cur.push(ch);
                i += 1;
                while i < c.len() {
                    cur.push(c[i]);
                    if backslash && c[i] == '\\' && i + 1 < c.len() {
                        cur.push(c[i + 1]);
                        i += 2;
                        continue;
                    }
                    if c[i] == ch {
                        if c.get(i + 1) == Some(&ch) {
                            cur.push(ch);
                            i += 2;
                            continue;
                        }
                        i += 1;
                        break;
                    }
                    i += 1;
                }
            }
            '$' => {
                let mut j = i + 1;
                while j < c.len() && (c[j].is_alphanumeric() || c[j] == '_') {
                    j += 1;
                }
                let digit = c.get(i + 1).is_some_and(|x| x.is_ascii_digit());
                if j < c.len() && c[j] == '$' && !digit {
                    let tag: String = c[i..=j].iter().collect();
                    cur.push_str(&tag);
                    i = j + 1;
                    let rest: String = c[i..].iter().collect();
                    let len = rest.find(&tag).map(|p| rest[..p].chars().count()).unwrap_or(c.len() - i);
                    cur.extend(&c[i..i + len]);
                    i += len;
                    if i < c.len() {
                        cur.push_str(&tag);
                        i += tag.chars().count();
                    }
                } else {
                    cur.push('$');
                    i += 1;
                }
            }
            ';' => {
                i += 1;
                let sql = cur.trim().to_string();
                cur.clear();
                if sql.is_empty() {
                    continue;
                }
                let lower = sql.to_lowercase();
                if lower.starts_with("copy ") && lower.trim_end().ends_with("from stdin") {
                    // Data runs from the next line up to a line with only "\.".
                    while i < c.len() && c[i] != '\n' {
                        i += 1;
                    }
                    i += 1;
                    let mut data = String::new();
                    loop {
                        if i >= c.len() {
                            break;
                        }
                        let end = c[i..].iter().position(|&x| x == '\n').map(|p| i + p).unwrap_or(c.len());
                        let line: String = c[i..end].iter().collect();
                        i = end + 1;
                        if line.trim_end_matches('\r') == "\\." {
                            break;
                        }
                        data.push_str(&line);
                        data.push('\n');
                    }
                    out.push(Piece::Copy { sql, data });
                } else {
                    out.push(Piece::Sql(sql));
                }
            }
            _ => {
                cur.push(ch);
                i += 1;
            }
        }
    }
    let rest = cur.trim();
    if !rest.is_empty() {
        out.push(Piece::Sql(rest.to_string()));
    }
    out
}

/// Runs a script in one transaction (all or nothing).
pub async fn restore(c: &Client, text: &str, mut progress: impl FnMut(Progress)) -> Result<usize, String> {
    let pieces = split_script(text);
    let total = pieces.len();
    c.batch_execute("begin").await.map_err(e)?;
    let result: Result<(), String> = async {
        for (i, p) in pieces.iter().enumerate() {
            if i % 25 == 0 {
                progress(Progress { step: "restaurando".into(), done: i, total });
            }
            match p {
                Piece::Sql(sql) => c.batch_execute(sql).await.map_err(|err| format!("{}\nNo comando: {}", e(err), first_line(sql)))?,
                Piece::Copy { sql, data } => {
                    let sink = c.copy_in(sql.as_str()).await.map_err(e)?;
                    futures_util::pin_mut!(sink);
                    sink.send(bytes::Bytes::from(data.clone())).await.map_err(|err| format!("{}\nNo comando: {}", e(err), first_line(sql)))?;
                    sink.finish().await.map_err(|err| format!("{}\nNo comando: {}", e(err), first_line(sql)))?;
                }
            }
        }
        Ok(())
    }
    .await;
    match result {
        Ok(()) => {
            c.batch_execute("commit").await.map_err(e)?;
            progress(Progress { step: "concluído".into(), done: total, total });
            Ok(total)
        }
        Err(err) => {
            let _ = c.batch_execute("rollback").await;
            Err(format!("Nada foi restaurado (tudo ou nada): {err}"))
        }
    }
}

fn first_line(sql: &str) -> String {
    let l = sql.lines().next().unwrap_or("");
    if l.len() > 120 { format!("{}…", &l[..l.char_indices().nth(120).map(|(i, _)| i).unwrap_or(l.len())]) } else { l.to_string() }
}

#[tauri::command]
pub async fn backup_database(app: AppHandle, id: String, schemas: Vec<String>, path: String, with_data: bool) -> Result<BackupSummary, String> {
    let c = open_dedicated(&app, &id).await?;
    let file = std::fs::File::create(&path).map_err(|e| format!("Não foi possível criar {path}: {e}"))?;
    let mut out = std::io::BufWriter::with_capacity(1 << 20, file);
    let app2 = app.clone();
    let mut summary = dump(&c, &schemas, with_data, &mut out, move |p| {
        let _ = app2.emit("backup://progress", p);
    })
    .await?;
    drop(out);
    summary.bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    Ok(summary)
}

#[tauri::command]
pub async fn restore_database(app: AppHandle, id: String, path: String) -> Result<usize, String> {
    let text = std::fs::read_to_string(&path).map_err(|e| format!("Não foi possível ler {path}: {e}"))?;
    let c = open_dedicated(&app, &id).await?;
    let app2 = app.clone();
    restore(&c, &text, move |p| {
        let _ = app2.emit("backup://progress", p);
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn separa_script() {
        let s = "set x = 1;\n-- comentário; com ponto e vírgula\ncreate function f() returns int as $$ select 1; $$ language sql;\n\
                 \\restrict abc\ninsert into t values ('a;b', E'c\\';d');\ncopy t (a, b) from stdin;\n1\tx;y\n2\t\\N\n\\.\nselect 1";
        let p = split_script(s);
        assert_eq!(p.len(), 5, "{p:?}");
        assert_eq!(p[1], Piece::Sql("create function f() returns int as $$ select 1; $$ language sql".into()));
        assert_eq!(p[2], Piece::Sql("insert into t values ('a;b', E'c\\';d')".into()));
        assert_eq!(p[3], Piece::Copy { sql: "copy t (a, b) from stdin".into(), data: "1\tx;y\n2\t\\N\n".into() });
        assert_eq!(p[4], Piece::Sql("select 1".into()));
    }

    async fn connect() -> Option<Client> {
        let addr = std::env::var("KAVRY_TEST_PG").ok()?;
        let (host, port) = addr.split_once(':')?;
        let (c, conn) = tokio_postgres::Config::new()
            .host(host).port(port.parse().ok()?).user("postgres").password("kavry").dbname("postgres")
            .connect(tokio_postgres::NoTls).await.ok()?;
        tokio::spawn(conn);
        Some(c)
    }

    /// Structure + data fingerprint of a schema.
    async fn fingerprint(c: &Client, schema: &str) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        let shape = c.query(
            "select c.relname || ' ' || c.relkind::text || ' ' || coalesce(string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull
                    || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') || ':' || a.attidentity::text || a.attgenerated::text, ',' order by a.attnum), '')
               from pg_class c join pg_namespace n on n.oid = c.relnamespace
               left join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
               left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
              where n.nspname = $1 and c.relkind in ('r','v','m','S') group by c.relname, c.relkind
             union all select 'con ' || conname || ' ' || pg_get_constraintdef(k.oid) from pg_constraint k join pg_namespace n on n.oid = k.connamespace where n.nspname = $1
             union all select 'idx ' || indexdef from pg_indexes where schemaname = $1
             union all select 'fn ' || p.proname || pg_get_function_identity_arguments(p.oid) || md5(p.prosrc) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = $1
             union all select 'tg ' || tgname from pg_trigger tg join pg_class c on c.oid = tg.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and not tgisinternal
             union all select 'seq ' || sequencename || ' ' || coalesce(last_value::text, '-') from pg_sequences where schemaname = $1
             union all select 'type ' || t.typname || ' ' || coalesce((select string_agg(enumlabel, ',' order by enumsortorder) from pg_enum where enumtypid = t.oid), '')
               from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname = $1 and t.typtype in ('e','d')
             union all select 'comment ' || d.description from pg_description d join pg_class c on c.oid = d.objoid join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1
             order by 1", &[&schema]).await.unwrap();
        out.extend(shape.iter().map(|r| r.get::<_, String>(0)));
        let tables = c.query("select format('%I.%I', schemaname, tablename) from pg_tables where schemaname = $1 order by 1", &[&schema]).await.unwrap();
        for t in tables {
            let name: String = t.get(0);
            let r = c.query_one(&format!("select count(*)::text || ' ' || coalesce(md5(string_agg(x::text, '|' order by x::text)), '') from {name} x"), &[]).await.unwrap();
            out.push(format!("data {name} {}", r.get::<_, String>(0)));
        }
        out
    }

    #[tokio::test]
    async fn backup_e_restauracao_identicos() {
        let Some(c) = connect().await else { return };
        c.batch_execute(r#"
            drop schema if exists "Loja" cascade; drop schema if exists bk2 cascade;
            create schema "Loja"; create schema bk2;
            create type "Loja".status as enum ('novo', 'pago', 'enviado');
            create domain "Loja".email as text check (value like '%@%');
            create sequence "Loja".numero_nf start 1000;
            create function "Loja".total_com_frete(v numeric) returns numeric language sql immutable as $$ select v + 10 $$;
            create table "Loja".cliente (id serial primary key, nome text not null, email "Loja".email, dados jsonb, foto bytea,
                tags text[], criado timestamptz default now(), indicado_por int);
            create table "Loja"."Pedido" (id bigint generated always as identity primary key, cliente_id int not null,
                valor numeric(12,2) check (valor >= 0), total numeric generated always as ("Loja".total_com_frete(valor)) stored,
                status "Loja".status default 'novo', nf int default nextval('"Loja".numero_nf'));
            alter table "Loja".cliente add foreign key (indicado_por) references "Loja".cliente(id);
            alter table "Loja"."Pedido" add constraint fk_cli foreign key (cliente_id) references "Loja".cliente(id) on delete cascade;
            create index on "Loja"."Pedido" (status, valor desc);
            comment on table "Loja".cliente is 'Quem compra; "importante"';
            insert into "Loja".cliente (nome, email, dados, foto, tags, indicado_por) values
              ('Ana', 'a@x', '{"a": [1, 2]}', '\x00ff10', '{a,"b c",NULL}', null),
              (E'Linha\ncom\ttab e \\ barra', 'b@x', null, null, '{}', 1),
              ('Aspas '' e ; e $$', null, '"str"', '', null, 2);
            insert into "Loja"."Pedido" (cliente_id, valor, status) select 1 + g % 3, g * 1.5, (array['novo','pago','enviado'])[1 + g % 3]::"Loja".status from generate_series(1, 2500) g;
            create view "Loja".pagos as select * from "Loja"."Pedido" where status = 'pago';
            create view "Loja".resumo as select count(*) n from "Loja".pagos;
            create materialized view "Loja".mv as select status, count(*) from "Loja"."Pedido" group by 1;
            create function "Loja".carimbo() returns trigger language plpgsql as $$ begin new.criado := now(); return new; end $$;
            create trigger t_carimbo before update on "Loja".cliente for each row execute function "Loja".carimbo();
            select nextval('"Loja".numero_nf'); select nextval('"Loja".numero_nf');
        "#).await.unwrap();
        let before = fingerprint(&c, "Loja").await;
        assert!(before.len() > 20);

        let mut buf: Vec<u8> = Vec::new();
        let summary = dump(&c, &["Loja".to_string()], true, &mut buf, |_| {}).await.unwrap();
        assert_eq!(summary.tables, 2);
        assert_eq!(summary.rows, 2503);
        let text = String::from_utf8(buf).unwrap();

        c.batch_execute(r#"drop schema "Loja" cascade"#).await.unwrap();
        let pieces = restore(&c, &text, |_| {}).await.unwrap_or_else(|e| panic!("{e}\n----\n{text}"));
        assert!(pieces > 10);
        let after = fingerprint(&c, "Loja").await;
        let diff: Vec<_> = before.iter().filter(|x| !after.contains(x)).chain(after.iter().filter(|x| !before.contains(x))).collect();
        assert!(diff.is_empty(), "diferenças: {diff:#?}");
        // Identity keeps counting after the restore.
        c.batch_execute(r#"insert into "Loja"."Pedido" (cliente_id, valor) values (1, 1)"#).await.unwrap();
        let id: i64 = c.query_one(r#"select max(id) from "Loja"."Pedido""#, &[]).await.unwrap().get(0);
        assert_eq!(id, 2501);

        // A broken script restores nothing.
        let broken = format!("{text}\nselect 1/0;");
        c.batch_execute(r#"drop schema "Loja" cascade"#).await.unwrap();
        assert!(restore(&c, &broken, |_| {}).await.unwrap_err().contains("Nada foi restaurado"));
        let gone: i64 = c.query_one("select count(*) from pg_namespace where nspname = 'Loja'", &[]).await.unwrap().get(0);
        assert_eq!(gone, 0);

        // Structure only.
        let mut buf = Vec::new();
        c.batch_execute("create table bk2.t (id int primary key); insert into bk2.t values (1);").await.unwrap();
        dump(&c, &["bk2".to_string()], false, &mut buf, |_| {}).await.unwrap();
        let text = String::from_utf8(buf).unwrap();
        assert!(!text.contains("copy "));
        c.batch_execute("drop schema bk2 cascade; create schema bk2;").await.unwrap();
        restore(&c, &text, |_| {}).await.unwrap();
        let n: i64 = c.query_one("select count(*) from bk2.t", &[]).await.unwrap().get(0);
        assert_eq!(n, 0);
        c.batch_execute("drop schema bk2 cascade").await.unwrap();
    }
}
