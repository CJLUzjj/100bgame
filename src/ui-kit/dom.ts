import { RARITIES } from '../../shared/gen/generator.js';
import { calendar } from '../../shared/gen/rng.js';
import type { PersonSnapshot } from '../types';

export function escHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function formatAge(months: number): string {
  if (months < 12) return months + '个月';
  const years = Math.floor(months / 12);
  return years + '岁' + (months % 12 ? months % 12 + '个月' : '');
}

export function formatRemaining(months: number): string {
  if (months < 12) return `<strong>${months}</strong>个月`;
  return `<strong>${Math.floor(months / 12)}</strong>年${months % 12 ? (months % 12) + '个月' : ''}`;
}

export function birthLabel(p: PersonSnapshot): string {
  const hist = p.historical;
  if (!hist) return calendar(p.birth);
  return (
    calendar(p.birth) +
    (hist.birthDetail ? hist.birthDetail + '月' + (hist.birthDay ? hist.birthDay + '日' : '') : '')
  );
}

export function cardGrade({ tier, score }: { tier: number; score: number }, key = ''): string {
  const grade = RARITIES[tier]!.key;
  return `<button type="button" class="rarity card-grade ${grade}" data-score-rank="${key}" aria-label="${grade} ${score}，查看卡片排名">${grade}<strong>${score}</strong></button>`;
}

export function serial(p: PersonSnapshot): string {
  return `<span class="serial">NO. ${String(p.id).padStart(11, '0')}</span>`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

export async function savePicture(canvas: HTMLCanvasElement, filename: string): Promise<void> {
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
  if (!blob) return;
  const file = new File([blob], filename, { type: 'image/png' });
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  if (nav.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
