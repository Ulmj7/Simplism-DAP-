import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { WalkthroughDef } from "@dap/walkthrough/authoring";
import { scrubText } from "@dap/security";
import { z } from "zod";
import { generateWalkthroughId } from "../authoring/ids.js";
import { createPostgresWalkthroughStore } from "../authoring/postgres-store.js";
import { definitionSchema, MAX_GUIDE_STEPS, walkthroughIdSchema } from "../authoring/schema.js";
import type { TenantClient, TenantPool } from "../authoring/tenant-tx.js";
import { validateAuthoredDefinition } from "../authoring/validate.js";
import type { Operator } from "../platform/identity.js";
import type { Installation, PlatformStore } from "../platform/store.js";
import { uuid } from "../platform/store.js";
import { STUDIO_MANAGED_REGISTRY_ID } from "./applications.js";
import type { RecordedGuideInput } from "./discovery-browser.js";
import { isRecordedPage, isTargetId, DEFAULT_OPERATIONS, REGISTRABLE_ROLES, managedPostconditionName, validateTargetRegistration } from "./registry-targets.js";
import type { RegistrableRole } from "./registry-targets.js";
import { createPostgresTargetStore } from "./postgres-target-store.js";
import type { ManagedRegistry } from "./target-store.js";
import { secretNameHit } from "./element-privacy.js";

type GuideInput = {
  marker: string;
  page: string;
  role: RegistrableRole;
  label: string;
  wait: "click" | "input" | "ack";
  text: string;
  after?: string;
};
const pilotInstallation = (installation: Installation) => installation.slug === "dolls" || installation.slug.startsWith("dollsmanga-");
const safe = (text: string) => scrubText(text) === text && !secretNameHit(text);
const nameOf = (page: string) => "page" + createHash("sha256").update(page).digest("hex").slice(0, 16);
const registryData = (registry: ManagedRegistry) => ({
  elements: registry.elements, routes: registry.routes.map(route => route.route),
  postconditionNames: registry.routes.map(({ route }) => managedPostconditionName(route)),
});

function definitionOf(id: string, title: string, description: string, inputs: readonly GuideInput[], registry: ManagedRegistry) {
  const steps: WalkthroughDef["steps"][number][] = [];
  const pages = new Map(registry.routes.map(({ page, route }) => [page, route]));
  let previous: string | undefined;
  for (const [index, input] of inputs.entries()) {
    const route = pages.get(input.page);
    if (!route) return undefined;
    if (input.page !== previous) {
      steps.push({ id: "step" + steps.length, kind: "navigate", route, next: "step" + (steps.length + 1) });
      previous = input.page;
    }
    const after = input.wait === "click" && input.after && input.after !== input.page && input.after === inputs[index + 1]?.page
      ? pages.get(input.after) : undefined;
    steps.push({ id: "step" + steps.length, kind: "guide", target: input.marker, wait: input.wait, text: input.text,
      ...(after ? { verify: managedPostconditionName(after) } : {}), next: "step" + (steps.length + 1) });
  }
  steps.push({ kind: "complete", id: "step" + steps.length, text: "Зааврын алхмууд дууслаа." });
  return { id, title, description, start: "step0", steps };
}

const pilotInput = (page: string, marker: string, label: string, role: RegistrableRole, wait: GuideInput["wait"], text: string): GuideInput =>
  ({ page, marker, label, role, wait, text });
const series = (key: string, label: string, role: RegistrableRole, wait: GuideInput["wait"], text: string) =>
  pilotInput("/dashboard/series", "series.create." + key, label, role, wait, text);
const episode = (key: string, label: string, role: RegistrableRole, wait: GuideInput["wait"], text: string) =>
  pilotInput("/dashboard/upload", "episode.create." + key, label, role, wait, text);
const pilots = {
  series: {
    title: "Шинэ цуврал үүсгэх",
    description: "Нэр, төрөл, зурагтай шинэ манга цуврал үүсгэнэ. Жишээ асуулт: Манга оруулмаар байна. Шинээр. tsuwral herhen nemeh we?",
    steps: [
      series("open", "Шинэ цуврал нэмэх", "button", "click", "Шинэ цуврал нэмэх товчийг дарна уу."),
      series("title", "Цувралын нэр", "textbox", "input", "Цувралын нэрээ оруулна уу."),
      series("author", "Зохиолч", "textbox", "input", "Зохиогчийн нэрийг оруулна уу."),
      series("infoNext", "Дараах", "button", "click", "Заавал бөглөх үндсэн мэдээллээ оруулаад Дараах товчийг дарна уу."),
      series("genreNext", "Дараах", "button", "click", "Дор хаяж нэг төрөл сонгоод Дараах товчийг дарна уу."),
      series("cover", "Цувралын нүүр зураг", "button", "ack", "Нүүр зураг оруулаад байршуулалт дууссаны дараа Widget-ийн Үргэлжлүүлэх товчийг дарна уу."),
      series("submit", "Цуврал үүсгэх", "button", "click", "Үүсгэх товчийг дарна уу."),
    ],
  },
  episode: {
    title: "Байгаа цувралд бүлэг нэмэх",
    description: "Сонгосон цувралд дугаар, зурагтай шинэ бүлэг нэмнэ. Жишээ асуулт: Дараагийн бүлгээ оруулах гэсэн юм. buleg herhen nemeh we?",
    steps: [
      episode("series", "Цуврал сонгох", "select", "ack", "Шаардлагатай бол Бүлгийн мэдээлэл хэсгийг нээгээд цувралаа сонгоно уу."),
      episode("number", "Бүлгийн дугаар", "textbox", "input", "Бүлгийн дугаараа оруулна уу."),
      episode("pages", "Бүлгийн зураг", "button", "ack", "Мэдээллийн цонх нээлттэй бол хаагаад бүлгийн зургаа оруулна уу. Дуусмагц Widget-ийн Үргэлжлүүлэх товчийг дарна уу."),
      episode("submit", "Бүлэг оруулах", "button", "click", "Бүлэг оруулах товчийг дарна уу."),
    ],
  },
} as const;

export function createRecordedGuides(pool: TenantPool) {
  const walkthroughs = createPostgresWalkthroughStore(pool);
  const targets = createPostgresTargetStore(pool);
  const forApp = (installation: Installation, actor: string) => ({
    scope: { tenantId: installation.tenantId, actor }, app: installation.applicationId,
  });
  async function save(installation: Installation, actor: string, input: unknown, id = generateWalkthroughId()) {
    const { scope, app } = forApp(installation, actor);
    const candidate = definitionSchema.safeParse(input);
    if (!candidate.success) return { error: "Зааврын талбар эсвэл алхам буруу байна." };
    const definition = { ...candidate.data, id };
    const guard = async (tx: TenantClient, locked: { registryId: string }) => {
      if (locked.registryId !== STUDIO_MANAGED_REGISTRY_ID) return "invalid_definition" as const;
      const data = registryData(await targets.registryIn(tx, scope.tenantId, app));
      return validateAuthoredDefinition(id, definition, data).ok ? "ok" as const : "invalid_definition" as const;
    };
    const checked = validateAuthoredDefinition(id, definition, registryData(await targets.registry(scope.tenantId, app)));
    if (!checked.ok) return { error: checked.issues.join(" / ") || "Зааврыг баталгаажуулж чадсангүй." };
    const result = await walkthroughs.saveDraft(scope, id, checked.definition, app, guard);
    return result === "created" || result === "updated" ? { id, definition: checked.definition } : { error: result };
  }

  async function prepare(installation: Installation, actor: string, title: string, description: string, input: readonly GuideInput[]) {
    const { scope, app } = forApp(installation, actor);
    const known = await targets.list(scope.tenantId, app);
    const pages = new Map(known.routes.map(({ page, route }) => [page, route]));
    const registered = new Map(known.targets.map(target => [target.id, target]));
    const usable: GuideInput[] = [];
    let skipped = 0;
    for (const item of input) {
      if (usable.length >= MAX_GUIDE_STEPS) { skipped++; continue; }
      const existing = registered.get(item.marker);
      if (existing) {
        if (existing.status === "active" && existing.role === item.role && existing.page === item.page) usable.push(item);
        else skipped++;
        continue;
      }
      const route = pages.get(item.page) ?? nameOf(item.page);
      const registration = validateTargetRegistration({
        targetId: item.marker, label: item.label, description: item.label, page: item.page,
        route, elementRole: item.role, operations: DEFAULT_OPERATIONS[item.role], privacy: "public",
      }, true);
      if (!registration.ok) { skipped++; continue; }
      const outcome = await targets.register(scope, app, registration.value);
      if (outcome.kind !== "created" && outcome.kind !== "target_exists") { skipped++; continue; }
      const target = await targets.get(scope.tenantId, app, item.marker);
      if (!target || target.status !== "active" || target.role !== item.role || target.page !== item.page) { skipped++; continue; }
      registered.set(target.id, target);
      pages.set(item.page, target.route);
      usable.push(item);
    }
    if (!usable.length) return { error: "Бүртгэх боломжтой алхам олдсонгүй." };
    const definition = definitionOf("draft", title, description, usable, await targets.registry(scope.tenantId, app));
    return definition ? { definition, skipped } : { error: "Зааврын дэлгэцийн зам бүртгэлтэй таарахгүй байна." };
  }

  return {
    async fromRecording(installation: Installation, actor: string, recording: readonly RecordedGuideInput[]) {
      const known = await targets.list(installation.tenantId, installation.applicationId);
      const labels = new Map(known.targets.filter(target => target.status === "active").map(target => [target.id, target.label]));
      const steps: GuideInput[] = [];
      for (const { target, wait, after } of recording) {
        const role = REGISTRABLE_ROLES.find(value => value === target.role);
        const marker = target.marker;
        if (!isTargetId(marker)) continue;
        const label = (target.guideLabel || labels.get(marker))?.trim();
        if (!role || !isRecordedPage(target.page) || !label ||
            label.length > 80 || /[<>&"'\x60]/u.test(label) || !safe(label) || !safe(target.page)) continue;
        steps.push({ marker, role, page: target.page, label, wait, text: label, ...(isRecordedPage(after) ? { after } : {}) });
      }
      const result = await prepare(installation, actor, "Шинэ заавар", "Хэрэглэгчийн хийх ажлыг тайлбарлана уу.", steps);
      if ("error" in result) return result;
      return { ...result, skipped: result.skipped + recording.length - steps.length };
    },
    registerRoutes(app: FastifyInstance, directory: PlatformStore, operator: (request: FastifyRequest) => Operator | undefined) {
      const path = "/api/platform/tenants/:id/ui-map/walkthroughs";
      const requests = z.discriminatedUnion("action", [
        z.object({ action: z.literal("load"), id: walkthroughIdSchema }).strict(),
        z.object({ action: z.literal("pilot"), pilot: z.enum(["series", "episode"]) }).strict(),
        z.object({ action: z.literal("save"), id: walkthroughIdSchema.optional(), definition: definitionSchema }).strict(),
        z.object({ action: z.literal("publish"), id: walkthroughIdSchema }).strict(),
      ]);
      app.get<{ Params: { id: string } }>(path, async (req, reply) => {
        const id = uuid.safeParse(req.params.id);
        const installation = id.success ? await directory.lookup(id.data) : undefined;
        if (!installation || !operator(req)) return reply.code(404).send({ error: "not_found" });
        const guides = (await walkthroughs.list(installation.tenantId)).filter(item => item.applicationId === installation.applicationId);
        const registry = await targets.list(installation.tenantId, installation.applicationId);
        return { guides, targets: registry.targets.filter(target => target.status === "active"), pilotAvailable: pilotInstallation(installation) };
      });
      app.post<{ Params: { id: string } }>(path, async (req, reply) => {
        const id = uuid.safeParse(req.params.id);
        const data = requests.safeParse(req.body);
        const installation = id.success ? await directory.lookup(id.data) : undefined;
        const actor = operator(req)?.userId;
        if (!installation?.enabled || !actor) return reply.code(404).send({ error: "not_found" });
        if (!data.success) return reply.code(422).send({ error: "invalid_definition" });
        const input = data.data;
        const { scope, app: applicationId } = forApp(installation, actor);
        if (input.action === "pilot") {
          if (!pilotInstallation(installation)) return reply.code(404).send({ error: "not_found" });
          const pilot = pilots[input.pilot];
          const result = await prepare(installation, actor, pilot.title, pilot.description, pilot.steps);
          return "error" in result ? reply.code(422).send(result) : result;
        }
        const current = input.id ? await walkthroughs.get(scope.tenantId, input.id) : undefined;
        if (input.id && current?.applicationId !== applicationId) return reply.code(404).send({ error: "not_found" });
        if (input.action === "load") return current;
        if (input.action === "save") {
          const result = await save(installation, actor, input.definition, input.id);
          return "error" in result ? reply.code(422).send(result) : result;
        }
        const result = await walkthroughs.setStatus(scope, input.id, "published", async (definition, storedApp, tx, application) => {
          if (storedApp !== applicationId || !application?.enabled || application.registryId !== STUDIO_MANAGED_REGISTRY_ID) return false;
          const data = registryData(await targets.registryIn(tx, scope.tenantId, applicationId));
          return validateAuthoredDefinition(input.id, definition, data).ok;
        });
        return result === "changed" || result === "unchanged" ? { status: "published" } : reply.code(422).send({ error: result });
      });
    },
  };
}
