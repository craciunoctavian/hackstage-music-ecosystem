import "dotenv/config"
import pg from "pg"
import { parseArgs } from "node:util"
import { pathToFileURL } from "node:url"
import { DEMO_SEED, buildDemoData, demoUsers } from "./connect-demo-data.mjs"

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const fixtureIds = demoUsers.map(user => user.id)
const columns = {
  hub_connect_listings: "id owner_id kind title description role genre language location service_type rate availability approved hidden cleared excerpt created_at",
  hub_connect_threads: "id user_low user_high updated_at",
  hub_connect_introductions: "id listing_id sender_id recipient_id sender_name recipient_name listing_title role scope date budget excerpt status expires_at created_at thread_id request_key request_payload",
  hub_connect_messages: "id thread_id sender_id body attachment created_at read_at request_key",
  hub_connect_alerts: "id recipient_id event_key kind title body target_kind target_id created_at read_at",
  hub_connect_preferences: "user_id listing_id kind",
}

export function readSeedOptions(args) {
  const { values } = parseArgs({ args, options: {
    apply: { type: "boolean", default: false },
    "account-id": { type: "string" },
    help: { type: "boolean", default: false },
  }, allowPositionals: false })
  if (values["account-id"] && !uuid.test(values["account-id"])) throw new Error("--account-id must be a UUID.")
  return { apply: values.apply, accountId: values["account-id"]?.toLowerCase(), help: values.help }
}

export function chooseDemoTarget(profiles, accountId) {
  const eligible = profiles.filter(profile => !fixtureIds.includes(profile.id) && profile.demo_seed !== DEMO_SEED)
  const target = accountId ? eligible.find(profile => profile.id === accountId) : eligible.length === 1 ? eligible[0] : null
  if (!target) throw new Error(accountId
    ? "The selected account must be an existing, active, non-demo profile."
    : "Select exactly one existing account with --account-id UUID; the database has zero or multiple non-demo profiles.")
  return target
}

async function insertRows(db, table, rows) {
  if (!rows.length) return 0
  if (!Object.hasOwn(columns, table)) throw new Error("Unsupported demo table.")
  const names = columns[table].split(" ")
  const values = []
  const tuples = rows.map(row => "(" + names.map(name => {
    if (!Object.hasOwn(row, name)) throw new Error("Missing demo field: " + name)
    values.push(name === "request_payload" ? JSON.stringify(row[name]) : row[name])
    return "$" + values.length
  }).join(",") + ")")
  const conflict = table === "hub_connect_preferences" ? "user_id,listing_id" : "id"
  // Identifiers come only from the fixed table/column allowlist above; values are bound.
  const result = await db.query(`insert into public.${table} (${names.join(",")}) values ${tuples.join(",")} on conflict (${conflict}) do nothing`, values)
  return result.rowCount
}

async function inspect(db, accountId, now) {
  const required = await db.query(`select
    to_regclass('public.hub_profiles') is not null as profiles,
    to_regprocedure('public.hub_connect(text,jsonb)') is not null as connect,
    exists(select 1 from pg_roles where rolname=current_user and (rolsuper or rolbypassrls)) as admin`)
  if (!required.rows[0]?.profiles || !required.rows[0]?.connect) throw new Error("Install Auth/profile and Connect setup first. No schema is created by this seed.")
  if (!required.rows[0]?.admin) throw new Error("The demo seed requires the configured trusted BYPASSRLS database administrator.")
  const { rows: profiles } = await db.query(`select p.id,p.display_name,u.instance_id,
    u.raw_app_meta_data->>'demo_seed' as demo_seed
    from public.hub_profiles p join auth.users u on u.id=p.id
    where u.deleted_at is null and (u.banned_until is null or u.banned_until < now())
    order by p.created_at,p.id`)
  const target = chooseDemoTarget(profiles, accountId)
  const { rows: own } = await db.query("select * from public.hub_connect_listings where owner_id=$1 and kind='brief'", [target.id])
  const data = buildDemoData({ accountId: target.id, displayName: target.display_name, now, ...(own[0] && { anchorListingId: own[0].id }) })
  if (own[0]) {
    // Reuse a pre-existing listing as the historical request target, never edit/publish it.
    for (const intro of data.introductions) if (intro.recipient_id === target.id) intro.listing_title = own[0].title
  }

  const { rows: existingUsers } = await db.query(`select id,email,raw_app_meta_data->>'demo_seed' as demo_seed,
    encrypted_password from auth.users where id=any($1::uuid[]) or email=any($2::text[])`, [fixtureIds, demoUsers.map(user => user.email)])
  for (const existing of existingUsers) {
    const expected = demoUsers.find(user => user.id === existing.id)
    if (!expected || existing.email !== expected.email || existing.demo_seed !== DEMO_SEED || existing.encrypted_password) {
      throw new Error("A reserved demo identity is already in use or has login credentials. Refusing to change it.")
    }
  }
  const allListings = [...data.listings, ...(own[0] ? [] : [data.anchorListing])]
  const { rows: existingListings } = await db.query(`select id,owner_id,kind from public.hub_connect_listings
    where owner_id=any($1::uuid[]) or id=any($2::uuid[])`, [fixtureIds, allListings.map(row => row.id)])
  for (const expected of allListings) {
    const existing = existingListings.find(row => row.id === expected.id || (row.owner_id === expected.owner_id && row.kind === expected.kind))
    if (existing && (existing.id !== expected.id || existing.owner_id !== expected.owner_id || existing.kind !== expected.kind)) {
      throw new Error("A demo listing ID or listing slot is already occupied. No data was changed.")
    }
  }

  const { rows: blocks } = await db.query(`select user_id,blocked_id from public.hub_connect_blocks
    where (user_id=$1 and blocked_id=any($2::uuid[])) or (blocked_id=$1 and user_id=any($2::uuid[]))`, [target.id, fixtureIds])
  const blocked = new Set(blocks.map(row => row.user_id === target.id ? row.blocked_id : row.user_id))
  data.threads = data.threads.filter(row => !blocked.has(row.user_low) && !blocked.has(row.user_high))
  data.introductions = data.introductions.filter(row => !blocked.has(row.sender_id) && !blocked.has(row.recipient_id))
  const threadIds = new Set(data.threads.map(row => row.id))
  data.messages = data.messages.filter(row => threadIds.has(row.thread_id))
  const { rows: existingThreads } = await db.query(`select id,user_low,user_high from public.hub_connect_threads
    where ($1 in (user_low,user_high) and (user_low=any($2::uuid[]) or user_high=any($2::uuid[])))
      or id=any($3::uuid[])`, [target.id, fixtureIds, [...threadIds]])
  for (const expected of data.threads) {
    const existing = existingThreads.find(row => row.id === expected.id || (row.user_low === expected.user_low && row.user_high === expected.user_high))
    if (existing && (existing.id !== expected.id || existing.user_low !== expected.user_low || existing.user_high !== expected.user_high)) {
      throw new Error("An existing conversation occupies a demo pair. Refusing to merge or replace message history.")
    }
  }
  const { rows: pending } = await db.query(`select id,sender_id,recipient_id from public.hub_connect_introductions
    where status='pending' and $1 in (sender_id,recipient_id)`, [target.id])
  data.introductions = data.introductions.filter(row => row.status !== "pending" || !pending.some(existing => existing.id !== row.id &&
    [existing.sender_id, existing.recipient_id].sort().join(":") === [row.sender_id, row.recipient_id].sort().join(":")))
  const requestIds = new Set(data.introductions.map(row => row.id))
  data.alerts = data.alerts.filter(row => row.target_kind === "thread" ? threadIds.has(row.target_id) : requestIds.has(row.target_id))
  data.preferences = data.preferences.filter(row => !blocked.has(data.listings.find(listing => listing.id === row.listing_id)?.owner_id))

  // Detect ID collisions in private tables before any insertion. Existing demo rows keep
  // their status, timestamps, edited content, attachment history and read receipts.
  for (const [table, rows, fields] of [
    ["hub_connect_introductions", data.introductions, ["sender_id", "recipient_id", "listing_id"]],
    ["hub_connect_messages", data.messages, ["sender_id", "thread_id"]],
    ["hub_connect_alerts", data.alerts, ["recipient_id", "event_key", "target_kind", "target_id"]],
  ]) {
    if (!rows.length) continue
    const { rows: existing } = await db.query(`select id,${fields.join(",")} from public.${table} where id=any($1::uuid[])`, [rows.map(row => row.id)])
    if (existing.some(row => fields.some(field => row[field] !== rows.find(candidate => candidate.id === row.id)[field]))) {
      throw new Error("An existing record conflicts with a reserved demo ID. No records were replaced.")
    }
  }
  return { target, data, allListings, skippedBlockedPeers: blocked.size }
}

async function verifyAccess(db, target, data) {
  await db.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)", [target.id, JSON.stringify({ sub: target.id, role: "authenticated" })])
  await db.query("set local role authenticated")
  try {
    const rpc = async (action, fields = {}) => {
      const { rows } = await db.query("select public.hub_connect($1,$2::jsonb) as result", [action, JSON.stringify(fields)])
      const result = rows[0].result
      if (result?._connect_error) throw new Error("Demo verification failed for " + action + ": " + result._connect_error.code)
      return result
    }
    const directory = await rpc("directory")
    const inbox = await rpc("inbox")
    const alerts = await rpc("alerts")
    const visible = new Set(directory.listings.map(row => row.id))
    const threads = new Set(inbox.threads.map(row => row.id))
    // Respect later moderation and block choices on repeats; only verify thread membership.
    for (const thread of data.threads) {
      if (!threads.has(thread.id)) throw new Error("A seeded thread is not visible to the target account.")
      await rpc("thread", { threadId: thread.id })
    }
    return {
      directoryListings: data.listings.filter(row => visible.has(row.id)).length,
      conversations: data.threads.length,
      introductions: inbox.requests.filter(row => data.introductions.some(seed => seed.id === row.id)).length,
      unreadMessages: inbox.unread,
      alerts: alerts.alerts.filter(row => data.alerts.some(seed => seed.id === row.id)).length,
      unreadAlerts: alerts.unread,
    }
  } finally { await db.query("reset role") }
}

export async function seedConnectDemo(db, { apply = false, accountId, now = new Date() } = {}) {
  await db.query(apply ? "begin isolation level read committed" : "begin isolation level read committed read only")
  try {
    await db.query("set local lock_timeout='8s'")
    await db.query("set local statement_timeout='20s'")
    if (apply) await db.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [DEMO_SEED])
    const { target, data, allListings, skippedBlockedPeers } = await inspect(db, accountId, now)
    const summary = {
      mode: apply ? "applied" : "preview — no changes",
      target: { id: target.id, displayName: target.display_name },
      planned: { users: data.users.length, listings: allListings.length, threads: data.threads.length, introductions: data.introductions.length, messages: data.messages.length, alerts: data.alerts.length, saves: data.preferences.length },
      skippedBlockedPeers,
    }
    if (!apply) { await db.query("rollback"); return summary }

    let newUsers = 0
    let newProfiles = 0
    for (const user of data.users) {
      const createdAt = new Date(new Date(now).getTime() - user.daysAgo * 86400000).toISOString()
      const metadata = { display_name: user.name, roles: user.roles, default_role: user.roles[0], genre: user.genre, bio: user.bio, demo_seed: DEMO_SEED }
      // Database-only fixtures: no password, Auth identity, session, confirmation mail
      // or admin API call is created. Auth's existing validated profile trigger stays on.
      const result = await db.query(`insert into auth.users
        (id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,
          created_at,updated_at,confirmation_token,recovery_token,email_change_token_new,email_change)
        values ($1,$2,'authenticated','authenticated',$3,null,$4,$5::jsonb,$6::jsonb,$7,$7,'','','','')
        on conflict (id) do nothing`, [user.id, target.instance_id || "00000000-0000-0000-0000-000000000000", user.email,
        now, JSON.stringify({ demo_seed: DEMO_SEED, provider: "email", providers: [] }), JSON.stringify(metadata), createdAt])
      newUsers += result.rowCount
      const profile = await db.query(`insert into public.hub_profiles
        (id,display_name,roles,default_role,genre,bio) values ($1,$2,$3::public."HubRole"[],$4::public."HubRole",$5,$6)
        on conflict (id) do nothing`, [user.id, user.name, user.roles, user.roles[0], user.genre, user.bio])
      newProfiles += profile.rowCount
    }
    summary.inserted = { users: newUsers, profilesBackfilled: newProfiles }
    for (const [table, rows] of [
      ["hub_connect_listings", allListings], ["hub_connect_threads", data.threads],
      ["hub_connect_introductions", data.introductions], ["hub_connect_messages", data.messages],
      ["hub_connect_alerts", data.alerts], ["hub_connect_preferences", data.preferences],
    ]) summary.inserted[table] = await insertRows(db, table, rows)
    summary.visibleToTarget = await verifyAccess(db, target, data)
    await db.query("commit")
    return summary
  } catch (cause) {
    await db.query("rollback").catch(() => {})
    throw cause
  }
}

async function main() {
  const options = readSeedOptions(process.argv.slice(2))
  if (options.help) {
    console.log("Usage: npm run db:connect:demo -- [--apply] [--account-id UUID]\nDefault: read-only preview. --apply inserts fictional users and account-scoped demo conversations. Existing rows are never updated or deleted.")
    return
  }
  const connectionString = process.env.DIRECT_URL?.trim() || process.env.DATABASE_URL?.trim()
  if (!connectionString) throw new Error("Configure DIRECT_URL or DATABASE_URL first. No connection is created automatically.")
  const db = new pg.Client({ connectionString, connectionTimeoutMillis:12000, query_timeout:25000, application_name:DEMO_SEED })
  try {
    await db.connect()
    console.log(JSON.stringify(await seedConnectDemo(db, options), null, 2))
    if (!options.apply) console.log("Run again with --apply to insert this demo. No emails or login credentials will be created.")
  } finally { await db.end().catch(() => {}) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(cause => {
    // Do not log connection URLs, SQL parameters, Auth rows or raw driver error details.
    console.error(cause instanceof pg.DatabaseError ? "Demo seed failed and rolled back. Database error code: " + cause.code : cause.message)
    process.exitCode = 1
  })
}
