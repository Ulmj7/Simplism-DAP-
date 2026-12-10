# Widget 1.8 дэлгэцийн заавар

1. Backend-ийн PostgreSQL дээр `081_widget_guidance_publications.sql` миграцийг ердийн `npm run db:migrate` урсгалаар хэрэглэнэ. Widget backend дээр `DAP_GUIDANCE_MODEL` болон тухайн provider-ийн түлхүүрийг тохируулна.
2. Шаардлагатай цэс, товч болон талбартаа тогтвортой `data-ai-id` тавьж Studio-д бүртгэнэ. Модельд өгөх тогтмол нэрийг `data-ai-label`, хэсгийн нэрийг `data-ai-section`, дэлгэцийн гарчгийг `data-ai-page-label`-аар өгнө. Эдгээр атрибутын утга нь тогтмол UI нэр байна. Хэрэглэгчийн мэдээллийг агуулдаг хэсгийг `data-ai-private` гэж тэмдэглэнэ. Алсаас олох цэс, таб, холбоосын нэрсийг нэмсний дараа Studio-д дахин зураглуулна.
3. Studio-д заавраа нийтэлнэ. Dashboard-ийн байгууллагын дэлгэрэнгүй дэх **Дэлгэцийн заавар нийтлэх** хэсгээс вебийн хаяг, заавар, хэрэглэгчийн дүрийг сонгоно. Нийтийн зааварт `public` ашиглана. Хязгаарласан дүрд SaaS вебийн гарын үсэгтэй role endpoint болон Studio-д бүртгэсэн нийтийн түлхүүр хэрэгтэй. Зааврыг өөрчлөөд дахин нийтэлсэн бол Widget-д шинэ хувилбарыг мөн нийтэлнэ.
4. Хадгалалтыг баталгаажуулах бол зааврын сүүлийн алхмыг хадгалах товчны `click` болгоно. Dashboard-д дохионы нэрийг, жишээ нь `treatment.priceSaved` гэж бүртгэнэ. SaaS FE хадгалалтын хүсэлт амжилттай дууссаны дараа `document.dispatchEvent(new CustomEvent("dap:workflow-result", { detail: "treatment.priceSaved" }))` ажиллуулна. Алдаа эсвэл товч дарагдсан төдийд энэ дохиог илгээхгүй. Widget бүртгэсэн дохио ирээгүй үед хадгалалт баталгаажаагүйг харуулна.
5. Суулгалтын серверээс Dashboard-д шинээр үүссэн `v1.8.0` суулгалтын кодыг тестийн вебд тавина. Гадаад CDN ашигладаг бол доорх командаар сервертэй ижил bundle үүсгэж, шинэ URL болон түүнд таарах SHA-384 integrity-г тохируулна.

```bash
npm run typecheck
node --input-type=module -e 'import {readWidgetAsset} from "./apps/reference-host/dist/platform/installation-servers.js"; process.stdout.write(await readWidgetAsset());' > /tmp/dap-widget-v1.8.0.js
openssl dgst -sha384 -binary /tmp/dap-widget-v1.8.0.js | openssl base64 -A
```

Браузерын шалгалт нь эмчилгээний үнэ солих, эмчилгээ нэмэх, тохиргоо нэмэх гурван хиймэл зааврыг Widget-ийн API-тай хамт шалгана.

```bash
node scripts/widget-guidance-smoke.mjs
DAP_GUIDE_SMOKE_LIVE=1 node --env-file=.env scripts/widget-guidance-smoke.mjs
```
