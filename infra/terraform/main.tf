# ⚠️ UNVALIDATED TEMPLATE — no cloud account was available when this was written. Run `terraform validate`
# and `terraform plan` against your own account before applying. Target: DigitalOcean (Singapore, the
# closest region to Cambodia) + Cloudflare R2 for media. Swap providers as needed.
terraform {
  required_version = ">= 1.6"
  required_providers {
    digitalocean = { source = "digitalocean/digitalocean", version = "~> 2.40" }
    cloudflare   = { source = "cloudflare/cloudflare", version = "~> 4.40" }
  }
  backend "s3" {} # configure with -backend-config (state bucket); never commit credentials
}

variable "env" { type = string } # staging | production
variable "region" {
  type    = string
  default = "sgp1"
}
variable "cloudflare_account_id" { type = string }
variable "image_repository" { type = string } # e.g. org/khmer-video-agent-os/kvaos-web (GHCR)
variable "image_tag" { type = string }        # git SHA

provider "digitalocean" {} # DIGITALOCEAN_TOKEN from the environment
provider "cloudflare" {}   # CLOUDFLARE_API_TOKEN from the environment

resource "digitalocean_database_cluster" "pg" {
  name       = "kvaos-${var.env}-pg"
  engine     = "pg"
  version    = "16"
  size       = var.env == "production" ? "db-s-2vcpu-4gb" : "db-s-1vcpu-1gb"
  region     = var.region
  node_count = var.env == "production" ? 2 : 1
}

resource "cloudflare_r2_bucket" "media" {
  account_id = var.cloudflare_account_id
  name       = "kvaos-${var.env}-media"
  location   = "APAC"
}

resource "digitalocean_app" "web" {
  spec {
    name   = "kvaos-${var.env}"
    region = var.region
    service {
      name               = "web"
      instance_size_slug = var.env == "production" ? "professional-m" : "basic-s"
      instance_count     = var.env == "production" ? 2 : 1
      http_port          = 3000
      image {
        registry_type = "GHCR"
        repository    = var.image_repository
        tag           = var.image_tag
      }
      health_check { http_path = "/api/health" }
      env {
        key   = "DATABASE_URL"
        value = digitalocean_database_cluster.pg.uri
        type  = "SECRET"
      }
      env {
        key   = "S3_BUCKET"
        value = cloudflare_r2_bucket.media.name
      }
      # Other secrets (KVAOS_SESSION_SECRET, KVAOS_MASTER_KEY, STRIPE_*, SENTRY_DSN, RESEND_API_KEY, S3 keys,
      # METRICS_TOKEN) are set in the DigitalOcean dashboard or with `doctl apps update`, never in this file.
    }
  }
}

resource "digitalocean_database_firewall" "pg" {
  cluster_id = digitalocean_database_cluster.pg.id
  rule {
    type  = "app"
    value = digitalocean_app.web.id
  }
}

output "app_url" { value = digitalocean_app.web.live_url }
