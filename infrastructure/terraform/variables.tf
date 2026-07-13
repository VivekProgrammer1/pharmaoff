variable "aws_region" {
  type        = string
  description = "Target AWS deployment region"
  default     = "us-east-1"
}

variable "aws_backup_region" {
  type        = string
  description = "Secondary backup AWS region for active-passive disaster recovery failover"
  default     = "us-west-2"
}

variable "environment" {
  type        = string
  description = "Deployment environment lifecycle name"
  default     = "dev"
}

variable "db_username" {
  type        = string
  description = "Administrative database user login"
  default     = "pharma_admin"
}

variable "db_password" {
  type        = string
  description = "Administrative database access password"
  default     = "SecurePharmaPass123!"
  sensitive   = true
}

variable "ec2_ami" {
  type        = string
  description = "Base AMI to launch monitoring instance (Ubuntu 22.04 LTS us-east-1)"
  default     = "ami-0fc5d10063c4e4511" # Standard Ubuntu LTS
}
