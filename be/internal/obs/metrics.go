// Package obs sets up Prometheus metrics and OpenTelemetry tracing.
package obs

import (
	"strconv"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"
)

// Metrics keeps the metric names/labels of the former prometheus-fastapi-instrumentator
// (http_requests_total, http_request_duration_seconds; status grouped as "2xx"), so
// existing Grafana panels keep working.
type Metrics struct {
	Registry *prometheus.Registry
	requests *prometheus.CounterVec
	duration *prometheus.HistogramVec
	finished *prometheus.CounterVec
}

func NewMetrics() *Metrics {
	reg := prometheus.NewRegistry()
	reg.MustRegister(collectors.NewGoCollector(), collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}))
	m := &Metrics{
		Registry: reg,
		requests: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "http_requests_total",
			Help: "Total number of requests by method, status and handler.",
		}, []string{"method", "status", "handler"}),
		duration: prometheus.NewHistogramVec(prometheus.HistogramOpts{
			Name:    "http_request_duration_seconds",
			Help:    "Latency of requests by method and handler.",
			Buckets: []float64{0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60},
		}, []string{"method", "handler"}),
		finished: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "naeb_publish_finished_total",
			Help: "Schedules that reached a final status, by status.",
		}, []string{"status"}),
	}
	reg.MustRegister(m.requests, m.duration, m.finished)
	return m
}

// ObserveHTTP records one finished request.
func (m *Metrics) ObserveHTTP(method, handler string, status int, d time.Duration) {
	m.requests.WithLabelValues(method, statusGroup(status), handler).Inc()
	m.duration.WithLabelValues(method, handler).Observe(d.Seconds())
}

// PublishFinished counts a schedule reaching a final status.
func (m *Metrics) PublishFinished(status string) { m.finished.WithLabelValues(status).Inc() }

func statusGroup(status int) string {
	if status < 100 || status > 599 {
		return strconv.Itoa(status)
	}
	return strconv.Itoa(status/100) + "xx"
}
