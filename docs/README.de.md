# Monitoring Dashboard für Rancher

[English](../README.md) · [Docker Hub](https://hub.docker.com/r/mardorz/rancher-monitoring-dashboard) · [Releases](https://github.com/MardorZ/rancher-monitoring-dashboard/releases)

Eine globale Seite für die Cluster, die der angemeldete Benutzer in Rancher sehen darf. Getestet wurden die lesenden API-Abfragen mit Rancher 2.16.0 und das Vue-Frontend separat im Browser. Die Installation in einer laufenden Rancher-Instanz ist kein Teil dieser Tests.

## Installation über das Helm-Repository

Der Management-Cluster muss `mardorz.github.io` über HTTPS erreichen können. Für diese Variante ist kein Katalog-Deployment nötig.

1. Im Cluster **local** unter **Apps → Repositories** ein HTTP(S)-Helm-Repository hinzufügen.
2. Als Namen `monitoring-dashboard` eintragen. Diese URL ohne Zugangsdaten einfügen und speichern.

```text
https://mardorz.github.io/rancher-monitoring-dashboard/
```

3. Auf **Active** warten und Rancher neu laden. Unter **Extensions → Available** die Karte **Monitoring Dashboard** aus dem Repository `monitoring-dashboard` wählen und **Install** anklicken.
4. Nach dem Neuladen im globalen Menü **Monitoring Dashboard** öffnen.

**Updates** erscheinen nach dem nächsten Abgleich unter **Extensions → Installed → Upgrade**. Für eine sofortige Prüfung beim Repository **⋮ → Refresh** auswählen und Rancher neu laden. Die Installation eines Updates bleibt eine bewusste Entscheidung.

[Repository öffnen](https://mardorz.github.io/rancher-monitoring-dashboard/) · [Helm-Index](https://mardorz.github.io/rancher-monitoring-dashboard/index.yaml)

### Einmaliger Wechsel vom Docker-Katalog

Eine vorhandene Installation bleibt mit dem ursprünglichen Katalog verknüpft. Zuerst prüfen, ob das neue Repository aktiv ist. Dann die alte Extension unter **Installed** deinstallieren und den alten Docker-Katalog entfernen, wenn er nicht mehr gebraucht wird. Unter **Available** die Extension mit der Quelle `monitoring-dashboard` neu installieren. Solange beide Quellen vorhanden sind, können zwei Karten zu sehen sein. Der Wechsel betrifft nur die Rancher-Oberfläche.

## Alternative für interne Registries

```text
docker.io/mardorz/rancher-monitoring-dashboard:1.1.0
```

1. In Rancher **Extensions** öffnen. Über das Menü oben rechts **Catalogs** und dann **Import Extension Catalog** wählen.
2. Die vollständige Image-Referenz in **Catalog Image Reference** einsetzen. Für den öffentlichen Abruf kann **Image Pull Secrets** leer bleiben. **Load** wählen.
3. Sobald der Katalog bereit ist, unter **Extensions → Available** nach **Monitoring Dashboard** suchen und **Install** wählen. Falls Rancher zum Neuladen auffordert, den Tab neu laden.
4. Über das globale Hauptmenü **Monitoring Dashboard** öffnen. Der Standardpfad ist `/dashboard/monitoringdashboard`.

Der Import legt ein Deployment mit statischem HTTP-Server, einen Service und ein Helm-Repository im Management-Cluster an. Das Chart registriert anschließend ein `UIPlugin` im Namespace `cattle-ui-plugin-system`. Der Katalog muss erreichbar bleiben. Das eingebettete Chart allein setzt den gleichnamigen Katalogdienst voraus. Für einen internen Registry-Mirror den letzten Teil des Image-Namens und den numerischen Tag beibehalten, damit der von Rancher gebildete Servicename zum Chart passt.

Zum Entfernen erst die Extension unter **Installed** deinstallieren und anschließend bei Bedarf den Katalog unter **Catalogs** entfernen. Bei einer Aktualisierung kann das bereits vorhandene Deployment auf ein neues Image umgestellt werden. Vor dem Wechsel die Releasehinweise der neuen Version prüfen.

## Wenn die Extension unter „Available“ fehlt

Beim ersten Import kann Rancher den Helm-Index abrufen, bevor der Pod bereit ist. **Active** in der Katalogansicht bezieht sich auf das Deployment. Die Extension erscheint erst, wenn auch das Helm-Repository **Active** ist.

Im Cluster **local** unter **Apps → Repositories** den Eintrag `rancher-monitoring-dashboard-charts` prüfen. Steht dort **Downloading** mit `connection refused`, den nächsten angekündigten Abruf abwarten oder über **⋮ → Refresh** einen neuen Abruf starten. Sobald das Repository **Active** ist, die Rancher-Seite neu laden und **Extensions → Available** erneut öffnen. Ein erneuter Import ist dafür nicht nötig.

## Betrieb und Erkennung

- Die Clusterliste kommt bei jeder Aktualisierung aus `/v1/management.cattle.io.clusters`. Neue Cluster erscheinen automatisch, auch ohne Monitoring. Die Liste der Dienste und Routen pro Cluster wird bis zu fünf Minuten zwischengespeichert. **Aktualisieren** liest sie sofort neu.
- Standardmäßig aktualisiert die Seite einmal pro Minute. Zur Wahl stehen zusätzlich 30 Sekunden, fünf Minuten oder manuelle Aktualisierung. Bei ausgeblendetem Tab pausiert die automatische Aktualisierung. Es werden höchstens drei Cluster gleichzeitig abgefragt.
- Die Erkennung prüft Kubernetes-Services in allen Namespaces anhand von Namen, App-Labels und TCP-Ports. Unterstützt sind übliche Prometheus-Installationen, VictoriaMetrics Single und VMSelect mit dem Standardmandanten 0. VM-Agenten, Exporter, Operatoren und ExternalName-Services werden ignoriert. Für abweichende Service-Namen, eigene API-Präfixe oder andere Mandanten kann die Erkennung in `src/discovery.mjs` ergänzt werden.
- Pro Cluster wird die erste antwortende Quelle mit Messwerten verwendet. Die Extension priorisiert VictoriaMetrics und gewöhnliche Web-Services und probiert bei Bedarf bis zu vier Kandidaten. Bei zentralen, mehrere Cluster umfassenden Datenquellen können Werte mehrfach gezählt werden. Die Abfragen gehen von einer lokalen Datenquelle je Cluster aus.
- Grafana erscheint auch ohne Metrikdienst. Die Extension ordnet HTTPS-Ziele über Kubernetes Ingress, Traefik IngressRoute und HTTPRoute zu. Ohne passende Route öffnet sie den Rancher-Service-Proxy. Eine Grafana-Anmeldung kann erforderlich sein. Bei Problemen mit Subpfaden, DNS oder Weiterleitungen in den Clusterdetails eine eigene HTTPS-Adresse ohne Zugangsdaten eintragen. Diese Auswahl gilt nur im Browser-Tab. Leer speichern stellt die automatische Auswahl wieder her. Wie bei anderen Links auf Cluster-Dienste nur vertrauenswürdige Ziele öffnen.
- Für die Abfragen benötigt der Benutzer lesenden Zugriff auf die sichtbaren Management-Cluster, `list` auf Services und `get` auf `services/proxy` im jeweiligen Zielcluster. Leserechte für die genannten Routing-Ressourcen sind optional. Die Extension vergibt keine Rechte und legt in den Zielclustern keine Objekte an.
- Die Abfragen laufen per GET über die bestehende Rancher-Sitzung. Der Katalogserver liefert nur Dateien aus. Es gibt keine externen Skripte oder Telemetrie. Die Extension fragt die Metriken nur über Rancher ab. Externe Grafana-Ziele werden erst beim Klick aufgerufen. Die UI speichert keine Metriken dauerhaft.

## Kennzahlen

| Anzeige | Berechnung |
| --- | --- |
| CPU | Mittlerer Anteil der Zeit außerhalb von Idle über alle CPU-Kerne, berechnet aus dem Fünf-Minuten-Verlauf von node_cpu_seconds_total |
| RAM | 100 × (1 − Summe MemAvailable / Summe MemTotal) über die Nodes mit Node-Exporter |
| Nodes bereit | Nodes mit Ready gleich true im Verhältnis zu allen Nodes mit Ready-Messwerten |
| Pods | Laufende Pods. Die Detailansicht zeigt zusätzlich Pending-Pods und ausgefallene Scrape-Targets |
| Aktive Alarme | Ausgelöste ALERTS-Instanzen nach Name und Schweregrad ohne Watchdog und DeadMansSwitch. Stummschaltungen in Alertmanager werden nicht berücksichtigt |
| Auffällig | Abfragefehler, unvollständige Antworten, aktive Alarme, fehlende Node-Bereitschaft oder ausgefallene Scrape-Targets |

CPU- und RAM-Verläufe zeigen 31 Punkte auf einer Skala von 0 bis 100 Prozent über eine, sechs oder 24 Stunden. Ein Strich steht für einen fehlenden Wert. Ohne ALERTS-Zeitreihen bleibt die Alarmzahl offen. Summen im Kopf beziehen sich auf alle Cluster mit den jeweils verfügbaren Messwerten und bleiben beim Filtern der Tabelle gleich.

## Selbst bauen

Vorausgesetzt sind Node.js 24, pnpm 11, Helm 3 oder 4, Go, tar und Docker mit Buildx. Die Version der Extension steht in `src/plugin.json`. Das Build-Skript kompiliert die Vue-Komponente gegen die von Rancher bereitgestellte Vue-Instanz und erzeugt das Plugin-Archiv, den Helm-Index und das Chart. Der Go-Prozess läuft als unprivilegierter Benutzer auf Port 8080.

```sh
pnpm install --frozen-lockfile --ignore-scripts
node tests/monitoring.test.mjs
node scripts/build.mjs
sh scripts/server.sh
image=rancher-monitoring-dashboard:1.1.0
docker buildx build --platform linux/amd64,linux/arm64 --provenance=false --sbom=false --load -t "$image" .
sh scripts/smoke.sh "$image"
```

Der lokale Docker-Image-Store muss Multi-Plattform-Images unterstützen. Für einen Einzeltest auf x86-64 kann `--platform linux/amd64` verwendet werden. Das Skript `scripts/smoke.sh` startet kurzzeitig einen schreibgeschützten Container auf localhost und vergleicht den Helm-Download sowie beide Extension-Downloadwege mit dem Build.

Der Browser-Test `node tests/browser.cjs` benötigt Headless Chromium. Er verwendet ausschließlich synthetische Daten und simuliert das Hinzukommen eines weiteren Clusters. Der Test lässt sich nach `pnpm exec playwright install chromium --only-shell` im Projektordner starten.

## Releases

Der [Workflow](../.github/workflows/docker.yml) testet Pull Requests und veröffentlicht nach erfolgreichen Änderungen auf `main` die Docker-Tags `latest` und `sha-<12 Zeichen>`. Bei neuer Versionsnummer kommen ein nummerierter Tag und ein GitHub-Release hinzu. Aus den geprüften Archiven aller stabilen Releases erstellt die Action den Helm-Index und die öffentlichen Plugin-Endpunkte auf GitHub Pages. Die Charts dort verwenden HTTPS. Die den Releases direkt beigefügten Charts verweisen auf den internen Docker-Katalogdienst.

## Referenzen

Die globale Navigation verwendet die [Produktregistrierung von Rancher](https://extensions.rancher.io/extensions/next/api/nav/product-registration). Für die Bereitstellung gelten die [Rancher-Hinweise zum Extension-Katalog](https://extensions.rancher.io/extensions/next/publishing). Die Messwerte stammen aus der [Prometheus-HTTP-API](https://prometheus.io/docs/prometheus/latest/querying/api/) und der [kompatiblen VictoriaMetrics-API](https://docs.victoriametrics.com/url-examples/).
