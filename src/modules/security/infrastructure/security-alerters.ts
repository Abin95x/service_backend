import { Logger } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { SecurityAlert, SecurityAlerter } from '../application/security-alerter.port';

export class EmailSecurityAlerter extends SecurityAlerter {
  private readonly transport;

  constructor(
    private readonly from: string,
    appPassword: string,
    private readonly to: string[],
  ) {
    super();
    this.transport = nodemailer.createTransport({ service: 'gmail', auth: { user: from, pass: appPassword } });
  }

  async alert(a: SecurityAlert) {
    await this.transport.sendMail({
      from: this.from,
      to: this.to,
      subject: `[Security incident ${a.severity}] ${a.type}`,
      text: [
        `Incident: ${a.incidentId}`,
        `Severity: ${a.severity}`,
        `Type: ${a.type}`,
        `Detected: ${a.detectedAt.toISOString()}`,
        '',
        a.summary,
        '',
        'Assess whether this is an eligible data breach under the NDB scheme (within 30 days).',
      ].join('\n'),
    });
  }
}

export class WebhookSecurityAlerter extends SecurityAlerter {
  constructor(private readonly url: string) {
    super();
  }

  async alert(a: SecurityAlert) {
    await fetch(this.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: `[Security incident ${a.severity}] ${a.type}: ${a.summary} (${a.incidentId})`, ...a }),
      signal: AbortSignal.timeout(5000),
    });
  }
}

export class CompositeSecurityAlerter extends SecurityAlerter {
  private readonly logger = new Logger('SecurityAlerter');

  constructor(private readonly alerters: SecurityAlerter[]) {
    super();
    if (alerters.length === 0) {
      this.logger.warn('No security alert channel configured (SECURITY_ALERT_EMAILS or SECURITY_ALERT_WEBHOOK_URL).');
    }
  }

  async alert(a: SecurityAlert) {
    const results = await Promise.allSettled(this.alerters.map((x) => x.alert(a)));
    for (const r of results) if (r.status === 'rejected') this.logger.error(`Alert channel failed: ${r.reason}`);
  }
}
