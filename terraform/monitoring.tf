resource "google_monitoring_alert_policy" "dataform_service_error" {
  combiner     = "OR"
  display_name = "Dataform Service Error"
  enabled      = true
  notification_channels = [
    "projects/${var.project}/notificationChannels/${var.notification_channel_id}",
  ]
  project  = var.project
  severity = "CRITICAL"
  user_labels = {
    domain      = "exports"
    target_repo = "tech-report-apis"
  }
  alert_strategy {
    notification_prompts = ["OPENED"]
    notification_rate_limit {
      period = "3600s"
    }
    auto_close = "604800s"
  }
  conditions {
    display_name = "Log match condition"
    condition_matched_log {
      filter           = <<EOF
resource.type="cloud_run_revision"
resource.labels.service_name="dataform-service"
(severity>=ERROR OR (severity=WARNING AND log_id("run.googleapis.com/stderr")))
EOF
      label_extractors = {}
    }
  }
  documentation {
    mime_type = "text/markdown"
    content   = <<-EOT
      Function source: https://github.com/HTTPArchive/tech-report-apis/tree/main/apps/dataform-service

      ## Scope
      Internal IAM-authenticated Cloud Run v2 Service (`dataform-service`) handling BigQuery remote function export calls (`reports.run_export_job`).

      ## Cloud Logging Filter
      ```text
      resource.type="cloud_run_revision"
      AND resource.labels.service_name="dataform-service"
      AND severity>=WARNING
      ```

      ## Playbook
      - Investigate failing export query, GCS permissions, or BigQuery stream errors in `apps/dataform-service/`.
      - Open a PR on `HTTPArchive/tech-report-apis`; do not expose `dataform-service` publicly.
    EOT
  }
}

resource "google_monitoring_alert_policy" "bigquery_export_error" {
  combiner     = "OR"
  display_name = "BigQuery Export Error"
  enabled      = true
  notification_channels = [
    "projects/${var.project}/notificationChannels/${var.notification_channel_id}",
  ]
  project  = var.project
  severity = "CRITICAL"
  user_labels = {
    domain      = "exports"
    target_repo = "tech-report-apis"
  }
  alert_strategy {
    notification_prompts = ["OPENED"]
    notification_rate_limit {
      period = "3600s"
    }
    auto_close = "604800s"
  }
  conditions {
    display_name = "Log match condition"
    condition_matched_log {
      filter           = <<EOF
resource.type="cloud_run_job"
resource.labels.job_name="bigquery-export"
severity>=ERROR
EOF
      label_extractors = {}
    }
  }
  documentation {
    mime_type = "text/markdown"
    content   = <<-EOT
      Function source: https://github.com/HTTPArchive/tech-report-apis/tree/main/apps/bigquery-export

      ## Scope
      Cloud Run v2 Job (`bigquery-export`) exporting Tech Report tables from BigQuery to Firestore and GCS.

      ## Cloud Logging Filter
      ```text
      resource.type="cloud_run_job"
      AND resource.labels.job_name="bigquery-export"
      AND severity>=ERROR
      ```

      ## Playbook
      - If transient Firestore/BQ error, allow up to 1 idempotent Cloud Run Job retry for the failed `EXPORT_CONFIG`.
      - Persistent code/schema errors -> open a PR in `HTTPArchive/tech-report-apis` (`apps/bigquery-export/`).
    EOT
  }
}

resource "google_monitoring_alert_policy" "dataform_workflow" {
  combiner     = "OR"
  display_name = "BigQuery / Airflow Workflow Failed"
  enabled      = true
  notification_channels = [
    "projects/${var.project}/notificationChannels/${var.notification_channel_id}",
  ]
  project  = var.project
  severity = "CRITICAL"
  documentation {
    mime_type = "text/markdown"
    content   = <<-EOT
      Workflows source: https://github.com/HTTPArchive/dataform/tree/main/
      Dataform workflows: https://console.cloud.google.com/bigquery/dataform/locations/${var.region}/repositories/crawl-data/details/workflows?project=${var.project}
      Airflow DAGs: https://console.cloud.google.com/composer/environments/detail/${var.region}/${var.composer_environment_name}/dags?project=${var.project}

      ## Scope
      Dataform `crawl-data` workflow invocation failures and Cloud Composer (`${var.composer_environment_name}`) Airflow scheduler or DAG processor failures.

      ## Cloud Logging Filter
      ```text
      (
        resource.type="dataform.googleapis.com/Repository"
        AND resource.labels.repository_id="crawl-data"
        AND jsonPayload.terminalState="FAILED"
      )
      OR (
        resource.type="cloud_composer_environment"
        AND resource.labels.environment_name="${var.composer_environment_name}"
        AND (
          severity>=ERROR
          OR (
            log_id("airflow-scheduler")
            AND (textPayload:"state=failed" OR textPayload:"Failed to import:")
          )
        )
        AND -textPayload:"before absl::InitializeLog()"
      )
      ```

      ## Playbook
      - Identify failing SQLX/JS action or Airflow task in `HTTPArchive/dataform` (`definitions/output/` or `airflow/dags/`).
    EOT
  }
  user_labels = {
    domain      = "pipeline"
    target_repo = "dataform"
  }
  alert_strategy {
    notification_prompts = ["OPENED"]
    notification_rate_limit {
      period = "21600s"
    }
    auto_close = "604800s"
  }
  conditions {
    display_name = "Log match condition"
    condition_matched_log {
      filter           = <<EOF
(
  resource.type="dataform.googleapis.com/Repository"
  AND jsonPayload.@type="type.googleapis.com/google.cloud.dataform.logging.v1.WorkflowInvocationCompletionLogEntry"
  AND jsonPayload.terminalState="FAILED"
  AND resource.labels.repository_id="crawl-data"
)
OR (
  resource.type="cloud_composer_environment"
  AND resource.labels.environment_name="${var.composer_environment_name}"
  AND (
    (log_id("airflow-scheduler") AND textPayload:"DagRun Finished:" AND textPayload:"state=failed")
    OR (log_id("airflow-scheduler") AND textPayload:"Failed to import:")
    OR (log_id("dag-processor-manager") AND severity>=ERROR AND -textPayload:"before absl::InitializeLog()")
  )
)
EOF
      label_extractors = {}
    }
  }
}

resource "google_monitoring_alert_policy" "dataform_workflow_complete" {
  combiner     = "OR"
  display_name = "BigQuery Workflow Complete (CrUX or crawl)"
  enabled      = true
  notification_channels = [
    "projects/${var.project}/notificationChannels/${var.notification_channel_id}",
  ]
  project = var.project
  user_labels = {
    domain      = "pipeline"
    target_repo = "dataform"
  }
  alert_strategy {
    notification_prompts = ["OPENED"]
    notification_rate_limit {
      period = "1800s"
    }
    auto_close = "1800s"
  }
  conditions {
    display_name = "Log match condition"
    condition_matched_log {
      filter           = <<EOF
resource.type="dataform.googleapis.com/Repository"
resource.labels.repository_id="crawl-data"
jsonPayload.@type="type.googleapis.com/google.cloud.dataform.logging.v1.WorkflowInvocationCompletionLogEntry"
jsonPayload.terminalState="SUCCEEDED"
EOF
      label_extractors = {}
    }
  }
  documentation {
    mime_type = "text/markdown"
    content   = <<-EOT
      See details here: https://console.cloud.google.com/bigquery/dataform/locations/${var.region}/repositories/crawl-data/details/workflows?project=${var.project}

      CrUX Firestore exports may still require up to 1 hour to finish.

      ## Scope
      Lifecycle `INFO` milestone emitted when Dataform `crawl-data` workflow finishes (`SUCCEEDED`).

      ## Cloud Logging Filter
      ```text
      resource.type="dataform.googleapis.com/Repository"
      AND resource.labels.repository_id="crawl-data"
      AND jsonPayload.terminalState="SUCCEEDED"
      ```

      ## Playbook
      - After Firestore export completes, verify `/v1/dates` freshness and run `report-api` E2E smoke check (`apps/report-api/e2e/api.e2e.js`).
    EOT
  }
}

resource "google_monitoring_alert_policy" "report_api_endpoint" {
  combiner     = "OR"
  display_name = "Report API Endpoint"
  enabled      = true
  notification_channels = [
    "projects/${var.project}/notificationChannels/${var.notification_channel_id}",
  ]
  project  = var.project
  severity = "WARNING"
  user_labels = {
    domain      = "serving-api-mcp"
    target_repo = "tech-report-apis"
  }

  alert_strategy {
    notification_prompts = ["OPENED"]
    notification_rate_limit {
      period = "3600s"
    }
    auto_close = "86400s"
  }

  conditions {
    display_name = "Log match condition"
    condition_matched_log {
      filter           = <<EOF
(
  (resource.type = "cloud_run_revision" AND resource.labels.service_name = "report-api-prod")
  OR (logName = "projects/httparchive/logs/requests" AND resource.labels.backend_service_name = "report-api")
)
severity >= WARNING
-httpRequest.status = (400 OR 401 OR 403 OR 404 OR 405 OR 406 OR 408 OR 413 OR 415 OR 429 OR 499)
-jsonPayload.statusCode = (400 OR 401 OR 403 OR 404 OR 405 OR 406 OR 408 OR 413 OR 415 OR 429 OR 499)
-jsonPayload.type = "NodeRuntimeWarning"
-jsonPayload.statusDetails = ("denied_by_security_policy" OR "body_denied_by_security_policy" OR "handled_by_cloud_armor" OR "response_from_cache" OR "backend_timeout" OR "rate_limited")
-textPayload = "Truncated response body. Usually implies that the request timed out or the application exited before the response was finished."
-httpRequest.userAgent =~ "(?i)(bot|crawler|spider|slurp|archiver|scraper|research|baiduspider|googlebot|facebookexternalhit|meta-externalagent|mj12bot|petalbot|ccbot|censysinspect|worker|python)"
-protoPayload.userAgent =~ "(?i)(bot|crawler|spider|slurp|archiver|scraper|research|baiduspider|googlebot|facebookexternalhit|meta-externalagent|mj12bot|petalbot|ccbot|censysinspect|worker|python)"
EOF
      label_extractors = {}
    }
  }

  documentation {
    content   = <<-EOT
      https://console.cloud.google.com/run/detail/${var.region}/report-api-${var.environment}/metrics?project=${var.project}

      ## Scope
      Unexpected 5xx/WARNING logs from `report-api-${var.environment}` Cloud Run or Cloud Load Balancer (excluding expected 4xx, Cloud Armor blocks, and known crawlers).

      ## Cloud Logging Filter
      ```text
      (
        (resource.type="cloud_run_revision" AND resource.labels.service_name="report-api-${var.environment}")
        OR (resource.type="http_load_balancer" AND logName="projects/${var.project}/logs/requests" AND resource.labels.backend_service_name="report-api")
      )
      AND severity>=WARNING
      AND -httpRequest.status=(400 OR 401 OR 403 OR 404 OR 405 OR 406 OR 408 OR 413 OR 415 OR 429 OR 499)
      AND -jsonPayload.type="NodeRuntimeWarning"
      AND -jsonPayload.statusDetails=("denied_by_security_policy" OR "body_denied_by_security_policy" OR "handled_by_cloud_armor" OR "response_from_cache" OR "backend_timeout" OR "rate_limited")
      ```

      ## Playbook
      - Cluster errors by route/status; fix application bugs in `apps/report-api/` or tune noisy benign exclusions via PR on `terraform/monitoring.tf`.
    EOT
    mime_type = "text/markdown"
  }
}

# ------------------------------------------------------------------------------
# Report API SLO & Burn Rate Alert (excl. /mcp and /v1/geo-breakdown)
# ------------------------------------------------------------------------------

resource "google_logging_metric" "report_api_requests_count" {
  name    = "report_api_requests_count"
  project = var.project
  filter  = <<EOF
resource.type="cloud_run_revision"
resource.labels.service_name="report-api-prod"
logName="projects/httparchive/logs/run.googleapis.com%2Frequests"
-httpRequest.requestUrl =~ "(?i)(/mcp|/v1/geo-breakdown)"
EOF
  metric_descriptor {
    metric_kind  = "DELTA"
    value_type   = "INT64"
    unit         = "1"
    display_name = "Report API requests count (excl. MCP and Geo-Breakdown)"
  }
}

resource "google_logging_metric" "report_api_fast_requests_count" {
  name    = "report_api_fast_requests_count"
  project = var.project
  filter  = <<EOF
resource.type="cloud_run_revision"
resource.labels.service_name="report-api-prod"
logName="projects/httparchive/logs/run.googleapis.com%2Frequests"
httpRequest.latency < "1s"
-httpRequest.requestUrl =~ "(?i)(/mcp|/v1/geo-breakdown)"
EOF
  metric_descriptor {
    metric_kind  = "DELTA"
    value_type   = "INT64"
    unit         = "1"
    display_name = "Report API fast requests (<1s) count (excl. MCP and Geo-Breakdown)"
  }
}

resource "google_monitoring_slo" "report_api_windowed_latency" {
  project             = var.project
  service             = var.report_api_monitoring_service_id
  slo_id              = "RDURm8i2Rk-nH2tMBceDyg"
  display_name        = "95% - Windowed Latency - Rolling 30 days"
  goal                = 0.95
  rolling_period_days = 30

  windows_based_sli {
    window_period = "14400s"
    good_total_ratio_threshold {
      threshold = 0.95
      performance {
        good_total_ratio {
          good_service_filter  = "metric.type=\"logging.googleapis.com/user/report_api_fast_requests_count\" resource.type=\"cloud_run_revision\""
          total_service_filter = "metric.type=\"logging.googleapis.com/user/report_api_requests_count\" resource.type=\"cloud_run_revision\""
        }
      }
    }
  }

  depends_on = [
    google_logging_metric.report_api_requests_count,
    google_logging_metric.report_api_fast_requests_count,
  ]
}

resource "google_monitoring_alert_policy" "report_api_slo_burn_rate" {
  combiner     = "OR"
  display_name = "Burn rate on 95% - Windowed Latency - Rolling 30 days"
  enabled      = true
  notification_channels = [
    "projects/${var.project}/notificationChannels/${var.notification_channel_email_id}",
  ]
  project  = var.project
  severity = "CRITICAL"
  user_labels = {
    domain      = "serving-api-mcp"
    target_repo = "tech-report-apis"
  }

  documentation {
    mime_type = "text/markdown"
    content   = <<-EOT
      https://console.cloud.google.com/run/detail/${var.region}/report-api-${var.environment}/metrics?project=${var.project}

      ## Scope
      `report-api-${var.environment}` 30-day windowed latency SLO (<1s) burn rate > 10x over 1h (excluding `/mcp` and `/v1/geo-breakdown`).

      ## Cloud Logging Filter
      ```text
      resource.type="cloud_run_revision"
      AND resource.labels.service_name="report-api-${var.environment}"
      AND logName="projects/${var.project}/logs/run.googleapis.com%2Frequests"
      AND -httpRequest.requestUrl =~ "(?i)(/mcp|/v1/geo-breakdown)"
      AND (httpRequest.latency >= "1s" OR httpRequest.status >= 500)
      ```

      ## Playbook
      - Identify slow routes, Firestore cold queries, or `/v1/cwv-distribution` BigQuery latency regressions in `apps/report-api/`.
    EOT
  }

  alert_strategy {
    auto_close = "604800s"
  }

  conditions {
    display_name = "Burn rate on 95% - Windowed Latency - Rolling 30 days"
    condition_threshold {
      filter          = "select_slo_burn_rate(\"${google_monitoring_slo.report_api_windowed_latency.name}\", \"3600s\")"
      comparison      = "COMPARISON_GT"
      threshold_value = 10.0
      duration        = "900s"
      trigger {
        count = 1
      }
    }
  }
}

# ------------------------------------------------------------------------------
# Build & BigQuery Infrastructure Alerts
# ------------------------------------------------------------------------------

resource "google_monitoring_alert_policy" "deployment_error" {
  combiner     = "OR"
  display_name = "Deployment error"
  enabled      = true
  notification_channels = [
    "projects/${var.project}/notificationChannels/${var.notification_channel_id}",
  ]
  project  = var.project
  severity = "CRITICAL"
  user_labels = {
    domain      = "extraction"
    target_repo = "wappalyzer"
  }

  alert_strategy {
    notification_prompts = ["OPENED"]
    notification_rate_limit {
      period = "3600s"
    }
    auto_close = "604800s"
  }

  conditions {
    display_name = "Log match condition"
    condition_matched_log {
      filter           = <<EOF
log_name="projects/httparchive/logs/cloudbuild" resource.type="build"
severity>=ERROR
EOF
      label_extractors = {}
    }
  }

  documentation {
    content   = <<-EOT
      https://github.com/HTTPArchive/wappalyzer/blob/main/cloudbuild.yaml

      ## Scope
      Cloud Build failures (`projects/httparchive/logs/cloudbuild`), primarily Wappalyzer `tech_upload.js` / `sync_icons.js` builds.

      ## Cloud Logging Filter
      ```text
      logName="projects/${var.project}/logs/cloudbuild"
      AND resource.type="build"
      AND severity>=ERROR
      ```

      ## Playbook
      - Inspect failing Cloud Build step and open CI/build fix PRs in `HTTPArchive/wappalyzer`.
    EOT
    mime_type = "text/markdown"
  }
}

resource "google_monitoring_alert_policy" "queries_over_210tb" {
  combiner     = "OR"
  display_name = "Queries >210TB"
  enabled      = true
  notification_channels = [
    "projects/${var.project}/notificationChannels/${var.notification_channel_id}",
  ]
  project  = var.project
  severity = "WARNING"
  user_labels = {
    domain      = "finops-infra"
    target_repo = "dataform"
  }

  documentation {
    mime_type = "text/markdown"
    content   = <<-EOT
      ## Scope
      External or ad-hoc BigQuery jobs scanning >= 210 TB (`totalBilledBytes`), excluding Dataform and `cloud-function` service accounts.

      ## Cloud Logging Filter
      ```text
      protoPayload.serviceName="bigquery.googleapis.com"
      AND protoPayload.methodName="jobservice.jobcompleted"
      AND protoPayload.serviceData.jobCompletedEvent.job.jobStatus.state="DONE"
      AND -protoPayload.authenticationInfo.principalEmail="${var.dataform_service_account_email}"
      AND -protoPayload.authenticationInfo.principalEmail="${var.function_identity}"
      ```

      ## Playbook
      - Track anomalous public/internal scan spikes; if caused by HTTP Archive docs/plugin examples, propose query optimizations in `HTTPArchive/httparchive-plugin` or `HTTPArchive/httparchive.org`.
    EOT
  }

  alert_strategy {
    notification_prompts = ["OPENED"]
    notification_rate_limit {
      period = "3600s"
    }
    auto_close = "1800s"
  }

  conditions {
    display_name = "Log match condition"
    condition_matched_log {
      filter           = <<EOF
protoPayload.serviceName="bigquery.googleapis.com"
protoPayload.methodName="jobservice.jobcompleted"
protoPayload.serviceData.jobCompletedEvent.job.jobStatus.state="DONE"
CAST(protoPayload.serviceData.jobCompletedEvent.job.jobStatistics.totalBilledBytes, INT64)>=(230897441832960) -- 1024*1024*1024*1024*210 or 210TB
-protoPayload.authenticationInfo.principalEmail="service-226352634162@gcp-sa-dataform.iam.gserviceaccount.com"
-protoPayload.authenticationInfo.principalEmail="cloud-function@httparchive.iam.gserviceaccount.com"
--(protoPayload.authenticationInfo.principalEmail=~"@httparchive.org" OR protoPayload.authenticationInfo.principalEmail=~"@google.com" OR protoPayload.authenticationInfo.principalEmail=~".iam.gserviceaccount.com")
EOF
      label_extractors = {}
    }
  }
}

resource "google_monitoring_alert_policy" "bigquery_slot_usage" {
  combiner     = "OR"
  display_name = "Slot Usage - Reservation projects/httparchive/locations/US/reservations/enterprise Slot Usage Too High"
  enabled      = true
  notification_channels = [
    "projects/${var.project}/notificationChannels/${var.notification_channel_email_id}",
  ]
  project  = var.project
  severity = "WARNING"
  user_labels = {
    domain      = "finops-infra"
    target_repo = "dataform"
  }

  alert_strategy {
    auto_close = "604800s"
  }

  conditions {
    display_name = "Slot Usage - Reservation projects/httparchive/locations/US/reservations/enterprise Slot Usage Too High"
    condition_prometheus_query_language {
      duration = "3600s"
      query    = "max by (location) (label_replace(avg_over_time(bigquery_googleapis_com:slots_allocated{monitored_resource =\"bigquery_project\", reservation=~\"projects/.*/enterprise\"}[1h]), \"reservation\", \"$1\", \"reservation\", \".*/.*/(.*)\" )) / ignoring(reservation, job_type) max by (location)(avg_over_time(bigquery_googleapis_com:slots_assigned{monitored_resource = \"bigquery_project\", reservation=\"enterprise\"}[1h])) > 0.95"
    }
  }

  documentation {
    content   = <<-EOT
      This alert fires when the slot usage of reservation projects/httparchive/locations/US/reservations/enterprise exceeds 95% of the assigned slots.

      ## Scope
      BigQuery Enterprise reservation saturation (>95% for 1h) in `US`.

      ## Playbook
      - Correlate with Dataform/Composer runs; if recurring during monthly crawl/CrUX windows, propose SQL cost/concurrency improvements in `HTTPArchive/dataform`.
    EOT
    mime_type = "text/markdown"
  }
}
