export const DEMO_ORIGIN = "http://127.0.0.1:4173";
export const DEMO_READY_STATUS = "Илгээхэд бэлэн.";
export const DEMO_SUBMITTED_STATUS = "Хүсэлт илгээгдлээ.";

export const DEMO_STEP_LABELS = {
  new: "Шинэ хүсэлт",
  review: "Хүсэлт шалгах",
  submit: "Хүсэлт илгээх",
};

/** @typedef {keyof typeof DEMO_STEP_LABELS} DemoStepId */
/** @typedef {{ id: DemoStepId, label: string, text: string }} DemoStep */
/** @typedef {{ id: string, title: string, section?: string, fieldLabel: string, sampleValue: string, steps: DemoStep[] }} DemoGuide */

/**
 * @param {DemoStepId} id
 * @param {string} text
 * @returns {DemoStep}
 */
function step(id, text) {
  return { id, label: DEMO_STEP_LABELS[id], text };
}

/**
 * @param {string} id
 * @param {string} title
 * @param {string} section
 * @param {string} fieldLabel
 * @param {string} sampleValue
 * @returns {DemoGuide}
 */
function workbenchGuide(id, title, section, fieldLabel, sampleValue) {
  /** @type {DemoStepId[]} */
  const steps = ["new", "review", "submit"];
  return {
    id,
    title,
    section,
    fieldLabel,
    sampleValue,
    steps: steps.map(id => step(id, `«${section}» хэсэгт «${DEMO_STEP_LABELS[id]}» дээр дарна уу.`)),
  };
}

/** @type {Map<string, DemoGuide[]>} */
const guidesByPath = new Map([
  ["/", [{
    id: "purchase-request",
    title: "Худалдан авах хүсэлт үүсгэх",
    fieldLabel: "Бараа",
    sampleValue: "Компьютерын гар",
    steps: [
      step("new", `Маягтыг нээхийн тулд «${DEMO_STEP_LABELS.new}» дээр дарна уу.`),
      step("submit", `Маягтыг шалгаад «${DEMO_STEP_LABELS.submit}» дээр дарна уу.`),
    ],
  }]],
  ["/workbench", [
    workbenchGuide("workbench-purchasing", "Худалдан авалтын хүсэлт", "Худалдан авалт", "Бараа", "Дэлгэц"),
    workbenchGuide("workbench-travel", "Томилолтын хүсэлт", "Томилолт", "Очих газар", "Токио"),
    workbenchGuide("workbench-it-access", "МТ-ийн хандалтын хүсэлт", "МТ-ийн хандалт", "Хэрэгсэл", "Даалгавар хянах систем"),
  ]],
]);

/** @param {unknown} href */
export function getDemoGuides(href) {
  if (typeof href !== "string") return [];
  try {
    const url = new URL(href);
    return url.origin === DEMO_ORIGIN ? guidesByPath.get(url.pathname) ?? [] : [];
  } catch {
    return [];
  }
}

/** @param {unknown} href */
export function isDemoPage(href) {
  return getDemoGuides(href).length > 0;
}
