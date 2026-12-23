import nodemailer, { type Transporter } from 'nodemailer';
import { ProviderError, type CallContext, type NotificationProvider } from '../interfaces';

export interface SmtpEmailProviderOptions {
  host: string;
  /** 587 (STARTTLS, default) or 465 (TLS from the start). */
  port: number;
  user: string;
  pass: string;
  /** A sender the SMTP service has verified, e.g. `Pay with ARAF <no-reply@example.com>`. */
  from: string;
  /** For tests only: a ready transport instead of a network connection. */
  transport?: Transporter;
}

/**
 * Real email delivery over standard SMTP (for example Brevo: smtp-relay.brevo.com:587, login email + SMTP key).
 * SMS is deliberately unsupported: the notification router sends EMAIL here and keeps SMS on its fallback.
 * The password never appears in errors or logs.
 */
export class SmtpEmailProvider implements NotificationProvider {
  readonly name = 'SMTP (email)';
  private readonly transport: Transporter;

  constructor(private readonly options: SmtpEmailProviderOptions) {
    this.transport =
      options.transport ??
      nodemailer.createTransport({
        host: options.host,
        port: options.port,
        secure: options.port === 465,
        requireTLS: options.port !== 465, // never send credentials or mail in clear text
        auth: { user: options.user, pass: options.pass },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
      });
  }

  async send(
    input: { channel: 'EMAIL' | 'SMS'; destination: string; subject: string; body: string; applicationReference?: string },
    _ctx: CallContext,
  ): Promise<{ providerRef: string }> {
    if (input.channel !== 'EMAIL') throw new ProviderError('SMTP', 'REJECTED', 'SMTP delivers email only');
    try {
      const info = await this.transport.sendMail({ from: this.options.from, to: input.destination, subject: input.subject, text: input.body });
      if (info.rejected?.length) throw new ProviderError('SMTP', 'REJECTED', 'the mail server refused the recipient');
      return { providerRef: String(info.messageId ?? 'smtp') };
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      const code = (e as { responseCode?: number; code?: string }).responseCode;
      if (code === 535 || (e as { code?: string }).code === 'EAUTH') throw new ProviderError('SMTP', 'AUTHENTICATION_FAILED');
      if (code && code >= 500) throw new ProviderError('SMTP', 'REJECTED', `SMTP ${code}`);
      throw new ProviderError('SMTP', 'UNAVAILABLE', 'could not reach the mail server');
    }
  }
}
