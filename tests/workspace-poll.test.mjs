import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { ReviewError } from "../lib/review-client.ts"

const hooks = registerHooks({
  resolve(name, context, next) {
    return next(name === "./review-client" ? "./review-client.ts" : name, context)
  },
})
const { watchWorkspace } = await import("../lib/workspace-poll.ts")
hooks.deregister()

function setup(t) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] })
  const window = Object.assign(new EventTarget(), { setTimeout, setInterval })
  const document = Object.assign(new EventTarget(), { hidden: false })
  const calls = []
  const open = new Set()
  const originals = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch }
  Object.assign(globalThis, {
    window, document,
    // Ignore abort deliberately to exercise transport races.
    fetch: (url, options) => new Promise(resolve => {
      const body = JSON.parse(options.body)
      calls.push({
        url, ...body, signal: options.signal,
        respond(status = 200, id = body.projectId, version = 1) {
          resolve(Response.json({ project: { id }, versions: [{ version }] }, { status }))
        },
      })
    }),
  })
  t.after(() => {
    for (const sub of open) sub.unsubscribe()
    Object.assign(globalThis, originals)
  })
  function watch(playback = false, account = "a", project = "p") {
    const seen = []
    const sub = watchWorkspace(account, project, {
      playback,
      ready: data => seen.push(data.versions[0].version),
      failed: error => seen.push("error " + error.status),
    })
    open.add(sub)
    return { ...sub, seen, leave() { sub.unsubscribe(); open.delete(sub) } }
  }
  async function tick(ms = 0) {
    t.mock.timers.tick(ms)
    await new Promise(resolve => setImmediate(resolve))
  }
  return { calls, watch, tick, window, document }
}

test("one request for workspace, player, refresh and simultaneous wake events", async t => {
  const { calls, watch, tick, window, document } = setup(t)
  const page = watch()
  const player = watch(true)
  await tick()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, "/api/review")
  assert.equal(calls[0].action, "workspace")
  const read = page.refresh()
  assert.equal(player.refresh(), read)
  await tick(20000)
  assert.equal(calls.length, 1)
  calls[0].respond()
  await read
  assert.deepEqual(page.seen, [1])
  window.dispatchEvent(new Event("focus"))
  document.dispatchEvent(new Event("visibilitychange"))
  assert.equal(calls.length, 2)
  page.leave()
  assert.equal(calls[1].signal.aborted, false)
  calls[1].respond(200, "p", 2)
  await tick()
  assert.deepEqual(page.seen, [1])
  document.hidden = true
  await tick(10000)
  assert.equal(calls.length, 3)
  calls[2].respond(403)
  await tick()
  assert.deepEqual(player.seen, [1, 2, "error 403"])
  player.leave()
  await tick(30000)
  assert.equal(calls.length, 3)
})

test("hidden page alone pauses, a new player gets a fresh check and teardown ignores late results", async t => {
  const { watch, calls, document, tick } = setup(t)
  const page = watch()
  await tick()
  calls[0].respond()
  await tick()
  document.hidden = true
  await tick(20000)
  assert.equal(calls.length, 1)
  const player = watch(true)
  await tick()
  assert.equal(calls.length, 2)
  player.leave()
  page.leave()
  assert.equal(calls[1].signal.aborted, true)
  const next = watch(true)
  calls[1].respond()
  await tick()
  assert.deepEqual(next.seen, [])
  assert.deepEqual(player.seen, [])
  assert.equal(calls.length, 3)
})

test("account and project scopes never share results, malformed access checks fail closed", async t => {
  const { watch, calls, tick } = setup(t)
  const page = watch()
  const otherAccount = watch(true, "b")
  const otherProject = watch(true, "a", "q")
  await tick()
  assert.deepEqual(calls.map(c => [c.accountId, c.projectId]), [["a","p"], ["b","p"], ["a","q"]])
  calls[0].respond(200, "p")
  calls[1].respond(401)
  calls[2].respond(200, "p")
  await tick()
  assert.deepEqual(page.seen, [1])
  assert.deepEqual(otherAccount.seen, ["error 401"])
  assert.deepEqual(otherProject.seen, ["error 502"])
})

test("post-write refreshes coalesce and never publish the older snapshot", async t => {
  const { watch, calls, tick } = setup(t)
  const page = watch()
  const player = watch(true)
  await tick()
  const fresh = page.refresh(true)
  assert.equal(page.refresh(true), fresh)
  calls[0].respond()
  await tick()
  assert.deepEqual(page.seen, [])
  assert.equal(calls.length, 2)
  calls[1].respond(200, "p", 2)
  await fresh
  assert.deepEqual(page.seen, [2])
  assert.deepEqual(player.seen, [2])
})

test("revoked waveform or write access aborts a shared read and notifies both subscribers", async t => {
  const { watch, calls, tick } = setup(t)
  const page = watch()
  const player = watch(true)
  await tick()
  page.revoke(new ReviewError(404, "Gone"))
  assert.equal(calls[0].signal.aborted, true)
  calls[0].respond()
  await tick()
  assert.deepEqual(page.seen, ["error 404"])
  assert.deepEqual(player.seen, ["error 404"])
})

test("a pending write refresh cannot mask a failed playback recheck", async t => {
  const { watch, calls, tick } = setup(t)
  const page = watch()
  const player = watch(true)
  await tick()
  const fresh = page.refresh(true)
  calls[0].respond(503)
  await tick()
  assert.deepEqual(player.seen, ["error 503"])
  player.leave()
  calls[1].respond()
  await fresh
  assert.deepEqual(page.seen, ["error 503", 1])
})
