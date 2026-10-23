import type { SecurityIncidentSeverity, SecurityIncidentStatus } from '../../../shared/domain/enums';

export interface SecurityIncident {
  id: string;
  type: string;
  severity: SecurityIncidentSeverity;
  status: SecurityIncidentStatus;
  summary: string;
  details: unknown;
  affectedUserCount: number | null;
  detectedAt: Date;
  assessedAt: Date | null;
  notifiedAt: Date | null;
  closedAt: Date | null;
}

export interface NewIncident {
  type: string;
  severity: SecurityIncidentSeverity;
  summary: string;
  details?: Record<string, unknown>;
  affectedUserCount?: number;
}

export interface IncidentUpdate {
  status?: SecurityIncidentStatus;
  severity?: SecurityIncidentSeverity;
  summary?: string;
  affectedUserCount?: number | null;
  assessedAt?: Date;
  notifiedAt?: Date;
  closedAt?: Date;
}

export abstract class SecurityIncidentRepository {
  /** Must persist outside any active transaction. */
  abstract createDetached(input: NewIncident): Promise<SecurityIncident>;
  abstract findById(id: string): Promise<SecurityIncident | null>;
  abstract list(filter: { status?: SecurityIncidentStatus }, skip: number, take: number): Promise<[SecurityIncident[], number]>;
  abstract update(id: string, data: IncidentUpdate): Promise<SecurityIncident>;
}
