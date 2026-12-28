# Tech Report APIs & Pipelines Monorepo

Welcome to the **Tech Report APIs & Pipelines** monorepo. This central repository (powered by [Turborepo](https://turbo.build/)) handles both the HTTP Archive dataset processing pipelines and the public reporting API endpoints.

---

## Repository Structure

This workspace is organized into separate applications (`apps/`) and reusable packages (`packages/`):

```
tech-report-apis/
├── apps/
│   ├── report-api/          # REST and MCP Reporting API for CrUX, Lighthouse, and CWV metrics
│   ├── dataform-service/    # Cloud Run service for BigQuery dataset exports to Cloud Storage
│   └── bigquery-export/     # Cloud Run Job for exporting aggregated dataset results from BigQuery
├── packages/
│   ├── shared/              # Common utility functions, database connectors, and logging modules
│   ├── eslint-config/       # Unified ESLint configurations
│   └── jest-config/         # Shared Jest configuration defaults
├── terraform/               # Production IaC (Infrastructure-as-Code) Terraform configurations
└── .github/                 # Workflows for linting, testing, and automated deployment
```

---

## Architecture

This monorepo contains the three Cloud Run workloads deployed by `.github/workflows/deployment.yaml`:

| Workload | Type | Role | Data Backends |
| --- | --- | --- | --- |
| `apps/report-api` | Cloud Run v2 Service (`report-api-prod`) | Public REST + MCP API behind `https://cdn.httparchive.org` | Firestore (`tech-report-api-prod` / `tech-report-apis-prod`), BigQuery (`crawl` dataset, `/cwv-distribution` only), Cloud Storage (static assets) |
| `apps/dataform-service` | Cloud Run v2 Service (`dataform-service`) | Internal IAM-authenticated export trigger invoked by BigQuery remote function `reports.run_export_job` | BigQuery → Cloud Storage (CSV/JSON) |
| `apps/bigquery-export` | Cloud Run v2 Job (`bigquery-export`) | Batch exporter for aggregated report metrics | BigQuery → Firestore |

For Dataform batch transformation models, development workspaces, and Apache Airflow DAG definitions, refer to **[`HTTPArchive/dataform`](https://github.com/HTTPArchive/dataform)**.

---

## Monorepo Development Setup

### Prerequisites
* **Node.js**: 24+
* **Package Manager**: npm

### Installation
Install dependencies globally for the workspace to link internal packages (like `@httparchive/shared`):
```bash
npm install
```

### Global Commands (Turborepo)
Run tasks across all applications and workspaces concurrently:

* **Build all workspaces**:
  ```bash
  npx turbo run build
  ```
* **Lint the whole codebase**:
  ```bash
  npx turbo run lint
  ```
* **Run all unit tests**:
  ```bash
  npx turbo run test
  ```

---

## Applications & Infrastructure Documentation

Refer to component documentation for detailed service configurations:
* [Report API (REST/MCP Endpoints)](./apps/report-api/README.md)
* [Dataform Service (GCS Export)](./terraform/README.md#trigger-data-exports)
* [BigQuery Export (Cloud Run Job Setup)](./terraform/README.md#cloud-run-job-for-exporting-data)
* [Terraform Infrastructure-as-Code Configuration](./terraform/README.md)
