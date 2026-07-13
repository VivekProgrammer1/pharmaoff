-- PharmaEdgeFlow Central Database Schema (PostgreSQL / RDS Cloud Database)
-- Represents the global repository of inventory and orders synced across all regional warehouses.

-- 1. Central Inventory Table
CREATE TABLE IF NOT EXISTS central_inventory (
    sku VARCHAR(50) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    stock_level INT NOT NULL DEFAULT 0,
    min_safety_stock INT NOT NULL DEFAULT 50,
    last_updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 2. Warehouse Nodes Registry
CREATE TABLE IF NOT EXISTS warehouse_nodes (
    node_id VARCHAR(50) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    location VARCHAR(255) NOT NULL,
    status VARCHAR(50) NOT NULL DEFAULT 'active', -- active, offline, maintenance
    last_ping_at TIMESTAMP WITH TIME ZONE
);

-- 3. Warehouse Stock Allocations (Sub-inventory)
CREATE TABLE IF NOT EXISTS edge_inventory (
    node_id VARCHAR(50) REFERENCES warehouse_nodes(node_id) ON DELETE CASCADE,
    sku VARCHAR(50) REFERENCES central_inventory(sku) ON DELETE CASCADE,
    stock_level INT NOT NULL DEFAULT 0,
    last_synced_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (node_id, sku)
);

-- 4. Global Orders Table (Ingested from Edge Warehouses)
CREATE TABLE IF NOT EXISTS global_orders (
    order_id VARCHAR(50) PRIMARY KEY,
    node_id VARCHAR(50) REFERENCES warehouse_nodes(node_id),
    customer_name VARCHAR(255) NOT NULL,
    items JSONB NOT NULL, -- Array of drug IDs and quantities
    status VARCHAR(50) NOT NULL DEFAULT 'synced', -- synced, processed, shipped, cancelled
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    synced_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 5. Sync Event Audit Log
CREATE TABLE IF NOT EXISTS sync_audit_log (
    id SERIAL PRIMARY KEY,
    node_id VARCHAR(50) NOT NULL,
    batch_size INT NOT NULL,
    success BOOLEAN NOT NULL,
    error_message TEXT,
    processed_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 6. Initial Seed Data for Cloud Inventory
INSERT INTO central_inventory (sku, name, stock_level, min_safety_stock) VALUES
('MED-001', 'Paracetamol 500mg', 5000, 1000) ON CONFLICT (sku) DO NOTHING;
INSERT INTO central_inventory (sku, name, stock_level, min_safety_stock) VALUES
('MED-002', 'Amoxicillin 250mg', 3000, 500) ON CONFLICT (sku) DO NOTHING;
INSERT INTO central_inventory (sku, name, stock_level, min_safety_stock) VALUES
('MED-003', 'Metformin 500mg', 10000, 2000) ON CONFLICT (sku) DO NOTHING;
INSERT INTO central_inventory (sku, name, stock_level, min_safety_stock) VALUES
('MED-004', 'Atorvastatin 10mg', 2000, 500) ON CONFLICT (sku) DO NOTHING;
INSERT INTO central_inventory (sku, name, stock_level, min_safety_stock) VALUES
('MED-005', 'Ibuprofen 400mg', 1500, 400) ON CONFLICT (sku) DO NOTHING;

-- Seed Edge Warehouse Registry
INSERT INTO warehouse_nodes (node_id, name, location, status, last_ping_at) VALUES
('EDGE-WAREHOUSE-01', 'Warehouse Bihar - Tier 3', 'Muzaffarpur, BR', 'active', CURRENT_TIMESTAMP) ON CONFLICT (node_id) DO NOTHING;
INSERT INTO warehouse_nodes (node_id, name, location, status, last_ping_at) VALUES
('EDGE-WAREHOUSE-02', 'Warehouse MP - Tier 2', 'Dewas, MP', 'active', CURRENT_TIMESTAMP) ON CONFLICT (node_id) DO NOTHING;
