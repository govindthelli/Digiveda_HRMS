# Monitoring Assets

This directory contains source-controlled observability assets that can be reviewed independently from Kubernetes manifests.

## Layout

- `grafana/dashboards/hrms-api-observability.json`: primary API operational dashboard
- `prometheus/alerts/hrms-api-alerts.yml`: standalone Prometheus alert rules

## Usage

1. Import the Grafana dashboard JSON into the target Grafana instance.
2. Load the Prometheus rule file into the Prometheus or Prometheus Operator rule pipeline used by the environment.
3. Keep these files aligned with `infrastructure/kubernetes/api-observability.yaml`, which applies the in-cluster `ServiceMonitor` and `PrometheusRule` resources.

## Covered signals

- Readiness and dependency health
- HTTP latency, volume, and 5xx rates
- Distributed rate-limit and job-lock backend health
- File-scanning freshness
- SSO availability
- Email outbox and webhook queue backlog
