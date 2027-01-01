export interface PendingRegistrationInput {
  name: string;
  domain: string;
  timezone: string;
  verificationToken: string;
  dashboardAccessTokenHash: string;
  recoveryKeyHash: string;
}

export interface PendingRegistration {
  id: string;
  name: string;
  domain: string;
  timezone: string;
  verificationToken: string;
  createdAt: string;
  expiresAt: string;
}

export interface PendingRegistrationDatabaseRow {
  id: string;
  name: string;
  domain: string;
  timezone: string;
  verification_token: string;
  created_at: Date;
  expires_at: Date;
}

export interface VerifiedWebsite {
  id: string;
  domain: string;
}
