import { Injectable, Logger } from '@nestjs/common';
import { NewIncident, SecurityIncidentRepository } from '../domain/security-incident.repository';
import { SecurityAlerter } from './security-alerter.port';

/**
 * Data breach response hook (Notifiable Data Breaches scheme).
 * Call `report()` wherever a possible breach is detected. It records the
 * incident, logs it, and alerts the response team (MEDIUM and above).
 * It never throws.
 *
 * A suspected eligible breach must be assessed within 30 days;
 * `assessedAt` and `notifiedAt` on the incident track that.
 */
@Injectable()
export class BreachResponseService {
  private readonly logger = new Logger('SecurityIncident');

  constructor(
    private readonly incidents: SecurityIncidentRepository,
    private readonly alerter: SecurityAlerter,
  ) {}

  async report(input: NewIncident): Promise<string | null> {
    this.logger.error(`[${input.severity}] ${input.type}: ${input.summary}`);
    try {
      const incident = await this.incidents.createDetached(input);
      if (input.severity !== 'LOW') {
        await this.alerter.alert({
          incidentId: incident.id,
          severity: input.severity,
          type: input.type,
          summary: input.summary,
          detectedAt: incident.detectedAt,
        });
      }
      return incident.id;
    } catch (err) {
      this.logger.error('Failed to record/alert security incident', (err as Error).stack);
      return null;
    }
  }
}
