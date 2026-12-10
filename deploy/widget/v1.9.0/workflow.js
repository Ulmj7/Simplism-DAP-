// The installation server bundles this player with the widget.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function createWidgetWorkflow(reader, {
  storageKey, resumeGuide, openPanel, highlight, hideHighlight, setStatus,
  nextLink, clearNextLink, acknowledge, destination, reportWorkflow,
}) {
  const lifetime = 30 * 60_000;
  const saveWait = 5 * 60_000;
  const waitTime = 30_000;
  let generation = 0;
  let active;
  let shown;

  function persist() {
    try {
      if (!active) sessionStorage.removeItem(storageKey);
      else {
        const { id, version, runId, index, before, expires, deadline, verification, saved, awaitingSave } = active;
        sessionStorage.setItem(storageKey, JSON.stringify({ id, version, runId, index, before, expires, deadline, verification, saved, awaitingSave }));
      }
    } catch { /* Guidance still works within the current document. */ }
  }

  function resetDisplay() {
    if (shown) hideHighlight();
    shown = null;
    acknowledge.hidden = true;
    clearNextLink();
  }

  function end(message, event) {
    if (active && event) void reportWorkflow(active.id, active.runId, event);
    generation++;
    active = null;
    resetDisplay();
    persist();
    if (message) setStatus(message);
  }
  const cancel = () => end(undefined, "cancelled");
  const stop = message => end(message, "cancelled");

  function refresh() {
    if (!active) return;
    if (Date.now() > active.expires) return stop("Зааврын хугацаа дууслаа. Дахин асууна уу.");
    const page = reader.currentPage();
    if (active.verification) {
      if (page === active.verification) {
        active.verification = null;
        persist();
      } else if (page !== active.before || Date.now() > active.deadline) {
        return stop("Дараагийн дэлгэцийг баталгаажуулж чадсангүй. Дахин асууна уу.");
      } else return;
    }
    if (active.nextStep) {
      const next = active.nextStep;
      const visible = reader.scan().filter(({ target }) => target.marker === next.marker && target.role === next.role).length === 1;
      if (page === next.page && visible) {
        active.nextStep = null;
        advance();
        return;
      }
      if (Date.now() <= active.deadline) return;
      active.nextStep = null;
      setStatus("Талбарын мэдээллээ шалгаад дахин үргэлжлүүлнэ үү.");
      return;
    }
    if (active.awaitingSave) {
      if (Date.now() <= active.deadline) return;
      active.awaitingSave = false;
      active.deadline = Date.now() + waitTime;
      persist();
      setStatus("Хадгалалт баталгаажаагүй байна. Мэдээллээ шалгаад дахин оролдоно уу.");
    }
    const step = active.steps[active.index];
    if (!step) {
      if (active.saved) return end("Амжилттай хадгаллаа.", "completed");
      if (!active.successSignal) return end("Зааврын алхмууд дууслаа. Хадгалалтын үр дүнг програмаас шалгана уу.", "completed");
      if (Date.now() > active.deadline) return stop("Хадгалалт амжилттай болсон эсэхийг баталгаажуулж чадсангүй.");
      setStatus("Хадгалалтын үр дүнг хүлээж байна…");
      return;
    }
    if (step.kind === "navigate") {
      const next = active.steps[active.index + 1];
      const needsCleanPage = page === step.page && location.search && next?.kind === "guide" &&
        !reader.scan().some(({ target }) => target.marker === next.marker && target.role === next.role);
      if (page === step.page && !needsCleanPage) {
        advance();
        return;
      }
      const href = destination(step.page);
      if (!href || (active.before && page !== active.before)) return stop("Хүлээсэн хуудас нээгдсэнгүй. Дахин асууна уу.");
      nextLink.href = href;
      nextLink.style.display = "inline-block";
      nextLink.hidden = false;
      setStatus(step.text || "Дараах холбоосоор зааврын хуудас руу орно уу.");
      return;
    }
    if (page !== step.page) {
      if (page !== active.before || Date.now() > active.deadline) return stop("Хүлээсэн дэлгэц нээгдсэнгүй. Дахин асууна уу.");
      return;
    }
    const resolved = reader.resolve({ page, marker: step.marker, role: step.role, name: "", section: [] });
    if (resolved.status !== "found") {
      resetDisplay();
      if (resolved.status === "ambiguous" || Date.now() > active.deadline) {
        return stop("Заах элементийг баталгаажуулж чадсангүй. Одоогийн дэлгэцээс дахин асууна уу.");
      }
      setStatus(step.text || "Дараагийн алхмын элементийг хайж байна…");
      return;
    }
    if (shown?.node === resolved.node && shown.step === step) return;
    shown = { node: resolved.node, step };
    highlight(resolved.node, step.text);
    setStatus(step.text);
    acknowledge.hidden = step.wait !== "ack";
  }

  function advance() {
    const step = active.steps[active.index];
    active.before = reader.currentPage();
    active.index++;
    active.deadline = Date.now() + (active.index === active.steps.length && active.successSignal ? saveWait : waitTime);
    active.verification = step.verifyPage ?? null;
    resetDisplay();
    persist();
    // The application handles the click or input first and renders the next screen.
    queueMicrotask(refresh);
  }

  function confirm(wait, event) {
    if (!active || shown?.step.wait !== wait || !event.isTrusted && wait !== "ack") return;
    if (wait !== "ack" && !shown.node.contains(event.target)) return;
    const { step, node } = shown;
    if (reader.resolve({ page: step.page, marker: step.marker, role: step.role, name: "", section: [] }).node !== node) {
      return stop("Элемент өөрчлөгдсөн байна. Дахин асууна уу.");
    }
    const next = active.steps[active.index + 1];
    if (wait === "click" && !next && active.successSignal) {
      active.awaitingSave = true;
      active.deadline = Date.now() + saveWait;
      persist();
      setStatus("Хадгалалтын үр дүнг хүлээж байна…");
      return;
    }
    if (wait === "click" && next?.kind === "guide" && next.page === step.page &&
        !reader.scan().some(({ target }) => target.marker === next.marker && target.role === next.role)) {
      active.nextStep = next;
      active.deadline = Date.now() + waitTime;
      return;
    }
    advance();
  }

  document.addEventListener("click", event => {
    if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) confirm("click", event);
  }, true);
  document.addEventListener("input", event => confirm("input", event), true);
  document.addEventListener("change", event => confirm("input", event), true);
  acknowledge.addEventListener("click", event => confirm("ack", event));
  document.addEventListener("dap:workflow-failed", event => {
    if (!active?.awaitingSave || event.detail !== active.successSignal) return;
    active.awaitingSave = false;
    active.deadline = Date.now() + waitTime;
    persist();
    setStatus("Хадгалж чадсангүй. Талбарын алдаагаа засаад дахин оролдоно уу.");
  });
  document.addEventListener("dap:workflow-result", event => {
    if (active?.awaitingSave && active.index === active.steps.length - 1 &&
        Date.now() <= active.deadline && event.detail === active.successSignal) {
      active.awaitingSave = false;
      active.saved = true;
      advance();
    }
  });

  function start(guide) {
    generation++;
    active = { ...guide, runId: crypto.randomUUID(), index: 0, before: reader.currentPage(),
      expires: Date.now() + lifetime, deadline: Date.now() + waitTime, saved: false, verification: null };
    persist();
    void reportWorkflow(active.id, active.runId, "started");
    refresh();
  }

  async function restore() {
    const run = generation;
    let state;
    try { state = JSON.parse(sessionStorage.getItem(storageKey)); } catch { return; }
    const now = Date.now();
    if (!state || typeof state.id !== "string" || typeof state.version !== "string" ||
        typeof state.runId !== "string" || !Number.isInteger(state.index) || state.index < 0 ||
        !Number.isFinite(state.expires) || state.expires <= now || state.expires > now + lifetime ||
        !Number.isFinite(state.deadline) || state.deadline > now + saveWait) return;
    openPanel();
    const guide = await resumeGuide({ guideId: state.id, version: state.version });
    if (run !== generation) return;
    if (guide.kind !== "workflow" || state.index > guide.steps.length) {
      stop(guide.error || "Энэ зааврыг үргэлжлүүлэх боломжгүй. Дахин асууна уу.");
      return;
    }
    active = { ...state, ...guide };
    refresh();
  }

  void restore();
  return { start, refresh, cancel };
}
