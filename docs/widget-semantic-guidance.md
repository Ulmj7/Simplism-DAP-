# Widget 1.12 чат, дэлгэцийн заавар

**Илгээх** товчоор энгийн асуултад чат хариулна. Веб дотор үйлдэл хийх асуултад **Илгээх** болон **Дэлгэц дээр заах** товчийн аль аль нь дэлгэцийн зааврыг эхлүүлнэ. AI тухайн дэлгэц, Studio-ийн зураглал, нийтэлсэн заавраас тохирох алхмыг сонгоно. Англи, кирилл болон латин галигтай монгол асуулт илгээж болно.

AI загвар харагдаж буй удирдлагын нэр, төрлийг уншиж, формын талбар шаардлагатай эсэх болон алдаатай гэж тэмдэглэгдсэн эсэхийг харгалзана. Формд бичсэн утгыг загварт илгээхгүй. Үйлдлийн алхамд хэрэглэгч өөрөө товч дарж, формоо бөглөнө. Байгууллагын үнэ, журам зэрэг мэдээллийг хариулахын тулд тухайн суулгацын мэдлэгийн санд нийтэлсэн материал хэрэгтэй.

Нийтэлсэн заавар хараахан байхгүй үед Widget цэс нээх, талбар бөглөх, тохирох формын илгээх товчийг дарах хүртэл заана. Хэрэглэгчийн илгээсэн хүсэлтийн амжилтыг баталгаажуулахад нийтэлсэн зааврын дохиог ашиглана.

Нууц үг солих формд `autocomplete="current-password"` болон `autocomplete="new-password"` ашиглавал Widget браузер дотроо талбаруудыг дарааллаар заана. Нууц үгийн утгууд Widget API болон AI загварт дамжихгүй.

1. Backend-ийн PostgreSQL дээр миграци хийхдээ `dap_owner` холболтын хаягийг `DAP_MIGRATE_DATABASE_URL`-д тохируулаад `npm run db:migrate` ажиллуулна. Локал Docker Compose орчинд `docker compose up -d --wait postgres` ажиллуулсны дараа `npm run dev` миграцийг автоматаар ажиллуулна.
2. `DAP_GUIDANCE_MODEL=openai`, `DAP_GUIDANCE_MODEL_ID=gpt-6-luna` болон `OPENAI_API_KEY`-г Widget backend-ийн орчинд тохируулна. Anthropic ашигладаг бол `DAP_GUIDANCE_MODEL=anthropic` болон `ANTHROPIC_API_KEY` хэрэглэнэ. Docker Compose-ийн hosted `platform` үйлчилгээнд эдгээрийг `.env.platform`-д өгнө.
3. Widget одоогийн дэлгэцийн энгийн товч, таб, холбоос, талбарын хүртээмжийн нэрийг уншина. Тогтвортой, давтагдах алхамд `data-ai-id`, тодорхой нэрэнд `data-ai-label`, хэсгийн нэрэнд `data-ai-section`, дэлгэцийн гарчигт `data-ai-page-label` ашиглаж Studio-д дахин зураглуулна. Атрибутуудад тогтмол UI нэр өгнө. Хэрэглэгчийн мэдээллийг агуулдаг хэсгийг `data-ai-private` гэж тэмдэглэнэ.
4. Studio-д заавраа нийтэлнэ. Dashboard-ийн байгууллагын дэлгэрэнгүй дэх **Дэлгэцийн заавар нийтлэх** хэсгээс вебийн хаяг, заавар, хэрэглэгчийн дүрийг сонгоно. Нийтийн зааварт `public` ашиглана. Хязгаарласан дүрд SaaS вебийн гарын үсэгтэй role endpoint болон Studio-д бүртгэсэн нийтийн түлхүүр хэрэгтэй. Зааврыг өөрчлөөд дахин нийтэлсэн бол Widget-д шинэ хувилбарыг мөн нийтэлнэ.
5. Хадгалалтыг баталгаажуулах бол зааврын сүүлийн алхмыг хадгалах товчны `click` болгоно. Dashboard-д дохионы нэрийг, жишээ нь `treatment.priceSaved` гэж бүртгэнэ. SaaS FE хадгалалтын хүсэлт амжилттай дууссаны дараа `document.dispatchEvent(new CustomEvent("dap:workflow-result", { detail: "treatment.priceSaved" }))` ажиллуулна. Алдаа эсвэл товч дарагдсан төдийд энэ дохиог илгээхгүй. Widget бүртгэсэн дохио ирээгүй үед хадгалалт баталгаажаагүйг харуулна.
6. Backend-ээ шинэчилсний дараа Dashboard-ийн `v1.12.0` суулгалтын кодыг вебдээ тавина. CDN ашигладаг бол доорх bundle-ийг шинэ хувилбарын HTTPS URL-д байрлуулаад `DAP_WIDGET_ASSET_URL` болон `DAP_WIDGET_ASSET_INTEGRITY`-г тохируулна. Нэг bundle-ийн URL ба integrity хосоороо шинэчлэгдэнэ.

```bash
npm run typecheck
node --input-type=module -e 'import {readWidgetAsset} from "./apps/reference-host/dist/platform/installation-servers.js"; process.stdout.write(await readWidgetAsset("v1.12.0"));' > /tmp/dap-widget-v1.12.0.js
printf 'sha384-'
openssl dgst -sha384 -binary /tmp/dap-widget-v1.12.0.js | openssl base64 -A
printf '\n'
```

Браузерын шалгалт нь энгийн чат, формын алдаа, board үүсгэх, нууц үг солих болон нийтэлсэн эмчилгээний заавруудыг хиймэл өгөгдлөөр шалгана. Live горим нь бодит provider ашиглан нийтэлсэн зааврын сонголтыг шалгана.

```bash
node scripts/widget-guidance-smoke.mjs
DAP_GUIDE_SMOKE_LIVE=1 node --env-file=.env scripts/widget-guidance-smoke.mjs
```

## URL солигддоггүй modal болон дараагийн хэсэг

- Widget нь modal болон гараар бүртгэсэн шилжилтийг дэмжинэ.
- Modal нээх товч дээр `aria-haspopup="dialog"`, `aria-controls="editor"`, modal дээр `id="editor"` хэрэглэнэ. Нээсний дараа л DOM-д үүсдэг modal-д мөн ажиллана. Тусгай хэрэгжилтэд зөвхөн UI нээдэг товчийг `data-ai-discover="dialog"` эсвэл `data-ai-discover="reveal"` гэж тэмдэглэнэ. Form дотор бол `type="button"` хэрэглэнэ.
- Тэмдэглэгээгүй modal, wizard-д Studio-ийн браузераа нээгээд **Алхам бүртгэх** дарна. Браузер дээр modal болон дараагийн хэсгийг дарааллаар нээгээд **Бүртгэсэн алхмыг хадгалах** дарна. Studio тухайн URL дээр шинээр харагдсан, давхардаагүй элементүүдээр дараагийн төлөвийг баталгаажуулна. Утга бичих, хадгалах алхамд нийтэлсэн зааврыг ашиглана.

## Веб Studio-ийн хөгжүүлэлтийн горим

`NODE_ENV=development` үед `DAP_STUDIO_DEV_EXPLORATION` нь бүртгэлтэй loopback сайт бүрд хэрэгжинэ. Доорх тохиргоо Studio-ийн туршилтын вебд зориулагдсан.

```bash
DAP_STUDIO_DEV_EXPLORATION='[{"origin":"http://127.0.0.1:5173","sessionRefreshPath":"/exploration/refresh","fields":[{"page":"/exploration/series","marker":"series.type","kind":"select","value":"sample"},{"page":"/exploration/series","marker":"series.name","kind":"fill","value":"Studio fixture title"}]}]'
```

Формын талбарын `marker` нь тухайн дэлгэцийн давхардаагүй `data-ai-id` байна. `fill` нь text/search input болон textarea, `select` нь нэг сонголттой select-д ажиллана. Тохиргооны утга нь тусгаарласан туршилтын өгөгдөл байна. Studio сонгосон утгаас үүдсэн UI төлөвийг зураглана. Сесс сэргээхээр заасан зам нь redirect-гүй, body-гүй `POST` хүсэлт хүлээж авна. Бусад бичих хүсэлтийг сканнерын горим хаана.

Зураглал багц бүрээр явцаа хадгалж, ижил браузерын сессэд үргэлжилнэ. Бүрэн зураглал бэлэн болтол Widget өмнөх хадгалсан хувилбарыг ашиглана. Нээлттэй Shadow DOM болон ижил origin-ийн iframe доторх элементүүдийг Studio **«Зөвхөн шалгах»** гэж харуулна.
