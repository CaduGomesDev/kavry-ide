//! Current structure of a table for the visual designer: columns, primary
//! key, simple indexes and foreign keys (the designer computes the ALTERs).

use crate::db::{client, friendly_error, DbState};
use serde::Serialize;
use tauri::State;
use tokio_postgres::Client;

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DesignColumn {
    pub name: String,
    pub data_type: String,
    pub nullable: bool,
    pub default: Option<String>,
    pub comment: Option<String>,
    /// Identity or generated columns: shown but their kind is not editable.
    pub special: Option<String>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DesignIndex {
    pub name: String,
    pub columns: Vec<String>,
    pub unique: bool,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DesignForeignKey {
    pub name: String,
    pub columns: Vec<String>,
    pub ref_schema: String,
    pub ref_table: String,
    pub ref_columns: Vec<String>,
    /// a (no action) | r (restrict) | c (cascade) | n (set null) | d (set default)
    pub on_delete: String,
    pub on_update: String,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TableDesign {
    pub name: String,
    pub comment: Option<String>,
    pub columns: Vec<DesignColumn>,
    pub primary_key_name: Option<String>,
    pub primary_key: Vec<String>,
    pub indexes: Vec<DesignIndex>,
    /// Indexes the designer cannot edit (expressions, partial, unique constraints...): kept as they are.
    pub other_indexes: Vec<String>,
    pub foreign_keys: Vec<DesignForeignKey>,
}

#[tauri::command]
pub async fn table_design(state: State<'_, DbState>, id: String, schema: String, table: String) -> Result<TableDesign, String> {
    let c = client(&state, &id).await?;
    design(&c, &schema, &table).await
}

pub async fn design(c: &Client, schema: &str, table: &str) -> Result<TableDesign, String> {
    let e = |e: tokio_postgres::Error| friendly_error(&e);
    let head = c
        .query_opt(
            "select c.oid, obj_description(c.oid, 'pg_class') from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = $1 and c.relname = $2 and c.relkind in ('r','p')",
            &[&schema.to_string(), &table.to_string()],
        )
        .await
        .map_err(e)?
        .ok_or_else(|| format!("Tabela não encontrada: {schema}.{table}"))?;
    let oid: u32 = head.get(0);

    let columns = c
        .query(
            "select a.attname, format_type(a.atttypid, a.atttypmod), not a.attnotnull,
                    case when a.attgenerated = '' and a.attidentity = '' then pg_get_expr(d.adbin, d.adrelid) end,
                    col_description(a.attrelid, a.attnum),
                    case when a.attidentity = 'a' then 'identity (always)' when a.attidentity = 'd' then 'identity'
                         when a.attgenerated = 's' then 'gerada: ' || pg_get_expr(d.adbin, d.adrelid) end
               from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
              where a.attrelid = $1 and a.attnum > 0 and not a.attisdropped order by a.attnum",
            &[&oid],
        )
        .await
        .map_err(e)?
        .iter()
        .map(|r| DesignColumn {
            name: r.get(0),
            data_type: r.get(1),
            nullable: r.get(2),
            default: r.get(3),
            comment: r.get(4),
            special: r.get(5),
        })
        .collect();

    let pk = c
        .query_opt(
            "select k.conname, array(select a.attname from unnest(k.conkey) with ordinality u(n, i)
                                       join pg_attribute a on a.attrelid = k.conrelid and a.attnum = u.n order by u.i)
               from pg_constraint k where k.conrelid = $1 and k.contype = 'p'",
            &[&oid],
        )
        .await
        .map_err(e)?;

    // Plain column indexes (no expression, no predicate, not owned by a constraint).
    let idx = c
        .query(
            "select ic.relname, i.indisunique, i.indexprs is null and i.indpred is null and
                    not exists (select 1 from pg_constraint k where k.conindid = i.indexrelid),
                    array(select a.attname from unnest(i.indkey) with ordinality u(n, o)
                            join pg_attribute a on a.attrelid = i.indrelid and a.attnum = u.n order by u.o),
                    pg_get_indexdef(i.indexrelid), exists (select 1 from pg_constraint k where k.conindid = i.indexrelid and k.contype = 'p')
               from pg_index i join pg_class ic on ic.oid = i.indexrelid where i.indrelid = $1 order by ic.relname",
            &[&oid],
        )
        .await
        .map_err(e)?;
    let mut indexes = Vec::new();
    let mut other_indexes = Vec::new();
    for r in &idx {
        if r.get::<_, bool>(5) {
            continue; // the primary key has its own field
        }
        if r.get::<_, bool>(2) {
            indexes.push(DesignIndex { name: r.get(0), unique: r.get(1), columns: r.get(3) });
        } else {
            other_indexes.push(r.get(4));
        }
    }

    let foreign_keys = c
        .query(
            "select k.conname,
                    array(select a.attname from unnest(k.conkey) with ordinality u(n, i)
                            join pg_attribute a on a.attrelid = k.conrelid and a.attnum = u.n order by u.i),
                    rn.nspname, rc.relname,
                    array(select a.attname from unnest(k.confkey) with ordinality u(n, i)
                            join pg_attribute a on a.attrelid = k.confrelid and a.attnum = u.n order by u.i),
                    k.confdeltype::text, k.confupdtype::text
               from pg_constraint k join pg_class rc on rc.oid = k.confrelid join pg_namespace rn on rn.oid = rc.relnamespace
              where k.conrelid = $1 and k.contype = 'f' order by k.conname",
            &[&oid],
        )
        .await
        .map_err(e)?
        .iter()
        .map(|r| DesignForeignKey {
            name: r.get(0),
            columns: r.get(1),
            ref_schema: r.get(2),
            ref_table: r.get(3),
            ref_columns: r.get(4),
            on_delete: r.get(5),
            on_update: r.get(6),
        })
        .collect();

    Ok(TableDesign {
        name: table.to_string(),
        comment: head.get(1),
        columns,
        primary_key_name: pk.as_ref().map(|r| r.get(0)),
        primary_key: pk.map(|r| r.get(1)).unwrap_or_default(),
        indexes,
        other_indexes,
        foreign_keys,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn le_estrutura() {
        let Ok(addr) = std::env::var("KAVRY_TEST_PG") else { return };
        let (host, port) = addr.split_once(':').unwrap();
        let (c, conn) = tokio_postgres::Config::new()
            .host(host).port(port.parse().unwrap()).user("postgres").password("kavry").dbname("postgres")
            .connect(tokio_postgres::NoTls).await.unwrap();
        tokio::spawn(conn);
        c.batch_execute(
            "drop schema if exists ds cascade; create schema ds;
             create table ds.pai (a int, b int, primary key (a, b));
             create table ds.filho (id int generated always as identity, nome text not null default 'x', pa int, pb int,
                dobro int generated always as (pa * 2) stored, constraint pk_filho primary key (id),
                constraint fk_pai foreign key (pa, pb) references ds.pai (a, b) on delete cascade);
             create index ix_nome on ds.filho (nome, pa); create unique index ux_pb on ds.filho (pb);
             create index ix_expr on ds.filho (lower(nome));
             comment on table ds.filho is 'filhos'; comment on column ds.filho.nome is 'o nome';",
        ).await.unwrap();
        let d = design(&c, "ds", "filho").await.unwrap();
        assert_eq!(d.comment.as_deref(), Some("filhos"));
        assert_eq!(d.primary_key_name.as_deref(), Some("pk_filho"));
        assert_eq!(d.primary_key, ["id"]);
        assert_eq!(d.columns[0].special.as_deref(), Some("identity (always)"));
        assert_eq!(d.columns[0].default, None);
        assert_eq!(d.columns[1], DesignColumn { name: "nome".into(), data_type: "text".into(), nullable: false,
            default: Some("'x'::text".into()), comment: Some("o nome".into()), special: None });
        assert!(d.columns[4].special.as_deref().unwrap().starts_with("gerada"));
        assert_eq!(d.indexes, [
            DesignIndex { name: "ix_nome".into(), columns: vec!["nome".into(), "pa".into()], unique: false },
            DesignIndex { name: "ux_pb".into(), columns: vec!["pb".into()], unique: true },
        ]);
        assert_eq!(d.other_indexes.len(), 1);
        assert!(d.other_indexes[0].contains("lower"));
        assert_eq!(d.foreign_keys, [DesignForeignKey { name: "fk_pai".into(), columns: vec!["pa".into(), "pb".into()],
            ref_schema: "ds".into(), ref_table: "pai".into(), ref_columns: vec!["a".into(), "b".into()], on_delete: "c".into(), on_update: "a".into() }]);
        assert!(design(&c, "ds", "nao_existe").await.is_err());
        c.batch_execute("drop schema ds cascade").await.unwrap();
    }
}
