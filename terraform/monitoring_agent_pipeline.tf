# ------------------------------------------------------------------------------
# Agent Incident Ledger: Log Analytics Link + Pub/Sub -> BigQuery Sink
# ------------------------------------------------------------------------------

resource "google_logging_linked_dataset" "logs_default" {
  link_id     = "logs_default"
  bucket      = "_Default"
  location    = "global"
  parent      = "projects/${var.project}"
  description = "BigQuery linked dataset for _Default Cloud Logging bucket (used by agent alert hydration queries)"
}

resource "google_bigquery_dataset" "ops_monitoring" {
  dataset_id    = "ops_monitoring"
  project       = var.project
  location      = "US"
  friendly_name = "Ops Monitoring Incident Ledger"
  description   = "Cloud Monitoring alert incidents streamed via Pub/Sub for scheduled agent triage, self-healing, and self-improvement."
}

resource "google_bigquery_table" "alert_incidents" {
  dataset_id          = google_bigquery_dataset.ops_monitoring.dataset_id
  table_id            = "alert_incidents"
  project             = var.project
  deletion_protection = false

  time_partitioning {
    type          = "DAY"
    field         = "publish_time"
    expiration_ms = 15552000000 # 180 days
  }

  schema = jsonencode([
    {
      name = "subscription_name"
      type = "STRING"
      mode = "REQUIRED"
    },
    {
      name = "message_id"
      type = "STRING"
      mode = "REQUIRED"
    },
    {
      name = "publish_time"
      type = "TIMESTAMP"
      mode = "REQUIRED"
    },
    {
      name        = "data"
      type        = "STRING"
      mode        = "NULLABLE"
      description = "Raw Cloud Monitoring JSON v1.2 incident payload"
    },
    {
      name        = "attributes"
      type        = "STRING"
      mode        = "NULLABLE"
      description = "JSON-encoded Pub/Sub message attributes"
    }
  ])
}

resource "google_bigquery_table" "alert_incidents_parsed" {
  dataset_id          = google_bigquery_dataset.ops_monitoring.dataset_id
  table_id            = "alert_incidents_parsed"
  project             = var.project
  deletion_protection = false

  view {
    use_legacy_sql = false
    query          = <<-SQL
      -- Note: Log-based and OPENED-only policies only emit state = 'open' rows (ended_at remains NULL),
      -- whereas report_api_slo_burn_rate and bigquery_slot_usage emit both OPENED and CLOSED.
      WITH raw_events AS (
        SELECT
          publish_time,
          message_id,
          SAFE.PARSE_JSON(data) AS payload
        FROM `${var.project}.${google_bigquery_dataset.ops_monitoring.dataset_id}.${google_bigquery_table.alert_incidents.table_id}`
      ),
      parsed AS (
        SELECT
          publish_time,
          message_id,
          JSON_VALUE(payload, '$.incident.incident_id') AS incident_id,
          JSON_VALUE(payload, '$.incident.state') AS state,
          JSON_VALUE(payload, '$.incident.policy_name') AS policy_name,
          JSON_VALUE(payload, '$.incident.condition_name') AS condition_name,
          COALESCE(NULLIF(NULLIF(JSON_VALUE(payload, '$.incident.severity'), ''), 'NO_SEVERITY'), 'INFO') AS severity,
          JSON_VALUE(payload, '$.incident.summary') AS summary,
          TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(payload, '$.incident.started_at') AS INT64)) AS started_at,
          TIMESTAMP_SECONDS(SAFE_CAST(JSON_VALUE(payload, '$.incident.ended_at') AS INT64)) AS ended_at,
          JSON_VALUE(payload, '$.incident.resource.type') AS resource_type,
          JSON_VALUE(payload, '$.incident.policy_user_labels.domain') AS domain,
          JSON_VALUE(payload, '$.incident.policy_user_labels.target_repo') AS target_repo,
          JSON_VALUE(payload, '$.incident.documentation.content') AS documentation,
          payload AS raw_incident
        FROM raw_events
      )
      SELECT
        publish_time,
        message_id,
        incident_id,
        state,
        policy_name,
        condition_name,
        severity,
        summary,
        started_at,
        ended_at,
        resource_type,
        domain,
        target_repo,
        documentation,
        raw_incident
      FROM parsed
    SQL
  }

  depends_on = [google_bigquery_table.alert_incidents]
}

resource "google_pubsub_topic" "monitoring_incidents" {
  name                       = "monitoring-incidents"
  project                    = var.project
  message_retention_duration = "604800s" # 7 days
}

resource "google_monitoring_notification_channel" "agent_pubsub" {
  project      = var.project
  display_name = "Agent Incident Ledger (Pub/Sub)"
  type         = "pubsub"

  labels = {
    topic = google_pubsub_topic.monitoring_incidents.id
  }
}

resource "google_pubsub_topic_iam_member" "monitoring_notification_publisher" {
  project = var.project
  topic   = google_pubsub_topic.monitoring_incidents.id
  role    = "roles/pubsub.publisher"
  member  = "serviceAccount:service-${var.project_number}@gcp-sa-monitoring-notification.iam.gserviceaccount.com"

  depends_on = [google_monitoring_notification_channel.agent_pubsub]
}

resource "google_bigquery_dataset_iam_member" "pubsub_ops_monitoring_editor" {
  dataset_id = google_bigquery_dataset.ops_monitoring.dataset_id
  project    = var.project
  role       = "roles/bigquery.dataEditor"
  member     = "serviceAccount:service-${var.project_number}@gcp-sa-pubsub.iam.gserviceaccount.com"
}

resource "google_bigquery_dataset_iam_member" "pubsub_ops_monitoring_metadata_viewer" {
  dataset_id = google_bigquery_dataset.ops_monitoring.dataset_id
  project    = var.project
  role       = "roles/bigquery.metadataViewer"
  member     = "serviceAccount:service-${var.project_number}@gcp-sa-pubsub.iam.gserviceaccount.com"
}

resource "google_pubsub_subscription" "monitoring_incidents_bq" {
  name    = "monitoring-incidents-to-bq"
  project = var.project
  topic   = google_pubsub_topic.monitoring_incidents.id

  bigquery_config {
    table          = "${var.project}.${google_bigquery_dataset.ops_monitoring.dataset_id}.${google_bigquery_table.alert_incidents.table_id}"
    write_metadata = true
  }

  expiration_policy {
    ttl = "" # Never expire
  }

  depends_on = [
    google_bigquery_dataset_iam_member.pubsub_ops_monitoring_editor,
    google_bigquery_dataset_iam_member.pubsub_ops_monitoring_metadata_viewer,
  ]
}
