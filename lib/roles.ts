import type { Role } from "./cloud";

export type RoleAction = { label: string } & (
    | {
          kind: "link";
          href: "/projects" | "/explore" | "/library" | "/discover";
      }
    | { kind: "modal"; panel: "upload" | "new" }
);

type RoleConfig = {
    heading: string;
    description: string;
    primary: RoleAction;
    shortcuts: readonly RoleAction[];
};

// These are home-view shortcuts, never project membership or permission rules.
export const roleConfig = {
    Artist: {
        heading: "Give your next demo a home",
        description:
            "Keep your demos in your private library and return to the projects you belong to.",
        primary: { label: "Upload a demo", kind: "modal", panel: "upload" },
        shortcuts: [
            { label: "Your projects", kind: "link", href: "/projects" },
            { label: "Your library", kind: "link", href: "/library" },
        ],
    },
    Producer: {
        heading: "Start with your next beat",
        description:
            "Upload a beat, revisit your audio library, or pick up a project with your collaborators.",
        primary: { label: "Upload a beat", kind: "modal", panel: "upload" },
        shortcuts: [
            { label: "Your library", kind: "link", href: "/library" },
            { label: "Your projects", kind: "link", href: "/projects" },
        ],
    },
    "Sound engineer": {
        heading: "Return to the mix",
        description:
            "Open your review projects for versioned mixes and timestamped feedback. Your project membership determines what you can do.",
        primary: { label: "Review mixes", kind: "link", href: "/projects" },
        shortcuts: [
            { label: "Your library", kind: "link", href: "/library" },
            { label: "Upload audio", kind: "modal", panel: "upload" },
        ],
    },
    Songwriter: {
        heading: "Keep the next idea close",
        description:
            "Save a guide vocal in your library or revisit feedback in a project you belong to.",
        primary: {
            label: "Upload a guide vocal",
            kind: "modal",
            panel: "upload",
        },
        shortcuts: [
            { label: "Review projects", kind: "link", href: "/projects" },
            { label: "Your library", kind: "link", href: "/library" },
        ],
    },
    DJ: {
        heading: "Shape your next set",
        description:
            "Start a set as a playlist, then browse music to add. Playlists are saved in this browser, not synced across devices.",
        primary: { label: "New set", kind: "modal", panel: "new" },
        shortcuts: [
            { label: "Explore tracks", kind: "link", href: "/explore" },
            { label: "Your library", kind: "link", href: "/library" },
        ],
    },
    Manager: {
        heading: "Keep your shared work moving",
        description:
            "Return to projects you own or have been added to. A Manager label does not give you access to anyone else’s work.",
        primary: {
            label: "Open assigned projects",
            kind: "link",
            href: "/projects",
        },
        shortcuts: [
            { label: "Explore music", kind: "link", href: "/explore" },
            { label: "Your library", kind: "link", href: "/library" },
        ],
    },
    Label: {
        heading: "Find a sound worth hearing",
        description:
            "Browse artists in the demo catalog or return to projects shared with you. This view does not unlock private artist records.",
        primary: { label: "Discover artists", kind: "link", href: "/explore" },
        shortcuts: [
            { label: "Your projects", kind: "link", href: "/projects" },
            { label: "Your library", kind: "link", href: "/library" },
        ],
    },
    "Music fan": {
        heading: "Find your next favorite",
        description:
            "Find your next favorite through short hooks, explore your mood, and collect discoveries in a fan passport saved in this browser.",
        primary: { label: "Discover music", kind: "link", href: "/discover" },
        shortcuts: [
            { label: "Your library", kind: "link", href: "/library" },
            { label: "New playlist", kind: "modal", panel: "new" },
        ],
    },
} as const satisfies Record<Role, RoleConfig>;

export function homeRole(
    profile: { roles: readonly Role[]; default_role?: Role } | null | undefined,
): Role | null {
    if (!profile?.roles.length) return null;
    return profile.default_role && profile.roles.includes(profile.default_role)
        ? profile.default_role
        : profile.roles[0];
}
