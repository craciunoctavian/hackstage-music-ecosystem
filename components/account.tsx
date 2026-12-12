"use client"

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { Check, LockKeyhole, MailCheck } from "lucide-react"
import { roles, type Account, type Profile, type Session } from "@/lib/cloud"
import { accountRequest } from "@/lib/hub-client"
import { Button } from "./ui/button"
import { Modal } from "./ui/dialog"

type AccountContextValue = Session & {
  reload: () => Promise<void>
  signOut: () => Promise<void>
  update: (profile: Profile) => Promise<void>
}
const AccountContext = createContext<AccountContextValue | null>(null)
const guest: Session = { configured: false, google: false, account: null }

export function useAccount() {
  const account = useContext(AccountContext)
  if (!account) throw new Error("Missing account provider")
  return account
}

export function AccountProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>(guest)
  const [notice, setNotice] = useState("")
  const latest = useRef(0)
  const channel = useRef<BroadcastChannel | null>(null)

  const load = useCallback(async () => {
    const id = ++latest.current
    try {
      const current = await accountRequest<Session>("session")
      if (id === latest.current) setSession(current)
    } catch {
      if (id === latest.current) setNotice("Couldn’t load your music account. Refresh to retry.")
    }
  }, [])

  useEffect(() => {
    const start = () => {
      if (new URLSearchParams(location.search).get("auth") === "retry") {
        setNotice("Couldn’t complete sign-in. Try signing in again in this browser.")
        history.replaceState(history.state, "", location.pathname)
      }
      void load()
    }
    const timer = window.setTimeout(start, 0)
    const changed = () => {
      setSession(guest)
      void load()
    }
    if ("BroadcastChannel" in window) {
      channel.current = new BroadcastChannel("hackstage-auth")
      channel.current.onmessage = changed
    }
    window.addEventListener("hub-session", changed)
    return () => {
      clearTimeout(timer)
      channel.current?.close()
      window.removeEventListener("hub-session", changed)
    }
  }, [load])

  async function reload() {
    channel.current?.postMessage("changed")
    await load()
  }

  async function signOut() {
    ++latest.current
    try {
      await accountRequest("logout")
    } catch {
      setNotice("Sign-out couldn’t be confirmed. Refresh to check your session.")
    }
    setSession({ ...session, account: null })
    channel.current?.postMessage("changed")
  }

  async function update(profile: Profile) {
    const accountId = session.account?.id
    const saved = await accountRequest<{ profile: Profile }>("profile", { accountId, profile })
    setSession(old => old.account && old.account.id === accountId
      ? { ...old, account: { ...old.account, profile: saved.profile } } : old)
  }

  return <>
    <AccountContext.Provider key={session.account?.id ?? "guest"} value={{ ...session, reload, signOut, update }}>
      {children}
    </AccountContext.Provider>
    {notice && <button className="toast" role="alert" onClick={() => setNotice("")}>{notice} ×</button>}
  </>
}

export function AccountPanel({ close }: { close: () => void }) {
  const { account, configured, google, reload } = useAccount()
  const [register, setRegister] = useState(false)
  const [verify, setVerify] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  if (account) return <ProfileEditor account={account} close={close} />
  if (!configured) return <Modal title="Demo account" close={close}>
    <p className="muted">Accounts and private cloud storage aren’t connected yet. You can listen, make playlists and preview audio in this tab.</p>
  </Modal>

  async function submit(data?: FormData) {
    setBusy(true)
    setError("")
    try {
      if (!data) {
        const { url } = await accountRequest<{ url: string }>("google")
        location.assign(url)
        return
      }
      const result = await accountRequest<{ verify: boolean }>(register ? "register" : "login", {
        email: data.get("email"), password: data.get("password"),
      })
      if (result.verify) setVerify(true)
      else await reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t sign in. Try again.")
    } finally {
      setBusy(false)
    }
  }
  return <Modal title={verify ? "Check your inbox" : register ? "Create your account" : "Sign in to Hackstage"} close={close}>
    {verify ? <div className="space-y-4">
      <MailCheck size={30} className="text-primary-light" />
      <p>Open the confirmation link in this browser to finish signing up. If you already have an account, sign in.</p>
      <Button onClick={() => { setVerify(false); setRegister(false) }}>Back to sign in</Button>
    </div> : <form className="account-form" onSubmit={e => { e.preventDefault(); void submit(new FormData(e.currentTarget)) }}>
      <p className="muted">Keep your unreleased tracks in a private library across devices.</p>
      <label>Email<input autoFocus type="email" name="email" required autoComplete="email" className="field" placeholder="you@example.com" /></label>
      <label>Password<input type="password" name="password" required minLength={register ? 8 : 1}
        autoComplete={register ? "new-password" : "current-password"} className="field" placeholder={register ? "At least 8 characters" : "Your password"} /></label>
      {error && <p role="alert">{error}</p>}
      <Button disabled={busy}>{busy ? "Please wait…" : register ? "Create account" : "Sign in"}</Button>
      {google && <Button variant="outline" type="button" disabled={busy} onClick={() => void submit()}>Continue with Google</Button>}
      <button type="button" className="text-primary-light" disabled={busy} onClick={() => { setRegister(!register); setError("") }}>
        {register ? "Already a member? Sign in" : "New to Hackstage? Create an account"}
      </button>
    </form>}
  </Modal>
}

function ProfileEditor({ account, close }: { account: Account; close: () => void }) {
  const { update } = useAccount()
  const profile = account.profile
  const [selected, setSelected] = useState(profile?.roles || [])
  const [name, setName] = useState(profile?.display_name || "")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function save(form: FormData) {
    setBusy(true)
    try {
      await update({ display_name: name, roles: selected, genre: String(form.get("genre")), bio: String(form.get("bio")) })
      close()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t save your profile.")
    } finally {
      setBusy(false)
    }
  }
  return <Modal title={profile ? "My profile" : "Create your profile"} close={close}>
    <form className="account-form" onSubmit={e => { e.preventDefault(); void save(new FormData(e.currentTarget)) }}>
      <p className="muted flex items-center gap-2"><LockKeyhole size={15} /><span className="truncate">{account.email}</span></p>
      <label>Display name<input className="field" autoFocus autoComplete="nickname" value={name}
        onChange={e => setName(e.target.value)} maxLength={60} placeholder="Your artist or studio name" required /></label>
      <fieldset>
        <legend className="mb-2">What do you do? <span className="muted">Select all that apply.</span></legend>
        <div className="roles">{roles.map(role => {
          const active = selected.includes(role)
          return <button type="button" key={role} aria-pressed={active} onClick={() =>
            setSelected(active ? selected.filter(r => r !== role) : [...selected, role])}>
            {active && <Check size={14} />}{role}
          </button>
        })}</div>
      </fieldset>
      <label>Genres<input name="genre" className="field" defaultValue={profile?.genre} maxLength={80} placeholder="House, hip-hop, alternative…" /></label>
      <label>Bio<textarea name="bio" className="field resize-y" rows={3} defaultValue={profile?.bio} maxLength={400} placeholder="Tell us about your sound" /></label>
      {error && <p role="alert">{error}</p>}
      <Button disabled={busy || !name.trim() || !selected.length}>{busy ? "Saving…" : "Save profile"}</Button>
    </form>
  </Modal>
}
