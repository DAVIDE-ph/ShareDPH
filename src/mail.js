import nodemailer from 'nodemailer';
import { setting } from './settings.js';

export const mailEnabled = () => setting('smtp.enabled') && !!setting('smtp.host');

export async function sendMail(to, subject, message) {
  const port = setting('smtp.port');
  const user = setting('smtp.username');
  const transport = nodemailer.createTransport({
    host: setting('smtp.host'),
    port,
    secure: port === 465,
    auth: user ? { user, pass: setting('smtp.password') } : undefined,
    tls: { rejectUnauthorized: !setting('smtp.allowUnauthorizedCertificates') },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
  await transport.sendMail({
    from: { name: setting('general.appName'), address: setting('smtp.email') },
    to,
    subject,
    text: message,
  });
}

// id: shareRecipients | reverseShare | resetPassword | invite
export function sendTemplate(id, to, vars) {
  const message = setting(`email.${id}Message`).replace(/\{(\w+)\}/g, (all, k) => (k in vars ? vars[k] : all));
  return sendMail(to, setting(`email.${id}Subject`), message);
}
