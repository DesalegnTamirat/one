import { Injectable } from '@nestjs/common';

interface MetricBucket {
  count: number;
  durationMsSum: number;
}

@Injectable()
export class MetricsService {
  private readonly counters = new Map<string, MetricBucket>();

  recordHttpRequest(method: string, path: string, statusCode: number, durationMs: number): void {
    const normalizedPath = path.split('?')[0] || '/';
    const key = `${method}|${normalizedPath}|${statusCode}`;
    const existing = this.counters.get(key) ?? { count: 0, durationMsSum: 0 };
    existing.count += 1;
    existing.durationMsSum += durationMs;
    this.counters.set(key, existing);
  }

  renderPrometheus(): string {
    const lines: string[] = [
      '# HELP flowdesk_process_uptime_seconds Process uptime in seconds',
      '# TYPE flowdesk_process_uptime_seconds gauge',
      `flowdesk_process_uptime_seconds ${Math.floor(process.uptime())}`,
      '# HELP flowdesk_http_requests_total Total HTTP requests processed',
      '# TYPE flowdesk_http_requests_total counter',
    ];

    for (const [key, bucket] of this.counters.entries()) {
      const [method, path, status] = key.split('|');
      lines.push(
        `flowdesk_http_requests_total{method="${method}",path="${path}",status="${status}"} ${bucket.count}`,
      );
    }

    lines.push(
      '# HELP flowdesk_http_request_duration_ms_sum Cumulative HTTP request duration in ms',
      '# TYPE flowdesk_http_request_duration_ms_sum counter',
    );
    for (const [key, bucket] of this.counters.entries()) {
      const [method, path, status] = key.split('|');
      lines.push(
        `flowdesk_http_request_duration_ms_sum{method="${method}",path="${path}",status="${status}"} ${bucket.durationMsSum.toFixed(2)}`,
      );
    }

    return `${lines.join('\n')}\n`;
  }
}
