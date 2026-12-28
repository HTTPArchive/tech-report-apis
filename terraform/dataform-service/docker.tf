terraform {
  required_providers {
    docker = {
      source = "kreuzwerker/docker"
    }
  }
}

# Calculate hash of source files using git (respects .gitignore)
data "external" "source_hash" {
  program = [
    "bash",
    "-c",
    "cd ${var.source_directory} && echo '{\"hash\":\"'$(git ls-files -s -- apps/dataform-service packages/shared package.json package-lock.json turbo.json | sha1sum | cut -c1-8)'\"}'"
  ]
}

resource "docker_registry_image" "registry_image" {
  name          = "${var.region}-docker.pkg.dev/${var.project}/${var.artifact_registry_repository_name}/${var.function_name}:${data.external.source_hash.result.hash}"
  keep_remotely = true # don't delete the image from the registry on destroy/replace

  triggers = {
    source_hash = data.external.source_hash.result.hash
  }

  build {
    context    = var.source_directory
    dockerfile = "apps/dataform-service/Dockerfile"
    platform   = "linux/amd64"
  }
}
