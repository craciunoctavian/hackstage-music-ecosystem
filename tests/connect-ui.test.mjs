import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { readFileSync, existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { extname } from "node:path"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import ts from "typescript"

const key = Symbol.for("hackstage.connect.ui.session")
const session = { account: null, loading: false, sessionError: "", reload: async () => {} }
globalThis[key] = session
const dataModule = source => ({ url: "data:text/javascript," + encodeURIComponent(source), shortCircuit: true })
const root = new URL("../", import.meta.url)
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "./account" && context.parentURL?.includes("/components/connect-"))
      return dataModule('export function useAccount() { return globalThis[Symbol.for("hackstage.connect.ui.session")] }')
    if (specifier === "./hub-context" && context.parentURL?.includes("/components/connect-"))
      return dataModule("export function useHubActions() { return {open() {}} }")
    if (specifier === "next/link")
      return dataModule(`import React from ${JSON.stringify(import.meta.resolve("react"))}; export default function Link(props) { return React.createElement('a',props,props.children) }`)
    if (specifier === "next/navigation") return dataModule("export function useRouter() { return {push() {}} }")
    if (specifier.endsWith(".css")) return dataModule("export default {}")
    if (specifier.startsWith("@/")) {
      const url = new URL(specifier.slice(2), root)
      for (const extension of ["", ".ts", ".tsx"]) {
        if (existsSync(fileURLToPath(url) + extension)) return nextResolve(url.href + extension, context)
      }
    }
    try { return nextResolve(specifier, context) }
    catch (cause) {
      if (cause.code === "ERR_MODULE_NOT_FOUND" && specifier.startsWith(".") && !extname(specifier)) {
        for (const extension of [".ts", ".tsx"]) {
          const url = new URL(specifier + extension, context.parentURL)
          if (existsSync(url)) return nextResolve(url.href, context)
        }
      }
      throw cause
    }
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".tsx")) return {
      format: "module", shortCircuit: true,
      source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      }).outputText,
    }
    return nextLoad(url, context)
  },
})
const { ConnectPage } = await import("../components/connect-directory.tsx")
const { MessagesPage } = await import("../components/connect-messages.tsx")
const { AlertsPage, AlertsPanel } = await import("../components/connect-alerts.tsx")
hooks.deregister()
const render = Component => renderToStaticMarkup(React.createElement(Component))
const reset = () => { globalThis[key] = { ...session } }

test("Connect guest directory is explicitly fictional and never fabricates similarity scores", () => {
  reset()
  const html = render(ConnectPage)
  assert.match(html, /DEMO DIRECTORY/)
  assert.match(html, /Fictional listings/)
  assert.equal((html.match(/<article /g) || []).length, 9)
  assert.match(html, /Why this connection/)
  assert.match(html, /Rate not provided/)
  assert.match(html, /Similarity score not available/)
  assert.doesNotMatch(html, /\b\d+\s*%/)
  assert.match(html, /Project access always needs a separate invitation/)
  for (const kind of ["People", "Beats", "Briefs", "Services"]) assert.ok(html.includes(kind))
  for (const label of ["Role", "Genre", "Language", "Availability"]) assert.ok(html.includes(`aria-label="${label}"`))
})

test("Messages and alerts signed-out gates contain no sample conversations or project alerts", () => {
  reset()
  const inbox = render(MessagesPage)
  const alerts = render(AlertsPage)
  assert.match(inbox, /Sign in to open messages/)
  assert.match(inbox, /have accepted/)
  assert.match(alerts, /Sign in to view alerts/)
  assert.doesNotMatch(inbox + alerts, /Fictional demo|Mira Vale|Theo Moss|Project updated/)
  assert.match(inbox, /href="\/connect"/)
  assert.match(alerts, /href="\/messages"/)
  // Radix's modal renders its content only on the client, and must not SSR private samples.
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(AlertsPanel, { close() {} })), /Project updated/)
})

test("Switching to an account never merges guest samples into loading live pages", () => {
  globalThis[key] = { ...session, account: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } }
  const html = render(ConnectPage)
  assert.match(html, /Loading approved listings/)
  assert.doesNotMatch(html, /DEMO DIRECTORY|Mira Vale|Fictional demo/)
  assert.equal((html.match(/<article /g) || []).length, 0)
  assert.match(render(MessagesPage), /Checking your inbox/)
  assert.match(render(AlertsPage), /Checking your alerts/)
  reset()
})

test("Account errors fail closed instead of silently showing a demo or a stale inbox", () => {
  globalThis[key] = { ...session, sessionError: "Test account access unavailable" }
  for (const Component of [ConnectPage, MessagesPage, AlertsPage]) {
    const html = render(Component)
    assert.match(html, /Test account access unavailable/)
    assert.match(html, /Retry account/)
    assert.doesNotMatch(html, /DEMO DIRECTORY|Mira Vale/)
  }
  reset()
})
