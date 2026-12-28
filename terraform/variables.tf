variable "project" {
  description = "The project name"
  type        = string
  default     = "httparchive"
}

variable "region" {
  type    = string
  default = "us-central1"
}

variable "environment" {
  description = "The environment name"
  type        = string
  default     = "prod"
}

variable "project_database" {
  type        = string
  description = "The database name"
  default     = "tech-report-api-"
}

variable "service_account_email" {
  type        = string
  description = "Service account who can invoke the endpoint and is admin of the DB. This is required!"
  default     = "cloud-function@httparchive.iam.gserviceaccount.com"
}

variable "function_identity" {
  default = "cloud-function@httparchive.iam.gserviceaccount.com"
  type    = string
}
