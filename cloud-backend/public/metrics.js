const API_BASE = 'http://localhost:5001/api/cloud';

// State & Telemetry Store
let syncLogs = [];
let throughputChartObj = null;
let statusChartObj = null;

// DOM elements
const totalEventsEl = document.getElementById('total-events');
const failureRateEl = document.getElementById('failure-rate');
const avgLatencyEl = document.getElementById('avg-latency');
const maxLatencyEl = document.getElementById('max-latency');
const rawMetricsBody = document.getElementById('raw-metrics-body');
const refreshBtn = document.getElementById('refresh-metrics-btn');

document.addEventListener('DOMContentLoaded', () => {
  initCharts();
  fetchMetricsData();
  
  // Poll data every 3 seconds for real-time visualization
  setInterval(fetchMetricsData, 3000);
  
  refreshBtn.addEventListener('click', fetchMetricsData);
});

// Initial Chart config
function initCharts() {
  const ctxThroughput = document.getElementById('throughput-chart').getContext('2d');
  const ctxStatus = document.getElementById('status-chart').getContext('2d');

  throughputChartObj = new Chart(ctxThroughput, {
    type: 'line',
    data: {
      labels: [],
      datasets: [
        {
          label: 'Latency (ms)',
          yAxisID: 'y-latency',
          borderColor: '#a855f7',
          backgroundColor: 'rgba(168, 85, 247, 0.1)',
          borderWidth: 2,
          data: [],
          tension: 0.3,
          fill: true
        },
        {
          label: 'Batch Size (Ops)',
          yAxisID: 'y-ops',
          borderColor: '#06b6d4',
          backgroundColor: 'rgba(6, 182, 212, 0.1)',
          borderWidth: 2,
          data: [],
          tension: 0.3,
          fill: true
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: '#94a3b8', font: { family: 'Outfit' } } }
      },
      scales: {
        x: {
          grid: { color: 'rgba(255, 255, 255, 0.04)' },
          ticks: { color: '#94a3b8', font: { family: 'Outfit' } }
        },
        'y-latency': {
          type: 'linear',
          position: 'left',
          grid: { color: 'rgba(255, 255, 255, 0.04)' },
          ticks: { color: '#a855f7', font: { family: 'Outfit' } },
          title: { display: true, text: 'Latency (ms)', color: '#a855f7' }
        },
        'y-ops': {
          type: 'linear',
          position: 'right',
          grid: { drawOnChartArea: false }, // avoid double grid lines
          ticks: { color: '#06b6d4', font: { family: 'Outfit' } },
          title: { display: true, text: 'Batch Size (Operations)', color: '#06b6d4' }
        }
      }
    }
  });

  statusChartObj = new Chart(ctxStatus, {
    type: 'doughnut',
    data: {
      labels: ['Success', 'Failure'],
      datasets: [{
        data: [0, 0],
        backgroundColor: ['#10b981', '#ef4444'],
        borderColor: 'rgba(8, 7, 16, 0.8)',
        borderWidth: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { 
          position: 'bottom',
          labels: { color: '#94a3b8', font: { family: 'Outfit' } } 
        }
      }
    }
  });
}

// Fetch Metrics from central DB logs
async function fetchMetricsData() {
  try {
    const res = await fetch(`${API_BASE}/data`);
    if (!res.ok) throw new Error("Failed to contact cloud API");
    const data = await res.json();
    
    syncLogs = data.sync_logs || [];
    
    calculateAndRenderStats();
    updateCharts();
    renderLogsTable();
  } catch (err) {
    console.error("Dashboard Poll Metrics Error:", err);
  }
}

// Calculate counters & averages
function calculateAndRenderStats() {
  const total = syncLogs.length;
  totalEventsEl.textContent = total;

  if (total === 0) {
    failureRateEl.textContent = '0%';
    avgLatencyEl.textContent = '-';
    maxLatencyEl.textContent = '-';
    return;
  }

  const failures = syncLogs.filter(log => !log.success).length;
  const failPercent = ((failures / total) * 100).toFixed(1);
  failureRateEl.textContent = `${failPercent}%`;

  // Filter valid latency records
  const validLatencyLogs = syncLogs.filter(log => log.processing_time_ms !== undefined);
  if (validLatencyLogs.length > 0) {
    const totalLatency = validLatencyLogs.reduce((sum, log) => sum + log.processing_time_ms, 0);
    const avg = Math.round(totalLatency / validLatencyLogs.length);
    const max = Math.max(...validLatencyLogs.map(log => log.processing_time_ms));

    avgLatencyEl.textContent = `${avg} ms`;
    maxLatencyEl.textContent = `${max} ms`;
  } else {
    avgLatencyEl.textContent = '-';
    maxLatencyEl.textContent = '-';
  }
}

// Update charts datasets
function updateCharts() {
  if (syncLogs.length === 0) return;

  // Process data for charts (slice last 15 sync events in chronological order)
  const chartData = [...syncLogs].slice(0, 15).reverse();
  
  const labels = chartData.map(log => new Date(log.timestamp).toLocaleTimeString());
  const latencies = chartData.map(log => log.processing_time_ms || 0);
  const batchSizes = chartData.map(log => log.batch_size || 0);

  // 1. Update Throughput/Latency Chart
  throughputChartObj.data.labels = labels;
  throughputChartObj.data.datasets[0].data = latencies;
  throughputChartObj.data.datasets[1].data = batchSizes;
  throughputChartObj.data.update();

  // 2. Update Status Chart
  const successCount = syncLogs.filter(log => log.success).length;
  const failureCount = syncLogs.filter(log => !log.success).length;
  statusChartObj.data.datasets[0].data = [successCount, failureCount];
  statusChartObj.data.update();
}

// Log rows mapping
function renderLogsTable() {
  rawMetricsBody.innerHTML = '';
  
  if (syncLogs.length === 0) {
    rawMetricsBody.innerHTML = '<tr><td colspan="6" class="loading">No events recorded. Generate orders and sync!</td></tr>';
    return;
  }

  syncLogs.forEach(log => {
    const time = new Date(log.timestamp);
    const formattedTime = `${time.toLocaleDateString()} ${time.toLocaleTimeString()}`;
    const latencyVal = log.processing_time_ms !== undefined ? `${log.processing_time_ms} ms` : 'N/A';
    
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>${log.id}</strong></td>
      <td>${log.warehouse_id}</td>
      <td>${log.batch_size} ops</td>
      <td>
        <span class="${log.success ? 'status-ok' : 'status-critical'}">
          ${log.success ? 'Success' : 'Failed'}
        </span>
      </td>
      <td>${latencyVal}</td>
      <td>${formattedTime}</td>
    `;
    rawMetricsBody.appendChild(tr);
  });
}
