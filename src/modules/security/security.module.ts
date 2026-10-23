import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../../shared/config/app-config';
import { BreachResponseService } from './application/breach-response.service';
import { SecurityIncidentRepository } from './domain/security-incident.repository';
import { PrismaSecurityIncidentRepository } from './infrastructure/prisma-security-incident.repository';
import { SecurityAlerter } from './application/security-alerter.port';
import { CompositeSecurityAlerter, EmailSecurityAlerter, WebhookSecurityAlerter } from './infrastructure/security-alerters';

@Global()
@Module({
  providers: [
    BreachResponseService,
    { provide: SecurityIncidentRepository, useClass: PrismaSecurityIncidentRepository },
    {
      provide: SecurityAlerter,
      inject: [APP_CONFIG],
      useFactory: (c: AppConfig) => {
        const list: SecurityAlerter[] = [];
        if (c.EMAIL_USER && c.EMAIL_APP_PASSWORD && c.SECURITY_ALERT_EMAILS.length) {
          list.push(new EmailSecurityAlerter(c.EMAIL_USER, c.EMAIL_APP_PASSWORD, c.SECURITY_ALERT_EMAILS));
        }
        if (c.SECURITY_ALERT_WEBHOOK_URL) list.push(new WebhookSecurityAlerter(c.SECURITY_ALERT_WEBHOOK_URL));
        return new CompositeSecurityAlerter(list);
      },
    },
  ],
  exports: [BreachResponseService, SecurityIncidentRepository],
})
export class SecurityModule {}
