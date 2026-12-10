import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { UiTarget } from "@dap/browser-runtime";
import type { DiscoveredUiMap } from "./discover-ui-map.js";
import { retainRecordedReveals } from "./discover-ui-map.js";
import { planMapGuide, reachableMapTargets } from "./ui-map-guide.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const id = (target: UiTarget) => hash(JSON.stringify([target.page, target.section, target.role, target.name, target.marker]));
const menu = { page: "/profile", role: "button", name: "Санхүү", section: [], marker: null };
const link = { page: "/profile", role: "link", name: "Нэхэмжлэх", section: ["Санхүү"], marker: null };
const create = { page: "/invoices", role: "button", name: "Шинэ нэхэмжлэх", section: ["Нэхэмжлэх"], marker: null };

it("plans a dialog and recorded reveal on one URL only for Widget versions that verify witnesses", () => {
  const edit = { ...menu, name: "Үнэ засах" };
  const next = { ...edit, name: "Дараах", section: ["Эмчилгээ засах"], inDialog: true };
  const price = { ...next, name: "Үнэ", role: "textbox" };
  const root = { id: "root", page: edit.page, targets: [edit], truncated: false };
  const dialog = { id: "dialog", page: edit.page, targets: [next], truncated: false };
  const details = { id: "details", page: edit.page, targets: [price], truncated: false };
  const opened = { from: "root", to: "dialog", action: { kind: "dialog" as const, target: edit, href: null },
    status: "observed" as const, witnesses: [id(next)] };
  const revealed = { from: "dialog", to: "details", action: { kind: "reveal" as const, target: next, href: null },
    status: "observed" as const, witnesses: [id(price)], manual: true as const };
  const saved: DiscoveredUiMap = { start: "root", states: [root, dialog, details], transitions: [opened, revealed], limited: false };
  const refreshed = retainRecordedReveals({ ...saved, states: [root, dialog], transitions: [opened] }, saved);
  const page = hash(edit.page);
  expect(reachableMapTargets(refreshed, page, [id(edit)]).map(([key]) => key)).toEqual([id(edit)]);
  const route = new Map(reachableMapTargets(refreshed, page, [id(edit)], true)).get(id(price));
  expect(route?.steps).toMatchObject([
    { kind: "dialog", page, after: page, witnesses: [id(next)] },
    { kind: "reveal", page, after: page, witnesses: [id(price)] },
    { kind: "target", page, target: id(price) },
  ]);
  const unverified = { ...refreshed, transitions: [opened, { ...revealed, witnesses: [] }] };
  expect(new Map(reachableMapTargets(unverified, page, [id(edit)], true)).has(id(price))).toBe(false);
});

const map: DiscoveredUiMap = {
  start: "profile",
  states: [
    { id: "profile", page: "/profile", targets: [menu], truncated: false },
    { id: "finance", page: "/profile", targets: [menu, link], truncated: false },
    { id: "invoices", page: "/invoices", targets: [create], truncated: false },
  ],
  transitions: [
    { from: "profile", to: "finance", status: "observed", action: { kind: "menu", target: menu, href: null } },
    { from: "finance", to: "invoices", status: "observed", action: { kind: "link", target: link, href: "/invoices" } },
  ],
  limited: false,
};

describe("UI map guidance", () => {
  it("returns the verified menu, page and final element using digests", () => {
    const result = planMapGuide(map, "Нэхэмжлэхээ хаана үүсгэх вэ?", hash("/profile"), [id(menu)]);
    expect(result).toEqual({ kind: "route", steps: [
      { kind: "menu", page: hash("/profile"), target: id(menu), after: hash("/profile") },
      { kind: "link", page: hash("/profile"), target: id(link), after: hash("/invoices"), href: hash("/invoices") },
      { kind: "target", page: hash("/invoices"), target: id(create) },
    ] });
  });

  it("starts at the already opened menu when its controls are visible", () => {
    const result = planMapGuide(map, "Шинэ нэхэмжлэх", hash("/profile"), [id(menu), id(link)]);
    expect(result).toMatchObject({ kind: "route", steps: [{ kind: "link" }, { kind: "target" }] });
  });

  it.each(["Нэхэмжлэхээ PDF болгож авах гэсэн юм", "Can I get a PDF copy of my bill?", "Where can I export my bill?"])(
    "guides %s to the download control past the invoice link",
    query => {
      const download = { ...create, role: "link", name: "Файл татах", section: [] };
      const downloadReport = { ...download, name: "Тайлан татах", page: "/reports" };
      const reports = { ...link, name: "Тайлан" };
      const downloadMap: DiscoveredUiMap = {
        ...map,
        states: [
          map.states[0]!,
          { ...map.states[1]!, targets: [menu, link, reports] },
          { ...map.states[2]!, targets: [create, download] },
          { id: "reports", page: "/reports", targets: [downloadReport], truncated: false },
        ],
        transitions: [
          ...map.transitions,
          { from: "finance", to: "reports", status: "observed", action: { kind: "link", target: reports, href: "/reports" } },
        ],
      };
      expect(planMapGuide(downloadMap, query, hash("/profile"), [id(menu)])).toMatchObject({
        kind: "route",
        steps: [{ target: id(menu) }, { target: id(link) }, { target: id(download) }],
      });
    },
  );

  it("does not traverse an unverified transition or start with unseen UI", () => {
    const restricted = { ...map, transitions: map.transitions.map(edge =>
      edge.action.kind === "link" ? { ...edge, status: "access-required" as const } : edge) };
    expect(planMapGuide(restricted, "Нэхэмжлэх үүсгэх", hash("/profile"), [id(menu)])).toEqual({ kind: "unmapped" });
    expect(planMapGuide(map, "Шинэ нэхэмжлэх", hash("/profile"), [id(create)])).toEqual({ kind: "unmapped" });
  });

  it("requests clarification for matching controls in different sections", () => {
    const second = { ...create, section: ["Ноорог"] };
    const ambiguous = { ...map, states: map.states.map(state =>
      state.id === "invoices" ? { ...state, targets: [create, second] } : state) };
    expect(planMapGuide(ambiguous, "Шинэ нэхэмжлэх", hash("/profile"), [id(menu)])).toEqual({ kind: "clarify" });
    const result = planMapGuide(ambiguous, "Ноорог дахь шинэ нэхэмжлэх", hash("/profile"), [id(menu)]);
    expect(result).toMatchObject({ kind: "route", steps: [{ kind: "menu" }, { kind: "link" }, { target: id(second) }] });
  });
});
