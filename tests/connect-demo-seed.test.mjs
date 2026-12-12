import test from "node:test"
import assert from "node:assert/strict"
import { readSeedOptions, chooseDemoTarget, seedConnectDemo } from "../scripts/seed-connect-demo.mjs"
import { DEMO_SEED, demoUsers } from "../scripts/connect-demo-data.mjs"

const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const other = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
const profile = { id, display_name: "Demo viewer", instance_id: null, demo_seed: null }

class Database {
  calls = []
  constructor(overrides = {}) { this.overrides = overrides }
  async query(sql, args = []) {
    this.calls.push({ sql, args })
    if (this.overrides.query) {
      const override = this.overrides.query(sql, args)
      if (override !== undefined) return override
    }
    if (sql.includes("to_regprocedure")) return { rows: [{ profiles: true, connect: true, admin: true }] }
    if (sql.includes("from public.hub_profiles p join auth.users")) return { rows: [profile] }
    if (sql.startsWith("insert into auth.users")) throw new Error("Simulated insertion failure")
    return { rows: [], rowCount: 0 }
  }
}

test("seeding defaults to read-only preview and requires an explicit apply flag", () => {
  assert.deepEqual(readSeedOptions([]), { apply: false, accountId: undefined, help: false })
  assert.equal(readSeedOptions(["--apply"]).apply, true)
  assert.equal(readSeedOptions(["--help"]).help, true)
  assert.equal(readSeedOptions(["--account-id", id.toUpperCase()]).accountId, id)
  assert.throws(() => readSeedOptions(["--account-id", "not-an-id"]))
  assert.throws(() => readSeedOptions(["--reset"]))
  assert.throws(() => readSeedOptions(["--apply", "unexpected"]))
})

test("automatic inbox selection never guesses between accounts or chooses a demo identity", () => {
  assert.equal(chooseDemoTarget([profile]).id, id)
  assert.equal(chooseDemoTarget([profile, { id: demoUsers[0].id }]).id, id)
  assert.throws(() => chooseDemoTarget([]))
  assert.throws(() => chooseDemoTarget([profile, { ...profile, id: other }]))
  assert.equal(chooseDemoTarget([profile, { ...profile, id: other }], other).id, other)
  assert.throws(() => chooseDemoTarget([{ ...profile, demo_seed: DEMO_SEED }]))
  assert.throws(() => chooseDemoTarget([{ ...profile, id: demoUsers[0].id }], demoUsers[0].id))
})

test("preview plans fixtures but performs no writes, schema setup or Auth API requests", async () => {
  const db = new Database()
  const result = await seedConnectDemo(db, { now: new Date("2031-05-18T12:00:00Z") })
  assert.match(result.mode, /no changes/)
  assert.deepEqual(result.planned, { users: 12, listings: 24, threads: 4, introductions: 10, messages: 32, alerts: 12, saves: 3 })
  assert.match(db.calls[0].sql, /read only/)
  assert.equal(db.calls.at(-1).sql, "rollback")
  assert.ok(db.calls.every(call => !/\b(insert|update|delete|create|alter|drop|truncate)\b/i.test(call.sql)))
})

test("existing owner brief is reused without editing or publishing it", async () => {
  const db = new Database({ query(sql) {
    if (sql.includes("owner_id=$1 and kind='brief'")) return { rows: [{ id: other, title: "An existing private brief" }] }
  } })
  const result = await seedConnectDemo(db)
  assert.equal(result.planned.listings, 23)
  assert.ok(!db.calls.some(call => /\bupdate\b/i.test(call.sql)))
})

test("reserved demo users with mismatched markers or credentials cause a safe refusal", async () => {
  for (const collision of [
    { ...demoUsers[0], demo_seed: null },
    { ...demoUsers[0], demo_seed: DEMO_SEED, encrypted_password: "existing hash" },
    { ...demoUsers[0], demo_seed: DEMO_SEED, email: "someone@example.invalid" },
  ]) {
    const db = new Database({ query(sql) {
      if (sql.includes("encrypted_password from auth.users")) return { rows: [collision] }
    } })
    await assert.rejects(seedConnectDemo(db, { apply: true }), /reserved demo identity/)
    assert.equal(db.calls.at(-1).sql, "rollback")
    assert.ok(!db.calls.some(call => call.sql.startsWith("insert into")))
  }
})

test("blocks and an existing pending request are respected when planning private fixtures", async () => {
  const blocked = demoUsers.find(user => user.key === "theo-moss").id
  const pending = demoUsers.find(user => user.key === "ada-flint").id
  const db = new Database({ query(sql) {
    if (sql.includes("from public.hub_connect_blocks")) return { rows: [{ user_id: id, blocked_id: blocked }] }
    if (sql.includes("where status='pending'")) return { rows: [{ id: other, sender_id: pending, recipient_id: id }] }
  } })
  const result = await seedConnectDemo(db)
  assert.equal(result.skippedBlockedPeers, 1)
  assert.equal(result.planned.threads, 3)
  assert.equal(result.planned.messages, 24)
  assert.equal(result.planned.introductions, 8)
})

test("any write failure rolls the whole seed back rather than leaving partial users or messages", async () => {
  const db = new Database()
  await assert.rejects(seedConnectDemo(db, { apply: true }), /Simulated insertion failure/)
  assert.ok(db.calls.some(call => call.sql.includes("pg_advisory_xact_lock")))
  assert.ok(db.calls.some(call => call.sql.startsWith("insert into auth.users")))
  assert.equal(db.calls.at(-1).sql, "rollback")
  assert.ok(!db.calls.some(call => call.sql === "commit"))
})
