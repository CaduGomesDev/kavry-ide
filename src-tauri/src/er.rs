//! Tables, columns and foreign keys of a schema, for the ER diagram.

use crate::db::{client, friendly_error, DbState};
use serde::Serialize;
use tauri::State;
use tokio_postgres::Client;

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ErColumn {
    pub name: String,
    pub data_type: String,
    pub primary_key: bool,
    pub foreign_key: bool,
    pub nullable: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ErTable {
    pub name: String,
    pub kind: String,
    pub columns: Vec<ErColumn>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ErRelation {
    pub name: String,
    pub from_table: String,
    pub from_columns: Vec<String>,
    /// Referenced table; `schema.table` when it lives in another schema.
    pub to_table: String,
    pub to_columns: Vec<String>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ErModel {
    pub tables: Vec<ErTable>,
    pub relations: Vec<ErRelation>,
}

#[tauri::command]
pub async fn er_model(state: State<'_, DbState>, id: String, schema: String) -> Result<ErModel, String> {
    let c = client(&state, &id).await?;
    model(&c, &schema).await
}

pub async fn model(c: &Client, schema: &str) -> Result<ErModel, String> {
    let e = |e: tokio_postgres::Error| friendly_error(&e);
    let rows = c
        .query(
            "select c.relname, case c.relkind when 'v' then 'view' when 'm' then 'matview' else 'table' end,
                    a.attname, format_type(a.atttypid, a.atttypmod), not a.attnotnull,
                    exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.contype = 'p' and a.attnum = any(k.conkey)),
                    exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.contype = 'f' and a.attnum = any(k.conkey))
               from pg_class c join pg_namespace n on n.oid = c.relnamespace
               join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
              where n.nspname = $1 and c.relkind in ('r','p','v','m') and not c.relispartition
              order by c.relname, a.attnum",
            &[&schema.to_string()],
        )
        .await
        .map_err(e)?;
    let mut tables: Vec<ErTable> = Vec::new();
    for r in rows {
        let name: String = r.get(0);
        let col = ErColumn { name: r.get(2), data_type: r.get(3), nullable: r.get(4), primary_key: r.get(5), foreign_key: r.get(6) };
        match tables.last_mut() {
            Some(t) if t.name == name => t.columns.push(col),
            _ => tables.push(ErTable { name, kind: r.get(1), columns: vec![col] }),
        }
    }
    let relations = c
        .query(
            "select k.conname, c.relname,
                    array(select a.attname::text from unnest(k.conkey) with ordinality u(n, i)
                            join pg_attribute a on a.attrelid = k.conrelid and a.attnum = u.n order by u.i),
                    case when rn.nspname = n.nspname then rc.relname else rn.nspname || '.' || rc.relname end,
                    array(select a.attname::text from unnest(k.confkey) with ordinality u(n, i)
                            join pg_attribute a on a.attrelid = k.confrelid and a.attnum = u.n order by u.i)
               from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
               join pg_class rc on rc.oid = k.confrelid join pg_namespace rn on rn.oid = rc.relnamespace
              where n.nspname = $1 and k.contype = 'f' and not c.relispartition
              order by c.relname, k.conname",
            &[&schema.to_string()],
        )
        .await
        .map_err(e)?
        .iter()
        .map(|r| ErRelation { name: r.get(0), from_table: r.get(1), from_columns: r.get(2), to_table: r.get(3), to_columns: r.get(4) })
        .collect();
    Ok(ErModel { tables, relations })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn modelo_er() {
        let Ok(addr) = std::env::var("KAVRY_TEST_PG") else { return };
        let (host, port) = addr.split_once(':').unwrap();
        let (c, conn) = tokio_postgres::Config::new()
            .host(host).port(port.parse().unwrap()).user("postgres").password("kavry").dbname("postgres")
            .connect(tokio_postgres::NoTls).await.unwrap();
        tokio::spawn(conn);
        c.batch_execute(
            "drop schema if exists er cascade; drop schema if exists er2 cascade; create schema er; create schema er2;
             create table er2.pais (id int primary key);
             create table er.cliente (id int primary key, pais int references er2.pais);
             create table er.pedido (id int, cliente_id int not null references er.cliente, primary key (id));
             create table er.item (pedido_id int, n int, primary key (pedido_id, n), foreign key (pedido_id) references er.pedido);
             create view er.v as select 1 x;",
        ).await.unwrap();
        let m = model(&c, "er").await.unwrap();
        assert_eq!(m.tables.iter().map(|t| t.name.as_str()).collect::<Vec<_>>(), ["cliente", "item", "pedido", "v"]);
        let item = m.tables.iter().find(|t| t.name == "item").unwrap();
        assert!(item.columns[0].primary_key && item.columns[0].foreign_key && item.columns[1].primary_key && !item.columns[1].foreign_key);
        assert_eq!(m.relations.len(), 3);
        assert!(m.relations.iter().any(|r| r.from_table == "cliente" && r.to_table == "er2.pais"));
        assert!(m.relations.iter().any(|r| r.from_table == "pedido" && r.to_table == "cliente" && r.from_columns == ["cliente_id"] && r.to_columns == ["id"]));
        c.batch_execute("drop schema er cascade; drop schema er2 cascade").await.unwrap();
    }
}
