import { afterAll, beforeAll, expect, it } from "vitest";
import { openDb, type Db } from "../src/db/index.js";

let db: Db;
beforeAll(async () => {
  db = await openDb({ inMemory: true });
});
afterAll(() => db.close());

it("reads a table's new shape after a schema change, not a statement prepared before it", async () => {
  await db.exec("create table shape (id int, word text); insert into shape values (1, 'one')");
  const read = () => db.query("select * from shape where id = $1", [1]);
  expect(await read()).toEqual([{ id: 1, word: "one" }]);
  await db.exec("alter table shape add column more int default 7");
  expect(await read()).toEqual([{ id: 1, word: "one", more: 7 }]);
});

it("answers the same in a transaction, after an error, and past as many statements as it keeps", async () => {
  await expect(db.query("select 1 / $1::int as n", [0])).rejects.toThrow(/division by zero/);
  expect(await db.query("select 1 / $1::int as n", [1])).toEqual([{ n: 1 }]);
  for (let i = 0; i < 300; i++) expect(await db.query(`select $1::int + ${i} as n`, [1])).toEqual([{ n: 1 + i }]);
  expect(await db.tx((q) => q.query("select $1::uuid[] as ids, $2::jsonb as j", [["00000000-0000-0000-0000-000000000001"], '{"a":1}']))).toEqual([
    { ids: ["00000000-0000-0000-0000-000000000001"], j: { a: 1 } },
  ]);
});

it("plans every call for its own parameters, never one generic plan for all", async () => {
  expect(await db.query("select current_setting($1) as mode", ["plan_cache_mode"])).toEqual([{ mode: "force_custom_plan" }]);
});
