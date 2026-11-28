import { getDemoGuides } from "./demo-page.mjs";
import { openGuidePreview } from "./preview.mjs";

const status = document.getElementById("status");
const launcher = document.getElementById("launcher");
const preview = document.getElementById("preview");
const start = document.getElementById("start");
const chooser = document.getElementById("chooser");
const selectGuide = document.getElementById("guide");
const extension = globalThis.browser ?? globalThis.chrome;

try {
  const [tab] = await extension.tabs.query({ active: true, currentWindow: true });
  const guides = getDemoGuides(tab?.url);
  if (tab?.id === undefined || guides.length === 0) {
    status.textContent = "Энэ туршилтын хувилбар зөвхөн SimpleFlow-ийн жишээ хуудсанд ажиллана.";
  } else {
    status.textContent = guides.length === 1 ? guides[0].title : "Энэ хуудсанд зориулсан заавар сонгоно уу.";
    for (const guide of guides) {
      const option = document.createElement("option");
      option.value = guide.id;
      option.textContent = guide.title;
      selectGuide.append(option);
    }
    chooser.hidden = guides.length === 1;
    start.hidden = false;
    preview.hidden = false;
    preview.addEventListener("click", () => {
      const selected = guides.find(({ id }) => id === selectGuide.value);
      if (!selected) return;
      launcher.hidden = true;
      openGuidePreview(selected, () => {
        launcher.hidden = false;
        preview.focus();
      });
    });
    start.addEventListener("click", async () => {
      if (launcher.hidden || start.disabled) return;
      const guideId = selectGuide.value;
      start.disabled = true;
      preview.disabled = true;
      selectGuide.disabled = true;
      try {
        const currentTab = await extension.tabs.get(tab.id);
        if (!currentTab.active || !getDemoGuides(currentTab.url).some(({ id }) => id === guideId)) {
          status.textContent = "Жишээ хуудас руу буцаад SimpleFlow-ийг дахин нээнэ үү.";
          return;
        }
        await extension.scripting.executeScript({
          target: { tabId: tab.id },
          files: ["player.js"],
        });
        const started = await extension.tabs.sendMessage(tab.id, { type: "simpleflow:start", guideId }, { frameId: 0 });
        if (started !== true) {
          status.textContent = "Энэ хуудсанд уг зааврыг эхлүүлэх боломжгүй байна.";
          return;
        }
        window.close();
      } catch {
        status.textContent = "Зааврыг эхлүүлж чадсангүй. SimpleFlow-ийг дахин нээгээд оролдоно уу.";
      } finally {
        start.disabled = false;
        preview.disabled = false;
        selectGuide.disabled = false;
      }
    });
  }
} catch {
  status.textContent = "Энэ хуудасны мэдээллийг уншиж чадсангүй. SimpleFlow-ийг дахин нээгээд оролдоно уу.";
}
