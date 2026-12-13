# ------------------------------------------------------------------------------
# Agent-Only Bucketed Alert Policies (INFO & WARNING Thresholds -> Pub/Sub)
# ------------------------------------------------------------------------------

resource "google_monitoring_alert_policy" "mcp_agent_friction_info" {
  display_name          = "[INFO][serving-api-mcp] MCP Missing Tools & Refused Arguments"
  project               = var.project
  combiner              = "OR"
  enabled               = true
  notification_channels = [google_monitoring_notification_channel.agent_pubsub.name]

  user_labels = {
    domain      = "serving-api-mcp"
    target_repo = "tech-report-apis"
  }

  alert_strategy {
    notification_prompts = ["OPENED"]
    auto_close           = "86400s"
  }

  conditions {
    display_name = "MCP missing_tool or refused_argument > 5 in 1h"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/mcp_server_operations_count\" resource.type=\"cloud_run_revision\" metric.label.status=monitoring.regex.full_match(\"missing_tool|refused_argument\")"
      comparison      = "COMPARISON_GT"
      threshold_value = 5
      duration        = "0s"
      aggregations {
        alignment_period     = "3600s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
      }
    }
  }

  documentation {
    mime_type = "text/markdown"
    content   = <<-EOT
      ## Scope
      External AI agents calling `https://cdn.httparchive.org/mcp` (or `/v1/mcp`) hit `missing_tool` or `refused_argument` (>5 occurrences in 1h).

      ## Agent Hydration Query
      ```sql
      SELECT
        JSON_VALUE(json_payload, '$.status') AS status,
        JSON_VALUE(json_payload, '$.tool') AS tool,
        JSON_VALUE(json_payload, '$.suggested_tool') AS suggested_tool,
        SUBSTR(JSON_VALUE(json_payload, '$.error_message'), 1, 160) AS error_message,
        COUNT(*) AS hits,
        COUNT(DISTINCT JSON_VALUE(json_payload, '$.session_id')) AS sessions
      FROM `${var.project}.logs_default._AllLogs`
      WHERE resource.type = 'cloud_run_revision'
        AND STRING(resource.labels.service_name) = 'report-api-${var.environment}'
        AND JSON_VALUE(json_payload, '$.event_name') = 'mcp.server.operation'
        AND JSON_VALUE(json_payload, '$.status') IN ('missing_tool', 'refused_argument')
        AND timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 6 HOUR)
      GROUP BY 1, 2, 3, 4
      ORDER BY hits DESC
      LIMIT 20
      ```

      ## Playbook
      - Recurring `missing_tool` for a valid capability -> propose alias or clearer tool description in `apps/report-api/mcpHandler.js` or update `HTTPArchive/httparchive-plugin` skills.
      - Recurring `refused_argument` -> clarify Zod parameter descriptions/examples (do not weaken security or cost bounds).
      - Obvious scanner/garbage tool names -> ignore or exclude; do not add aliases.
    EOT
  }

  depends_on = [google_logging_metric.mcp_server_operations_count]
}

resource "google_monitoring_alert_policy" "mcp_server_errors_warning" {
  display_name          = "[WARNING][serving-api-mcp] MCP Server Tool Errors"
  project               = var.project
  severity              = "WARNING"
  combiner              = "OR"
  enabled               = true
  notification_channels = [google_monitoring_notification_channel.agent_pubsub.name]

  user_labels = {
    domain      = "serving-api-mcp"
    target_repo = "tech-report-apis"
  }

  alert_strategy {
    notification_prompts = ["OPENED"]
    auto_close           = "86400s"
  }

  conditions {
    display_name = "MCP error_result or error_thrown > 0 in 15m"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/mcp_server_operations_count\" resource.type=\"cloud_run_revision\" metric.label.status=monitoring.regex.full_match(\"error_result|error_thrown\")"
      comparison      = "COMPARISON_GT"
      threshold_value = 0
      duration        = "0s"
      aggregations {
        alignment_period     = "900s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
      }
    }
  }

  documentation {
    mime_type = "text/markdown"
    content   = <<-EOT
      ## Scope
      MCP server tool calls returning `error_result` or throwing unhandled exceptions (`error_thrown`) in `report-api-${var.environment}`.

      ## Agent Hydration Query
      ```sql
      SELECT
        timestamp,
        JSON_VALUE(json_payload, '$.tool') AS tool,
        JSON_VALUE(json_payload, '$.status') AS status,
        JSON_VALUE(json_payload, '$.error_type') AS error_type,
        JSON_VALUE(json_payload, '$.error_message') AS error_message
      FROM `${var.project}.logs_default._AllLogs`
      WHERE resource.type = 'cloud_run_revision'
        AND STRING(resource.labels.service_name) = 'report-api-${var.environment}'
        AND JSON_VALUE(json_payload, '$.event_name') = 'mcp.server.operation'
        AND JSON_VALUE(json_payload, '$.status') IN ('error_result', 'error_thrown')
        AND timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 6 HOUR)
      ORDER BY timestamp DESC
      LIMIT 50
      ```

      ## Playbook
      - Group by `tool`, `error_type`, `error_message` and fix bugs in `apps/report-api/`.
    EOT
  }

  depends_on = [google_logging_metric.mcp_server_operations_count]
}

resource "google_logging_metric" "report_api_warnings_count" {
  name    = "report_api_warnings_count"
  project = var.project
  filter  = <<-EOF
    (
      resource.type="cloud_run_revision"
      AND resource.labels.service_name="report-api-${var.environment}"
      AND severity=WARNING
      AND -logName="projects/${var.project}/logs/run.googleapis.com%2Frequests"
      AND -jsonPayload.statusCode=(400 OR 401 OR 403 OR 404 OR 405 OR 406 OR 408 OR 413 OR 415 OR 429 OR 499)
      AND -jsonPayload.type="NodeRuntimeWarning"
    )
    OR (
      resource.type="http_load_balancer"
      AND logName="projects/${var.project}/logs/requests"
      AND resource.labels.backend_service_name="report-api"
      AND jsonPayload.statusDetails="rate_limited"
    )
  EOF

  metric_descriptor {
    metric_kind  = "DELTA"
    value_type   = "INT64"
    unit         = "1"
    display_name = "Report API Warnings & Rate-Limit Count"
  }
}

resource "google_monitoring_alert_policy" "report_api_warnings_bucket" {
  display_name          = "[WARNING][serving-api-mcp] Report API Warning & Rate-Limit Spike"
  project               = var.project
  severity              = "WARNING"
  combiner              = "OR"
  enabled               = true
  notification_channels = [google_monitoring_notification_channel.agent_pubsub.name]

  user_labels = {
    domain      = "serving-api-mcp"
    target_repo = "tech-report-apis"
  }

  alert_strategy {
    notification_prompts = ["OPENED"]
    auto_close           = "86400s"
  }

  conditions {
    display_name = "Report API app warnings > 25 in 1h"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.report_api_warnings_count.name}\" resource.type=\"cloud_run_revision\""
      comparison      = "COMPARISON_GT"
      threshold_value = 25
      duration        = "0s"
      aggregations {
        alignment_period     = "3600s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
      }
    }
  }

  conditions {
    display_name = "Cloud Armor rate_limited > 25 in 1h"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.report_api_warnings_count.name}\" resource.type=\"http_load_balancer\""
      comparison      = "COMPARISON_GT"
      threshold_value = 25
      duration        = "0s"
      aggregations {
        alignment_period     = "3600s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
      }
    }
  }

  documentation {
    mime_type = "text/markdown"
    content   = <<-EOT
      ## Scope
      Spike in `report-api-${var.environment}` application `WARNING` logs (excluding 4xx request logs and `NodeRuntimeWarning`) or Cloud Armor `rate_limited` responses (>25 in 1h).

      ## Agent Hydration Query
      ```sql
      SELECT
        COALESCE(JSON_VALUE(json_payload, '$.statusDetails'), severity) AS signal,
        http_request.request_url AS url,
        SUBSTR(COALESCE(JSON_VALUE(json_payload, '$.message'), text_payload), 1, 160) AS message,
        COUNT(*) AS hits
      FROM `${var.project}.logs_default._AllLogs`
      WHERE (
        (
          resource.type = 'cloud_run_revision'
          AND STRING(resource.labels.service_name) = 'report-api-${var.environment}'
          AND severity = 'WARNING'
          AND log_id != 'run.googleapis.com/requests'
          AND COALESCE(JSON_VALUE(json_payload, '$.type'), '') != 'NodeRuntimeWarning'
        )
        OR (
          resource.type = 'http_load_balancer'
          AND STRING(resource.labels.backend_service_name) = 'report-api'
          AND JSON_VALUE(json_payload, '$.statusDetails') = 'rate_limited'
        )
      )
      AND timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 6 HOUR)
      GROUP BY 1, 2, 3
      ORDER BY hits DESC
      LIMIT 30
      ```

      ## Playbook
      - Separate legitimate client throttling from application warnings; propose fixes in `apps/report-api/` or tune Cloud Armor / filter exclusions via PR.
    EOT
  }

  depends_on = [google_logging_metric.report_api_warnings_count]
}

resource "google_logging_metric" "pipeline_warnings_count" {
  name    = "pipeline_warnings_count"
  project = var.project
  filter  = <<-EOF
    resource.type="cloud_composer_environment"
    AND resource.labels.environment_name="${var.composer_environment_name}"
    AND severity=WARNING
    AND -textPayload:"before absl::InitializeLog()"
  EOF

  metric_descriptor {
    metric_kind  = "DELTA"
    value_type   = "INT64"
    unit         = "1"
    display_name = "Cloud Composer Pipeline Warnings Count"
  }
}

resource "google_monitoring_alert_policy" "pipeline_warnings_bucket" {
  display_name          = "[WARNING][pipeline] Cloud Composer Warning Spike"
  project               = var.project
  severity              = "WARNING"
  combiner              = "OR"
  enabled               = true
  notification_channels = [google_monitoring_notification_channel.agent_pubsub.name]

  user_labels = {
    domain      = "pipeline"
    target_repo = "dataform"
  }

  alert_strategy {
    notification_prompts = ["OPENED"]
    auto_close           = "86400s"
  }

  conditions {
    display_name = "Composer warnings > 20 in 1h"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.pipeline_warnings_count.name}\" resource.type=\"cloud_composer_environment\""
      comparison      = "COMPARISON_GT"
      threshold_value = 20
      duration        = "0s"
      aggregations {
        alignment_period     = "3600s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
      }
    }
  }

  documentation {
    mime_type = "text/markdown"
    content   = <<-EOT
      ## Scope
      Spike in `WARNING` logs from Cloud Composer (`${var.composer_environment_name}`) Airflow scheduler/workers (>20 in 1h).

      ## Agent Hydration Query
      ```sql
      SELECT
        log_name,
        SUBSTR(COALESCE(text_payload, JSON_VALUE(json_payload, '$.message')), 1, 180) AS message,
        COUNT(*) AS hits
      FROM `${var.project}.logs_default._AllLogs`
      WHERE resource.type = 'cloud_composer_environment'
        AND STRING(resource.labels.environment_name) = '${var.composer_environment_name}'
        AND severity = 'WARNING'
        AND (text_payload IS NULL OR NOT CONTAINS_SUBSTR(text_payload, 'before absl::InitializeLog()'))
        AND timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 6 HOUR)
      GROUP BY 1, 2
      ORDER BY hits DESC
      LIMIT 30
      ```

      ## Playbook
      - Identify deprecation warnings, DAG retry churn, or CDN cache invalidation warnings in `HTTPArchive/dataform` (`airflow/dags/`).
    EOT
  }

  depends_on = [google_logging_metric.pipeline_warnings_count]
}

resource "google_logging_metric" "exports_warnings_count" {
  name    = "exports_warnings_count"
  project = var.project
  filter  = <<-EOF
    (
      resource.type="cloud_run_revision"
      AND resource.labels.service_name="dataform-service"
      AND severity=WARNING
    )
    OR (
      resource.type="cloud_run_job"
      AND resource.labels.job_name="bigquery-export"
      AND severity=WARNING
    )
  EOF

  metric_descriptor {
    metric_kind  = "DELTA"
    value_type   = "INT64"
    unit         = "1"
    display_name = "Exports Services Warnings Count"
  }
}

resource "google_monitoring_alert_policy" "exports_warnings_bucket" {
  display_name          = "[WARNING][exports] Dataform Service & BigQuery Export Warning Spike"
  project               = var.project
  severity              = "WARNING"
  combiner              = "OR"
  enabled               = true
  notification_channels = [google_monitoring_notification_channel.agent_pubsub.name]

  user_labels = {
    domain      = "exports"
    target_repo = "tech-report-apis"
  }

  alert_strategy {
    notification_prompts = ["OPENED"]
    auto_close           = "86400s"
  }

  conditions {
    display_name = "dataform-service warnings > 5 in 1h"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.exports_warnings_count.name}\" resource.type=\"cloud_run_revision\""
      comparison      = "COMPARISON_GT"
      threshold_value = 5
      duration        = "0s"
      aggregations {
        alignment_period     = "3600s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
      }
    }
  }

  conditions {
    display_name = "bigquery-export warnings > 5 in 1h"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.exports_warnings_count.name}\" resource.type=\"cloud_run_job\""
      comparison      = "COMPARISON_GT"
      threshold_value = 5
      duration        = "0s"
      aggregations {
        alignment_period     = "3600s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
      }
    }
  }

  documentation {
    mime_type = "text/markdown"
    content   = <<-EOT
      ## Scope
      Spike in `WARNING` logs from `dataform-service` or `bigquery-export` (>5 in 1h).

      ## Agent Hydration Query
      ```sql
      SELECT
        resource.type,
        COALESCE(STRING(resource.labels.service_name), STRING(resource.labels.job_name)) AS workload,
        SUBSTR(COALESCE(JSON_VALUE(json_payload, '$.message'), text_payload), 1, 180) AS message,
        COUNT(*) AS hits
      FROM `${var.project}.logs_default._AllLogs`
      WHERE (
        (resource.type = 'cloud_run_revision' AND STRING(resource.labels.service_name) = 'dataform-service')
        OR (resource.type = 'cloud_run_job' AND STRING(resource.labels.job_name) = 'bigquery-export')
      )
      AND severity = 'WARNING'
      AND timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 6 HOUR)
      GROUP BY 1, 2, 3
      ORDER BY hits DESC
      LIMIT 30
      ```

      ## Playbook
      - Inspect export retries, stream backpressure, or Firestore batch warnings in `apps/dataform-service/` and `apps/bigquery-export/`.
    EOT
  }

  depends_on = [google_logging_metric.exports_warnings_count]
}
