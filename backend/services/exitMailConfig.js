export const base = () => (process.env.BACKEND_URL || process.env.API_PUBLIC_URL || '').replace(/\/$/, '');
export function tutorMailEnabled() {
  const env = process.env;
  if (env.EXIT_TUTOR_EMAIL !== 'true' || !env.SMTP_USER || !env.SMTP_PASSWORD) return false;
  try {
    const url = new URL(base());
    return (
      url.protocol === 'https:' &&
      url.pathname === '/' &&
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}
