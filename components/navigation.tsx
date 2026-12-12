"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useState } from "react"
import * as Menu from "@radix-ui/react-dropdown-menu"
import { Bell, ChevronDown, Clapperboard, Compass, Dna, Folder, House, Library, ListMusic,
  LogOut, Menu as MenuIcon, Plus, Search, Settings, Upload, UserRound, Users } from "lucide-react"
import { useAccount } from "./account"
import { useHub } from "./hub-context"
import { Avatar, Cover } from "./tracks"
import { Button } from "./ui/button"
import { Modal } from "./ui/dialog"

const links = [
  { href: "/", name: "Home", icon: House },
  { href: "/explore", name: "Explore", icon: Compass },
  { href: "/library", name: "My Library", icon: Library },
  { href: "/projects", name: "Projects", icon: Folder },
]

function Brand() {
  return <Link href="/" className="brand">
    <svg viewBox="0 0 40 40" width="36" height="36" aria-hidden="true">
      <g stroke="currentColor" strokeWidth="5.6" strokeLinecap="round" transform="translate(4 0) skewX(-11)">
        <path d="M4 17v9M12 9v23M20 5v30M28 10v19M36 15v7" />
      </g>
    </svg>
    Hackstage
  </Link>
}

export function Navigation() {
  const { open, playlists, library } = useHub()
  const { account, configured, signOut } = useAccount()
  const name = account?.profile?.display_name || account?.email.split("@")[0]
  const path = usePathname()
  const [unread, setUnread] = useState(true)
  const [mobile, setMobile] = useState(false)
  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setMobile(false)
        open({ kind: "search" })
      }
    }
    window.addEventListener("keydown", shortcuts)
    return () => window.removeEventListener("keydown", shortcuts)
  }, [open])

  const nav = <nav onClick={() => setMobile(false)} aria-label="Main navigation">
    <div>
      {links.map(({ href, name, icon: Icon }) =>
        <Link key={href} href={href} className="nav-item" aria-current={path === href || (href === "/projects" && path.startsWith("/projects/")) ? "page" : undefined}>
          <Icon />{name}
        </Link>)}
    </div>
    <div className="nav-group">
      <h2>Creator tools</h2>
      <Link href="/music-dna" className="nav-item" aria-current={path === "/music-dna" ? "page" : undefined}><Dna />Music DNA</Link>
      <span className="nav-item" title="Coming soon"><Users />Connect</span>
      <span className="nav-item" title="Coming soon"><Clapperboard />Content Studio</span>
    </div>
    <div className="nav-group">
      <h2>Playlists<button aria-label="Create playlist" onClick={() => open({ kind: "new" })}><Plus size={17} /></button></h2>
      {playlists.map(({ name, ids }, id) => {
        const first = library.find(track => track.id === ids[0])
        return <button key={id} className="nav-item playlist" onClick={() => open({ kind: "playlist", id })}>
          {first ? <Cover track={first} /> : <ListMusic />}
          <span className="truncate">{name}</span>
        </button>
      })}
    </div>
    <button className="nav-item settings" onClick={() => open({ kind: "settings" })}><Settings />Settings</button>
  </nav>

  return <>
    <aside><Brand />{nav}</aside>
    <header>
      <button aria-label="Menu" className="mobile-menu" onClick={() => setMobile(true)}><MenuIcon /></button>
      <Brand />
      <button aria-label="Search tracks, artists, projects" className="search" onClick={() => open({ kind: "search" })}>
        <Search size={18} /><span>Search tracks, artists, projects...</span><kbd>⌘ K</kbd>
      </button>
      <Button className="upload" aria-label="Upload" onClick={() => open({ kind: "upload" })}><Upload size={17} /><span>Upload</span></Button>
      <button aria-label="Notifications" className="bell" onClick={() => {setUnread(false); open({ kind: "notifications" })}}>
        <Bell size={21} />{unread && <i />}
      </button>
      {configured && !account ? <button className="sign-in" onClick={() => open({ kind: "account" })}>Sign in</button> : <Menu.Root>
        <Menu.Trigger aria-label="Account" className="account">
          {name ? <b className="initial">{name[0].toUpperCase()}</b> : <Avatar id={0} />}
          <span className="max-w-28 truncate">{name || "Octi"}</span><ChevronDown size={16} />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content align="end" sideOffset={10} className="popup">
            <Menu.Item onSelect={() => open(account ? { kind: "account" } : { kind: "artist", id: 0 })}><UserRound />My profile</Menu.Item>
            <Menu.Item onSelect={() => open({ kind: "settings" })}><Settings />Settings</Menu.Item>
            {account && <Menu.Item onSelect={() => void signOut()}><LogOut />Sign out</Menu.Item>}
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>}
    </header>
    {mobile && <Modal title="Menu" close={() => setMobile(false)}>{nav}</Modal>}
  </>
}
