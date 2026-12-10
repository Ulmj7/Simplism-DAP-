# Simplism DAP ажиллагааны хяналт

## Compose

```sh
docker compose --profile observability up -d --build
docker compose --profile observability ps
```

Prometheus-ийн [Targets](http://localhost:9090/targets) дээр `app:9464`, `web:9464` тус бүр `UP` харагдана. [Grafana dashboard](http://localhost:3001/d/dap-operations/simplism-dap-operations)-д локал `admin` хэрэглэгчээр нэвтэрнэ. Анхны нууц үг нь `admin`, эсвэл эхний асаалтаас өмнө `DAP_GRAFANA_PASSWORD`-аар өгсөн утга байна. Порт өөрчлөхөд `DAP_PROMETHEUS_PORT`, `DAP_GRAFANA_PORT` хэрэглэнэ.

`web` процессын нэг exporter нь Admin Dashboard болон Widget-ийн хэмжилтийг агуулна. `platform`-ийн тохиргоог өмнөхийн адил `.env.platform`-д өгсөн бол `--profile platform`-ийг дээрх Compose командуудад нэмж, тусдаа Platform серверийн target-ийг DNS discovery-ээр бүртгүүлнэ. Platform контейнерийг зогсоох үед тэр target discovery-ээс хасагдана. Тасалдлын alert туршихад байнгын бүртгэлтэй `app` target-ийг ашиглана.

`DAP_METRICS_PORT` өгөгдсөн үед аппликейшн HTTP траффикаас тусдаа listener дээр `/metrics` нээнэ. Compose дээр порт нь төслийн дотоод сүлжээнд, Minikube дээр Pod сүлжээнд ашиглагдана. Хэмжилтэд HTTP method, бүртгүүлсэн route template, status class болон үйлчилгээний нэр орно. Дэлгэрэнгүй шүүхэд Grafana-ийн Service, Route, Target сонголтыг ашиглана.

WSL дахь Docker build `deb.debian.org`-ийг resolve хийж чадахгүй бол app image-ийг WSL host network ашиглан build хийгээд Compose-оор асаана.

```sh
docker build --network host -f deploy/docker/Dockerfile -t ai-support-agent-clean:local .
docker compose --profile observability up -d --no-build
```

## Ачаалал ба alert шалгах

1. Локал Guidance-ийг `DAP_GUIDANCE_MODEL=fake` тохиргоотой асаана. `node scripts/observability-load.mjs`-ээр baseline, load, cooldown гэсэн гурван үеийг ажиллуулна. Script нь Guidance ask, Admin Dashboard, Platform tenant list болон Widget SDK-ийн замаар хүсэлт өгнө. Widget API-ийн баталгаажсан урсгалыг хамруулахдаа локал Dashboard дээр fixture суулгац үүсгээд `DAP_LOAD_WIDGET_INSTALLATION` болон `DAP_LOAD_WIDGET_ORIGIN` өгнө. Script нь тухайн суулгацын `bootstrap` ба `guides`-ийг дуудна.
2. Grafana дээр сүүлийн 5 минутыг сонгож хүсэлт/секунд нэмэгдээд эргэж буурсан, p95 цуваа үүссэнийг шалгаад screenshot авна. 5xx гараагүй ачаалалд алдааны хувь 0 байна. Хүсэлтгүй хугацааг dashboard өгөгдөлгүйгээр харуулна.
3. `docker compose --profile observability stop app` ажиллуулна. [Prometheus Alerts](http://localhost:9090/alerts) дээр `DAPMetricsTargetDown` эхлээд `Pending`, нэг минутын дараа `Firing` болж байгааг screenshot-оор батална. `docker compose --profile observability start app` ажиллуулахад target `UP`, alert `Inactive` болно.

Туршилтаар ачаалал API бүрд ойролцоогоор 0.5-аас 2 хүсэлт/секунд болж өсөөд буурсан. Widget-ийн fixture дээр `bootstrap` ба баталгаажсан `guides` хүсэлтүүд амжилттай бүртгэгдсэн. [Grafana dashboard](observability/dashboard.png) · [Alert ажилласан](observability/alert-firing.png) · [Сэргэлтийн төлөв](observability/alert-recovered.png)

## Minikube

Одоо байгаа `dap-lab` namespace болон өгөгдлийн сангийн тохиргоог ашиглана. Шинэ аппликейшний image-ийг Minikube-д ачаалаад `dap-app`-ийн гурван Pod-д metrics listener нэмнэ.

```sh
docker build -f deploy/docker/Dockerfile -t ai-support-agent-clean:minikube-v1 .
minikube -p dap-lab image load ai-support-agent-clean:minikube-v1 --overwrite
kubectl --context dap-lab -n dap-lab apply -f deploy/k8s/deployment.yaml
kubectl --context dap-lab -n dap-lab rollout status deploy/dap-app
kubectl --context dap-lab apply -k deploy/observability
kubectl --context dap-lab -n dap-lab rollout status deploy/dap-prometheus
kubectl --context dap-lab -n dap-lab rollout status deploy/dap-grafana
```

Хоёр тусдаа терминалд дараах port-forward-ийг ажиллуулна. Grafana болон Prometheus-ийн өгөгдөл энэ Minikube тохиргоонд Pod-ийн ашиглалтын хугацаанд хадгалагдана.

```sh
kubectl --context dap-lab -n dap-lab port-forward svc/prometheus 19090:9090
kubectl --context dap-lab -n dap-lab port-forward svc/dap-grafana 13001:3000
```

[Minikube Prometheus Targets](http://localhost:19090/targets) дээр `dap-kubernetes` job-ийн гурван өөр Pod `UP` байгааг шалгана. [Minikube Grafana dashboard](http://localhost:13001/d/dap-operations/simplism-dap-operations)-ийн Target шүүлтүүрээр тус бүрийг сонгоно. Туршилтын namespace-д нэг `dap-app` Pod-ийг солиод Targets дээр хуучин нэр хасагдаж, шинэ Pod автоматаар бүртгэгдэж, үлдсэн хоёрын хэмжилт үргэлжилснийг шалгана. Нэг минутаас удаан хугацаанд гурваас цөөн exporter ажиллавал `DAPHealthyReplicasBelowThree` alert ажиллана.

Тусгаарласан Minikube туршилтаар гурван Pod `UP` болсон. Нэг Pod-ийг солиход шинэ Pod автоматаар бүртгэгдэж, үлдсэн хоёр `UP` хэвээр байв. Pod бүрд нэг Guidance хүсэлт өгч, Prometheus-д тус бүр 1, үйлчилгээний нийлбэр 3 болж бүртгэгдсэнийг баталсан.
