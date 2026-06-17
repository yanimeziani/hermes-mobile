/** Relative time formatting for session/job timestamps (seconds or ms). */
export function relativeTime(ts?: number | null): string {
  if (!ts) return '';
  const ms = ts < 1e12 ? ts * 1000 : ts;
  const diff = Date.now() - ms;
  const s = Math.round(diff / 1000);
  if (s < 45) return 'now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}d`;
  const w = Math.round(d / 7);
  if (w < 5) return `${w}w`;
  const mo = Math.round(d / 30);
  if (mo < 12) return `${mo}mo`;
  return `${Math.round(d / 365)}y`;
}

export function sourceMeta(source?: string | null): { label: string; icon: string } {
  switch (source) {
    case 'telegram':
      return { label: 'Telegram', icon: 'paperplane.fill' };
    case 'discord':
      return { label: 'Discord', icon: 'message.fill' };
    case 'slack':
      return { label: 'Slack', icon: 'number' };
    case 'whatsapp':
      return { label: 'WhatsApp', icon: 'phone.fill' };
    case 'signal':
      return { label: 'Signal', icon: 'wave.3.right' };
    case 'cron':
      return { label: 'Scheduled', icon: 'clock.fill' };
    case 'cli':
      return { label: 'CLI', icon: 'terminal.fill' };
    case 'mobile':
      return { label: 'Hermes', icon: 'iphone' };
    case 'api':
      return { label: 'API', icon: 'network' };
    default:
      return { label: source || 'Session', icon: 'bubble.left' };
  }
}
