import type { PersonAttributeList } from '../types';
import { RARITIES } from '../../shared/gen/generator.js';
import { TOTAL } from '../../shared/gen/rng.js';

export const exceededPercent = (rank: number): string => (((TOTAL - rank) * 100) / TOTAL).toFixed(2);

export const badge = (tier: number): string =>
  tier ? `<span class="rarity ${RARITIES[tier]!.key}">${RARITIES[tier]!.key}</span>` : '';

const radarSlope = Math.sqrt(3) / 2;
const RADAR_DIRECTIONS: [number, number][] = [
  [0, -1],
  [radarSlope, -0.5],
  [radarSlope, 0.5],
  [0, 1],
  [-radarSlope, 0.5],
  [-radarSlope, -0.5],
];
const RADAR_LABELS: [number, number][] = [
  [50, 5.5],
  [87, 31],
  [87, 69],
  [50, 94.5],
  [13, 69],
  [13, 31],
];
const RADAR_ATTRIBUTE_ORDER = [0, 1, 2, 3, 5, 4] as const;

export function radarMarkup(attributes: PersonAttributeList): string {
  const axesAttributes = RADAR_ATTRIBUTE_ORDER.map((index) => attributes[index]!);
  const peak = Math.max(...axesAttributes.map((item) => item.score));
  const full = peak > 100 ? 45 : 58;
  const reach = (score: number) =>
    score <= 100
      ? (full * Math.max(0, score)) / 100
      : full + (58 - full) * Math.min(1, (score - 100) / 80);
  const point = (axis: number, score: number): [string, string] => {
    const [x, y] = RADAR_DIRECTIONS[axis]!;
    const radius = reach(score);
    return [(120 + x * radius).toFixed(2), (80 + y * radius).toFixed(2)];
  };
  const ring = (value: number) =>
    RADAR_DIRECTIONS.map((_, i) => point(i, value).join(',')).join(' ');
  const grids = [25, 50, 75, 100]
    .map(
      (value) =>
        `<polygon class="radar-grid${value === 100 ? ' radar-limit' : ''}" points="${ring(value)}"/>`,
    )
    .join('');
  const axes = RADAR_DIRECTIONS.map((_, i) => {
    const [x, y] = point(i, Math.max(100, axesAttributes[i]!.score));
    return `<line class="radar-axis" x1="120" y1="80" x2="${x}" y2="${y}"/>`;
  }).join('');
  const vertices = axesAttributes.map(({ score }, i) => point(i, score));
  const dots = vertices
    .map(
      ([x, y], i) =>
        `<circle class="radar-dot ${RARITIES[axesAttributes[i]!.tier]!.key}" cx="${x}" cy="${y}" r="${axesAttributes[i]!.tier ? 3.4 : 2.4}"/>`,
    )
    .join('');
  const buttons = axesAttributes
    .map(({ name, score, rank, tier }, i) => {
      const [x, y] = RADAR_LABELS[i]!;
      const rarity = RARITIES[tier]!.key;
      const level = tier ? `，${rarity}级` : '';
      return `<button type="button" class="radar-label ${rarity}" data-attribute="${RADAR_ATTRIBUTE_ORDER[i]}" style="--label-x:${x}%;--label-y:${y}%" aria-label="${name}，${score} 分${level}，超越了 ${exceededPercent(rank)}% 的人类，查看排名"><span>${name}</span><span class="radar-readout"><b>${score}</b>${badge(tier)}</span></button>`;
    })
    .join('');
  return `<div class="attributes"><div class="radar" role="group" aria-label="六项属性雷达图"><svg viewBox="0 0 240 160" aria-hidden="true">${grids}${axes}<polygon class="radar-shape" points="${vertices.map((vertex) => vertex.join(',')).join(' ')}"/>${dots}</svg>${buttons}</div></div>`;
}
