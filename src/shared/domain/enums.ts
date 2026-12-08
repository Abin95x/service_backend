// Domain enums. Values match the database enums exactly.

export const AU_STATES = ['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'] as const;
export type AustralianState = (typeof AU_STATES)[number];

/** Default IANA timezone per state, used for display. */
export const STATE_TIMEZONES: Record<AustralianState, string> = {
  NSW: 'Australia/Sydney',
  VIC: 'Australia/Melbourne',
  QLD: 'Australia/Brisbane',
  WA: 'Australia/Perth',
  SA: 'Australia/Adelaide',
  TAS: 'Australia/Hobart',
  ACT: 'Australia/Sydney',
  NT: 'Australia/Darwin',
};

export type UserStatus = 'ACTIVE' | 'SUSPENDED' | 'DELETED';
export type ProviderApplicationStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type ProviderStatus = 'ACTIVE' | 'SUSPENDED';
export type ApplicationDocumentType = 'ID_DOCUMENT' | 'LICENCE' | 'INSURANCE';
export const JOB_STATUSES = ['OPEN', 'ASSIGNED', 'COMPLETED', 'CANCELLED', 'EXPIRED'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export type JobRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'AUTO_REJECTED' | 'WITHDRAWN';
export type ChatRoomStatus = 'OPEN' | 'CLOSED';
export type MessageType = 'TEXT' | 'IMAGE' | 'LOCATION' | 'SYSTEM';
export const REPORT_REASONS = [
  'SPAM',
  'HARASSMENT',
  'SCAM_OR_FRAUD',
  'INAPPROPRIATE_CONTENT',
  'NO_SHOW',
  'UNSAFE_BEHAVIOUR',
  'OTHER',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const REPORT_STATUSES = ['OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];
export type NotificationType =
  | 'PROVIDER_APPLICATION_APPROVED'
  | 'PROVIDER_APPLICATION_REJECTED'
  | 'JOB_REQUEST_RECEIVED'
  | 'JOB_REQUEST_APPROVED'
  | 'JOB_REQUEST_REJECTED'
  | 'CHAT_MESSAGE'
  | 'CHAT_CLOSED'
  | 'JOB_COMPLETED'
  | 'JOB_CANCELLED'
  | 'JOB_EXPIRING_SOON'
  | 'JOB_EXPIRED'
  | 'REVIEW_RECEIVED'
  | 'PAYMENT_UPDATED'
  | 'PAYMENT_CONFIRMED';
export type PaymentMethod = 'MANUAL';
export type PaymentStatus = 'PENDING' | 'PAID' | 'CANCELLED';
export type DevicePlatform = 'IOS' | 'ANDROID';
export const LEGAL_DOCUMENT_TYPES = ['TERMS_OF_SERVICE', 'PRIVACY_POLICY'] as const;
export type LegalDocumentType = (typeof LEGAL_DOCUMENT_TYPES)[number];
export const ADMIN_ROLES = ['SUPER_ADMIN', 'ADMIN', 'MODERATOR'] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];
export const INCIDENT_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type SecurityIncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];
export const INCIDENT_STATUSES = ['DETECTED', 'INVESTIGATING', 'CONTAINED', 'NOTIFIED', 'CLOSED'] as const;
export type SecurityIncidentStatus = (typeof INCIDENT_STATUSES)[number];
