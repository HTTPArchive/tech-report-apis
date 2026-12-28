terraform {
  required_version = ">=1.11.0"

  backend "gcs" {
    bucket = "tfstate-httparchive"
    prefix = "tech-report-apis/prod"
  }

  required_providers {
    docker = {
      source  = "kreuzwerker/docker"
      version = ">=4.2.0"
    }
    google = {
      source  = "hashicorp/google"
      version = "~> 8.8.1"
    }
    external = {
      source  = "hashicorp/external"
      version = ">=2.3.5"
    }
  }
}

provider "google" {
  project = var.project
  region  = var.region
}

data "google_client_config" "default" {}

provider "docker" {
  registry_auth {
    address  = "${var.region}-docker.pkg.dev"
    username = "oauth2accesstoken"
    password = data.google_client_config.default.access_token
  }
}

# Managed in HTTPArchive/infra/terraform/gcp
data "google_artifact_registry_repository" "report_api" {
  project       = var.project
  location      = var.region
  repository_id = "report-api"
}

module "endpoints" {
  source           = "./run-service"
  project          = var.project
  environment      = var.environment
  source_directory = "../"
  source_hash_paths = [
    "apps/report-api",
    "packages/shared",
    "package.json",
    "package-lock.json",
    "turbo.json",
  ]
  dockerfile            = "apps/report-api/Dockerfile"
  service_name          = "report-api"
  service_account_email = var.service_account_email
  region                = var.region
  min_instances         = 1
  ingress_settings      = "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER"
  timeout               = "3600s"

  artifact_registry_repository_uri = data.google_artifact_registry_repository.report_api.registry_uri

  environment_variables = {
    "PROJECT"  = var.project
    "DATABASE" = "${var.project_database}prod"
  }
}

module "bigquery_export" {
  source                            = "./bigquery-export"
  project                           = var.project
  region                            = var.region
  function_identity                 = var.function_identity
  function_name                     = "bigquery-export"
  source_directory                  = "${path.module}/../"
  artifact_registry_repository_name = data.google_artifact_registry_repository.report_api.repository_id
}

module "dataform_service" {
  source                            = "./dataform-service"
  project                           = var.project
  region                            = var.region
  function_identity                 = var.function_identity
  function_name                     = "dataform-service"
  source_directory                  = "${path.module}/../"
  artifact_registry_repository_name = data.google_artifact_registry_repository.report_api.repository_id
}
