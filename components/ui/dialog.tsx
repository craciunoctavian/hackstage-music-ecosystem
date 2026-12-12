"use client"

import * as Dialog from "@radix-ui/react-dialog"
import { X } from "lucide-react"
import type { ReactNode } from "react"
import { Button } from "./button"

export function Modal({ title, children, close }: {
  title: string
  children: ReactNode
  close: () => void
}) {
  return (
    <Dialog.Root open onOpenChange={open => { if (!open) close() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm" />
        <Dialog.Content aria-describedby={undefined} className="fixed left-1/2 top-1/2 z-50 max-h-[85dvh] w-[min(460px,92vw)] -translate-1/2 overflow-auto rounded-3xl border border-white/10 bg-[#18181e] p-6 shadow-2xl">
          <div className="mb-5 flex items-center justify-between gap-2">
            <Dialog.Title className="truncate text-xl font-bold tracking-tight">{title}</Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" size="icon" aria-label="Close"><X size={20} /></Button>
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
