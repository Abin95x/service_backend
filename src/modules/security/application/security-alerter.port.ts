export interface SecurityAlert {
  incidentId: string;
  severity: string;
  type: string;
  summary: string;
  detectedAt: Date;
}

/** Port: notifies the response team (email, webhook, …). */
export abstract class SecurityAlerter {
  abstract alert(alert: SecurityAlert): Promise<void>;
}
