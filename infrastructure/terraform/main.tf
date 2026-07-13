# PharmaEdgeFlow Terraform Configuration
# Provisions AWS resources for the central cloud platform in a cost-optimized architecture.

terraform {
  required_version = ">= 1.3.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region = var.aws_region
}

provider "aws" {
  alias  = "backup"
  region = var.aws_backup_region
}

# 1. VPC Configuration (Cost-Optimized: Single NAT Gateway or direct public routes for demo)
resource "aws_vpc" "main" {
  cidr_block           = "10.0.0.0/16"
  enable_dns_hostnames = true
  enable_dns_support   = true

  tags = {
    Name        = "pharma-edge-flow-vpc"
    Environment = var.environment
  }
}

resource "aws_internet_gateway" "gw" {
  vpc_id = aws_vpc.main.id

  tags = {
    Name = "pharma-edge-flow-igw"
  }
}

# Subnets
resource "aws_subnet" "public_a" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.1.0/24"
  availability_zone = "${var.aws_region}a"
  map_public_ip_on_launch = true

  tags = {
    Name = "pharma-edge-public-subnet-a"
  }
}

resource "aws_subnet" "public_b" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.2.0/24"
  availability_zone = "${var.aws_region}b"
  map_public_ip_on_launch = true

  tags = {
    Name = "pharma-edge-public-subnet-b"
  }
}

resource "aws_subnet" "private_a" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.3.0/24"
  availability_zone = "${var.aws_region}a"

  tags = {
    Name = "pharma-edge-private-subnet-a"
  }
}

# Route Tables
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.gw.id
  }

  tags = {
    Name = "pharma-edge-public-rt"
  }
}

resource "aws_route_table_association" "pub_a" {
  subnet_id      = aws_subnet.public_a.id
  route_table_id = aws_route_table.public.id
}

resource "aws_route_table_association" "pub_b" {
  subnet_id      = aws_subnet.public_b.id
  route_table_id = aws_route_table.public.id
}

# 2. Database Layer (Cost-Optimized db.t4g.micro PostgreSQL RDS Instance)
resource "aws_db_subnet_group" "db_subnets" {
  name       = "pharma-edge-db-subnet-group"
  subnet_ids = [aws_subnet.public_a.id, aws_subnet.public_b.id] # Public subnet group for cost-efficiency in demo, private subnets in production

  tags = {
    Name = "PharmaEdge DB Subnet Group"
  }
}

resource "aws_security_group" "db_sg" {
  name        = "pharma-edge-db-security-group"
  description = "Allows access to RDS database"
  vpc_id      = aws_vpc.main.id

  ingress {
    description = "Allow inbound connections to PostgreSQL"
    from_port   = 5432
    to_port     = 5432
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"] # In production, restrict to Lambda Security Group CIDRs only
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name = "pharma-edge-db-sg"
  }
}

resource "aws_db_instance" "central_db" {
  identifier             = "pharma-central-db"
  allocated_storage      = 20
  max_allocated_storage  = 100
  engine                 = "postgres"
  engine_version         = "15.4"
  instance_class         = "db.t4g.micro" # Free tier eligible / low cost
  db_name                = "pharma_central"
  username               = var.db_username
  password               = var.db_password
  db_subnet_group_name   = aws_db_subnet_group.db_subnets.name
  vpc_security_group_ids = [aws_security_group.db_sg.id]
  skip_final_snapshot    = true
  publicLY_accessible    = true # Publicly accessible for remote lab demo connections

  tags = {
    Name        = "pharma-central-db"
    Environment = var.environment
  }
}

# 3. Serverless Compute Layer (AWS Lambda + API Gateway)
resource "aws_iam_role" "lambda_role" {
  name = "pharma-edge-sync-lambda-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Action = "sts:AssumeRole"
        Effect = "Allow"
        Principal = {
          Service = "lambda.amazonaws.com"
        }
      }
    ]
  })
}

resource "aws_iam_role_policy_attachment" "lambda_logs" {
  role       = aws_iam_role.lambda_role.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# Create zip file placeholder for Lambda code deployment
data "archive_file" "lambda_zip" {
  type        = "zip"
  output_path = "${path.module}/files/lambda.zip"
  
  # Reference our cloud-backend handler code
  source_file = "${path.module}/../../cloud-backend/src/sync-handler/index.js"
}

resource "aws_lambda_function" "sync_lambda" {
  filename         = data.archive_file.lambda_zip.output_path
  source_code_hash = data.archive_file.lambda_zip.output_base64sha256
  function_name    = "pharma-edge-sync-handler"
  role             = aws_iam_role.lambda_role.arn
  handler          = "index.handler"
  runtime          = "nodejs20.x"
  timeout          = 15

  environment {
    variables = {
      DATABASE_URL = "postgres://${var.db_username}:${var.db_password}@${aws_db_instance.central_db.endpoint}/pharma_central"
      ENVIRONMENT  = var.environment
    }
  }

  tags = {
    Name = "pharma-edge-sync-lambda"
  }
}

# 4. API Gateway Configuration
resource "aws_apigatewayv2_api" "http_api" {
  name          = "pharma-edge-flow-api"
  protocol_type = "HTTP"
  cors_configuration {
    allow_origins = ["*"]
    allow_methods = ["POST", "OPTIONS"]
    allow_headers = ["content-type", "x-amz-date", "authorization", "x-api-key"]
  }
}

resource "aws_apigatewayv2_integration" "lambda_integration" {
  api_id           = aws_apigatewayv2_api.http_api.id
  integration_type = "AWS_PROXY"

  connection_type      = "INTERNET"
  description          = "Sync endpoint lambda integration"
  integration_method   = "POST"
  integration_uri      = aws_lambda_function.sync_lambda.arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "sync_route" {
  api_id    = aws_apigatewayv2_api.http_api.id
  route_key = "POST /api/cloud/sync"
  target    = "integrations/${aws_apigatewayv2_integration.lambda_integration.id}"
}

resource "aws_apigatewayv2_stage" "api_stage" {
  api_id      = aws_apigatewayv2_api.http_api.id
  name        = "$default"
  auto_deploy = true
}

# Give API Gateway permissions to invoke Lambda
resource "aws_lambda_permission" "apigw_lambda" {
  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.sync_lambda.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http_api.execution_arn}/*/*/api/cloud/sync"
}

# 5. Monitoring Host EC2 Instance (Prometheus & Grafana dashboard server)
resource "aws_security_group" "monitoring_sg" {
  name        = "pharma-monitoring-security-group"
  description = "Allows access to monitoring web portals"
  vpc_id      = aws_vpc.main.id

  ingress {
    description = "Allow Prometheus web UI port"
    from_port   = 9090
    to_port     = 9090
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    description = "Allow Grafana dashboard port"
    from_port   = 3000
    to_port     = 3000
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    description = "Allow SSH management"
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name = "pharma-monitoring-sg"
  }
}

resource "aws_instance" "monitoring_server" {
  ami           = var.ec2_ami
  instance_type = "t3.micro"
  subnet_id     = aws_subnet.public_a.id
  vpc_security_group_ids = [aws_security_group.monitoring_sg.id]

  user_data = <<-EOF
              #!/bin/bash
              sudo apt-get update -y
              sudo apt-get install -y docker.io docker-compose
              sudo systemctl start docker
              sudo systemctl enable docker
              EOF

  tags = {
    Name = "pharma-edge-monitoring-server"
  }
}

# ==============================================================================
# MULTI-REGION HIGH AVAILABILITY & DISASTER RECOVERY (DR) INFRASTRUCTURE
# ==============================================================================
# Provides active-passive disaster recovery failover in a secondary AWS region.

# 1. Secondary VPC Configuration
resource "aws_vpc" "backup_vpc" {
  provider             = aws.backup
  cidr_block           = "10.1.0.0/16"
  enable_dns_hostnames = true
  enable_dns_support   = true

  tags = {
    Name        = "pharma-edge-flow-vpc-backup"
    Environment = var.environment
  }
}

resource "aws_internet_gateway" "backup_gw" {
  provider = aws.backup
  vpc_id   = aws_vpc.backup_vpc.id

  tags = {
    Name = "pharma-edge-flow-igw-backup"
  }
}

# Subnets in Backup Region
resource "aws_subnet" "backup_public_a" {
  provider          = aws.backup
  vpc_id            = aws_vpc.backup_vpc.id
  cidr_block        = "10.1.1.0/24"
  availability_zone = "${var.aws_backup_region}a"
  map_public_ip_on_launch = true

  tags = {
    Name = "pharma-edge-public-subnet-a-backup"
  }
}

resource "aws_subnet" "backup_public_b" {
  provider          = aws.backup
  vpc_id            = aws_vpc.backup_vpc.id
  cidr_block        = "10.1.2.0/24"
  availability_zone = "${var.aws_backup_region}b"
  map_public_ip_on_launch = true

  tags = {
    Name = "pharma-edge-public-subnet-b-backup"
  }
}

resource "aws_route_table" "backup_public" {
  provider = aws.backup
  vpc_id   = aws_vpc.backup_vpc.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.backup_gw.id
  }

  tags = {
    Name = "pharma-edge-public-rt-backup"
  }
}

resource "aws_route_table_association" "backup_pub_a" {
  provider       = aws.backup
  subnet_id      = aws_subnet.backup_public_a.id
  route_table_id = aws_route_table.backup_public.id
}

resource "aws_route_table_association" "backup_pub_b" {
  provider       = aws.backup
  subnet_id      = aws_subnet.backup_public_b.id
  route_table_id = aws_route_table.backup_public.id
}

# 2. Database Replica in Backup Region (Disaster Recovery Database Layer)
resource "aws_db_subnet_group" "backup_db_subnets" {
  provider   = aws.backup
  name       = "pharma-edge-db-subnet-group-backup"
  subnet_ids = [aws_subnet.backup_public_a.id, aws_subnet.backup_public_b.id]

  tags = {
    Name = "PharmaEdge DB Subnet Group Backup"
  }
}

resource "aws_security_group" "backup_db_sg" {
  provider    = aws.backup
  name        = "pharma-edge-db-security-group-backup"
  description = "Allows access to RDS database replica"
  vpc_id      = aws_vpc.backup_vpc.id

  ingress {
    description = "Allow inbound connections to PostgreSQL replica"
    from_port   = 5432
    to_port     = 5432
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name = "pharma-edge-db-sg-backup"
  }
}

# RDS Read Replica
resource "aws_db_instance" "central_db_replica" {
  provider               = aws.backup
  identifier             = "pharma-central-db-replica"
  replicate_source_db    = aws_db_instance.central_db.arn
  instance_class         = "db.t4g.micro"
  db_subnet_group_name   = aws_db_subnet_group.backup_db_subnets.name
  vpc_security_group_ids = [aws_security_group.backup_db_sg.id]
  skip_final_snapshot    = true
  publicly_accessible    = true

  tags = {
    Name        = "pharma-central-db-replica"
    Environment = var.environment
  }
}

# 3. Serverless Compute Layer (Secondary AWS Lambda + API Gateway for Failover)
resource "aws_lambda_function" "sync_lambda_backup" {
  provider         = aws.backup
  filename         = data.archive_file.lambda_zip.output_path
  source_code_hash = data.archive_file.lambda_zip.output_base64sha256
  function_name    = "pharma-edge-sync-handler-backup"
  role             = aws_iam_role.lambda_role.arn
  handler          = "index.handler"
  runtime          = "nodejs20.x"
  timeout          = 15

  environment {
    variables = {
      DATABASE_URL = "postgres://${var.db_username}:${var.db_password}@${aws_db_instance.central_db_replica.endpoint}/pharma_central"
      ENVIRONMENT  = var.environment
    }
  }

  tags = {
    Name = "pharma-edge-sync-lambda-backup"
  }
}

resource "aws_apigatewayv2_api" "http_api_backup" {
  provider      = aws.backup
  name          = "pharma-edge-flow-api-backup"
  protocol_type = "HTTP"
  cors_configuration {
    allow_origins = ["*"]
    allow_methods = ["POST", "OPTIONS"]
    allow_headers = ["content-type", "x-amz-date", "authorization", "x-api-key"]
  }
}

resource "aws_apigatewayv2_integration" "lambda_integration_backup" {
  provider         = aws.backup
  api_id           = aws_apigatewayv2_api.http_api_backup.id
  integration_type = "AWS_PROXY"

  connection_type      = "INTERNET"
  description          = "Backup sync endpoint lambda integration"
  integration_method   = "POST"
  integration_uri      = aws_lambda_function.sync_lambda_backup.arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "sync_route_backup" {
  provider  = aws.backup
  api_id    = aws_apigatewayv2_api.http_api_backup.id
  route_key = "POST /api/cloud/sync"
  target    = "integrations/${aws_apigatewayv2_integration.lambda_integration_backup.id}"
}

resource "aws_apigatewayv2_stage" "api_stage_backup" {
  provider    = aws.backup
  api_id      = aws_apigatewayv2_api.http_api_backup.id
  name        = "$default"
  auto_deploy = true
}

resource "aws_lambda_permission" "apigw_lambda_backup" {
  provider      = aws.backup
  statement_id  = "AllowExecutionFromAPIGatewayBackup"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.sync_lambda_backup.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http_api_backup.execution_arn}/*/*/api/cloud/sync"
}

