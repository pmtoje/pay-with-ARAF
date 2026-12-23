/**
 * Document texts that customers accept. Versioned and stored immutably in `document_versions` the first time they are
 * used, so an acceptance can always be tied to the exact words shown. The wording is PROPOSED and must be approved by
 * Legal and Compliance before production (see PRODUCTION_READINESS.md); changing text requires a new version string.
 */
export const DOCUMENTS = {
  REGISTRATION_TERMS: {
    version: '2026-12.2',
    text: 'By using a Pay with ARAF account, I agree to the applicable Pay with ARAF Terms and Conditions and acknowledge the Privacy Notice.',
  },
  PRIVACY_NOTICE: {
    version: '2026-12.2',
    text: 'The Alternative Bank will process my personal information to operate my Pay with ARAF account and to assess and administer financing requests, as described in the Privacy Notice.',
  },
  APPLICATION_DECLARATION: {
    version: '2026-12.1',
    text: 'I confirm that the information provided is accurate and that I wish to submit this financing application to The Alternative Bank through ARAF. I understand that the financing request remains subject to the Bank’s approval and applicable contractual requirements.',
  },
} as const;
export type DocumentType = keyof typeof DOCUMENTS;

/** The documents a Pay with ARAF account holder must have accepted, in the versions currently in force. */
export const PORTAL_TERMS_DOCUMENTS = ['REGISTRATION_TERMS', 'PRIVACY_NOTICE'] as const;

/**
 * Whether this account still has to accept the current Terms and Privacy Notice. An account created through Dear &
 * Daily sign-in starts with none accepted; a new version of either text asks again.
 */
export function portalTermsStatus(account: { termsAcceptedAt: Date | null; termsVersion: string | null; privacyAcceptedAt: Date | null; privacyVersion: string | null }) {
  const required =
    !account.termsAcceptedAt || account.termsVersion !== DOCUMENTS.REGISTRATION_TERMS.version ||
    !account.privacyAcceptedAt || account.privacyVersion !== DOCUMENTS.PRIVACY_NOTICE.version;
  return {
    required,
    terms: { version: DOCUMENTS.REGISTRATION_TERMS.version, text: DOCUMENTS.REGISTRATION_TERMS.text },
    privacy: { version: DOCUMENTS.PRIVACY_NOTICE.version, text: DOCUMENTS.PRIVACY_NOTICE.text },
  };
}

