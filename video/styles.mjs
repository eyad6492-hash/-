// Visual styles for the promo video. Request fields follow https://docs.dev.runwayml.com/api.md
// Rates are credits per second without audio (1 credit = $0.01). Check /guides/pricing before changing a model.
const wide = { '16:9': '1920:1080', '9:16': '1080:1920' };
const hd = { '16:9': '1280:720', '9:16': '720:1280' };

export const STYLES = {
  draft: {
    label: 'مسودة رخيصة لتجربة الفكرة', model: 'grok_imagine_1_5_lite', rate: 3, imageFee: 1,
    ratios: hd, durations: range(1, 15), suffix: '',
    imageKeepsRatio: true, // this model takes no ratio when it starts from an image
  },
  cinematic: {
    label: 'مشهد سينمائي', model: 'kling3.0_pro', rate: 12, imageFee: 0,
    ratios: wide, durations: range(3, 15), extra: { audio: false }, imageKeepsRatio: true,
    suffix: 'Cinematic film look, shallow depth of field, soft volumetric light, slow controlled camera move, rich color grade.',
  },
  realistic: {
    label: 'لقطة واقعية', model: 'veo3.1_fast', rate: 10, imageFee: 0,
    ratios: wide, durations: [4, 6, 8], extra: { audio: false },
    suffix: 'Photorealistic live-action footage, natural light, true-to-life skin and materials, subtle handheld camera.',
  },
  motion: {
    label: 'خلفية موشن جرافيك (بدون نصوص)', model: 'gen4.5', rate: 12, imageFee: 0,
    ratios: hd, durations: range(2, 10),
    suffix: 'Abstract motion graphics, clean geometric shapes, smooth easing, uncluttered space in the center.',
  },
};

function range(a, b) { return Array.from({ length: b - a + 1 }, (_, i) => a + i); }

/** Validates a shot and returns { style, body, credits }. The image is attached by the caller. */
export function planShot(shot) {
  const style = STYLES[shot.style];
  if (!style) throw new Error(`${shot.id}: unknown style "${shot.style}" (${Object.keys(STYLES).join(', ')})`);
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(shot.id || '')) throw new Error(`invalid shot id "${shot.id}"`);
  if (!style.durations.includes(shot.duration)) {
    throw new Error(`${shot.id}: duration must be one of ${style.durations.join(', ')} for ${shot.style}`);
  }
  const ratio = style.ratios[shot.aspect || '16:9'];
  if (!ratio) throw new Error(`${shot.id}: aspect must be 16:9 or 9:16`);
  if (!shot.prompt?.trim()) throw new Error(`${shot.id}: prompt is empty`);
  const promptText = [shot.prompt.trim(), style.suffix].filter(Boolean).join(' ');
  if (promptText.length > 1000) throw new Error(`${shot.id}: prompt is ${promptText.length} characters, the limit is 1000`);

  const body = { model: style.model, promptText, duration: shot.duration, ...style.extra };
  if (!(shot.image && style.imageKeepsRatio)) body.ratio = ratio;
  return { style, body, credits: Math.ceil(style.rate * shot.duration + (shot.image ? style.imageFee : 0)) };
}
