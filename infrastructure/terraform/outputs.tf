output "vpc_id" {
  value       = aws_vpc.main.id
  description = "Assigned ID of the generated VPC"
}

output "database_endpoint" {
  value       = aws_db_instance.central_db.endpoint
  description = "PostgreSQL DB connection server and port"
}

output "api_gateway_url" {
  value       = aws_apigatewayv2_stage.api_stage.invoke_url
  description = "Trigger URL to reach the cloud sync API endpoint"
}

output "monitoring_server_ip" {
  value       = aws_instance.monitoring_server.public_ip
  description = "Public IP address of the Prometheus & Grafana dashboard host"
}

output "backup_database_endpoint" {
  value       = aws_db_instance.central_db_replica.endpoint
  description = "PostgreSQL Replica DB connection server in backup region"
}

output "backup_api_gateway_url" {
  value       = aws_apigatewayv2_stage.api_stage_backup.invoke_url
  description = "Trigger URL to reach the backup cloud sync API endpoint"
}

