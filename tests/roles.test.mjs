import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { roles } from "../lib/cloud.ts";
import { homeRole, roleConfig } from "../lib/roles.ts";

const expectedRoles = [
    "Artist",
    "Producer",
    "Sound engineer",
    "Songwriter",
    "DJ",
    "Manager",
    "Label",
    "Music fan",
];

test("home configuration covers exactly the eight account roles", () => {
    assert.deepEqual([...roles], expectedRoles);
    assert.deepEqual(Object.keys(roleConfig), expectedRoles);
    assert.equal(
        new Set(Object.values(roleConfig).map((config) => config.heading)).size,
        8,
    );
    for (const config of Object.values(roleConfig)) {
        assert.ok(config.heading.trim());
        assert.ok(config.description.trim());
        assert.ok(config.shortcuts.length > 0);
        assert.deepEqual(Object.keys(config).sort(), [
            "description",
            "heading",
            "primary",
            "shortcuts",
        ]);
    }
});

test("every action points to an implemented route or an existing upload/playlist modal", () => {
    const routes = new Set(["/projects", "/explore", "/library", "/discover"]);
    const panels = new Set(["upload", "new"]);
    for (const [role, config] of Object.entries(roleConfig)) {
        const actions = [config.primary, ...config.shortcuts];
        assert.equal(
            new Set(actions.map((action) => action.label)).size,
            actions.length,
            role,
        );
        for (const action of actions) {
            assert.ok(action.label.trim(), role);
            if (action.kind === "link") {
                assert.ok(routes.has(action.href), `${role}: ${action.href}`);
                assert.ok(
                    existsSync(
                        new URL(
                            `../app${action.href}/page.tsx`,
                            import.meta.url,
                        ),
                    ),
                );
                assert.deepEqual(Object.keys(action).sort(), [
                    "href",
                    "kind",
                    "label",
                ]);
            } else {
                assert.equal(action.kind, "modal");
                assert.ok(panels.has(action.panel), `${role}: ${action.panel}`);
                assert.deepEqual(Object.keys(action).sort(), [
                    "kind",
                    "label",
                    "panel",
                ]);
            }
        }
    }
});

test("each role has its requested primary action without promising an unimplemented workflow", () => {
    const expected = {
        Artist: { label: "Upload a demo", kind: "modal", panel: "upload" },
        Producer: { label: "Upload a beat", kind: "modal", panel: "upload" },
        "Sound engineer": {
            label: "Review mixes",
            kind: "link",
            href: "/projects",
        },
        Songwriter: {
            label: "Upload a guide vocal",
            kind: "modal",
            panel: "upload",
        },
        DJ: { label: "New set", kind: "modal", panel: "new" },
        Manager: {
            label: "Open review workspaces",
            kind: "link",
            href: "/projects",
        },
        Label: { label: "Browse catalog artists", kind: "link", href: "/explore" },
        "Music fan": {
            label: "Open Fan Discovery",
            kind: "link",
            href: "/discover",
        },
    };
    for (const role of expectedRoles)
        assert.deepEqual(roleConfig[role].primary, expected[role]);
    assert.ok(
        roleConfig.Songwriter.shortcuts.some(
            (action) => action.href === "/projects",
        ),
    );
    assert.match(roleConfig.DJ.description, /playlist.*browser/);
});

test("the persisted home role wins over selection order and does not mutate the profile", () => {
    const profile = Object.freeze({
        roles: Object.freeze(["Artist", "Producer", "DJ"]),
        default_role: "DJ",
    });
    assert.equal(homeRole(profile), "DJ");
    assert.deepEqual(profile.roles, ["Artist", "Producer", "DJ"]);
    assert.equal(profile.default_role, "DJ");
});

test("existing profiles without a default use their first selected role, never an unselected label", () => {
    assert.equal(homeRole({ roles: ["Producer", "Artist"] }), "Producer");
    assert.equal(
        homeRole({ roles: ["Music fan"], default_role: "Manager" }),
        "Music fan",
    );
    assert.equal(
        homeRole({ roles: ["DJ", "Label"], default_role: "Sound engineer" }),
        "DJ",
    );
    for (const role of expectedRoles) {
        assert.equal(homeRole({ roles: [role], default_role: role }), role);
    }
});

test("signed-out and incomplete profiles do not acquire a demo identity or an arbitrary role", () => {
    assert.equal(homeRole(null), null);
    assert.equal(homeRole(undefined), null);
    assert.equal(homeRole({ roles: [] }), null);
    assert.equal(homeRole({ roles: [], default_role: "Label" }), null);
});

test("Manager, Label and Sound engineer home choices remain ordinary shortcuts, not access grants", () => {
    for (const role of ["Manager", "Label", "Sound engineer"]) {
        assert.equal(
            homeRole({ roles: ["Music fan"], default_role: role }),
            "Music fan",
        );
        assert.equal(
            homeRole({ roles: ["Music fan", role], default_role: role }),
            role,
        );
        const config = roleConfig[role];
        assert.deepEqual(Object.keys(config).sort(), [
            "description",
            "heading",
            "primary",
            "shortcuts",
        ]);
        assert.ok(
            [config.primary, ...config.shortcuts].some(
                (action) => action.href === "/projects",
            ),
        );
    }
});
