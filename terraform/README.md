# CI/CD Terraform Deployment

This directory manages **only** the container builds and Cloud Run v2 Services/Job deployed by `.github/workflows/deployment.yaml` (`report-api-prod`, `dataform-service`, and `bigquery-export`).

Shared GCP platform resources (Cloud Load Balancer + Cloud Armor, Artifact Registry, BigQuery reservations/tables/export routine, Analytics Hub, Dataform, Cloud Composer, IAM, Cloud Monitoring, and Masthead Agent) are managed in the private `HTTPArchive/infra` repository (`terraform/gcp/`).

## Triggering Data Exports (`dataform-service`)

`dataform-service` is an internal IAM-authenticated Cloud Run v2 Service invoked by BigQuery remote function `reports.run_export_job`.

Request body example:

```json
{
  "calls": [[{
    "destination": "gs://httparchive-reports/tech-report-2024",
    "config": {
      "format": "PARQUET",
      "compression": "SNAPPY"
    },
    "query": "SELECT * FROM httparchive.reports.tech_report_categories WHERE _TABLE_SUFFIX = '2024_01_01'"
  }]]
}
```

Local test request:

```bash
curl -X POST http://localhost:8080/ \
  -H "Content-Type: application/json" \
  -d '{
  "calls": [[{
    "destination": "gs://httparchive-reports/tech-report-2024",
    "config": {
      "format": "PARQUET",
      "compression": "SNAPPY"
    },
    "query": "SELECT * FROM httparchive.reports.tech_report_categories WHERE _TABLE_SUFFIX = '2024_01_01'"
  }]]
}'
```

## Cloud Run Job for Exporting Data (`bigquery-export`)

Input parameter:
- `EXPORT_CONFIG` — JSON string with the export configuration.

Example values:

```plaintext
{"dataform_trigger":"report_cwv_tech_complete","name":"technologies","type":"dict"}
{"dataform_trigger":"report_cwv_tech_complete","date":"2024-11-01","name":"page_weight","type":"report"}
{"dataform_trigger":"report_complete","name":"bytesTotal","type":"timeseries"}
{"dataform_trigger":"report_complete","date":"2024-11-01","name":"bytesTotal","type":"histogram"}
```

## Local Development

```bash
# dataform-service (from apps/dataform-service/)
npm run start_dev

# bigquery-export (from apps/bigquery-export/)
npm run start_dev
```

## Deployment

From the repository root:

```bash
make tf_plan
make tf_apply
```
