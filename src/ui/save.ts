// A clip as two files: the sound and the numbers.
import type { ClipDetails } from '../clips/recording';
import { DOWNLOAD_URL_LIFE_MS } from '../config';

export function files(clip: ClipDetails, sound: Blob): File[] {
  const two = (n: number) => String(n).padStart(2, '0');
  const at = new Date(clip.recordedAt);
  const name =
    `voice-clip-${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}` +
    `-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
  const { id: _, recordedAt, ...numbers } = clip;
  const json = JSON.stringify({ recordedAt: at.toISOString(), ...numbers });
  return [
    new File([sound], `${name}.wav`, { type: 'audio/wav' }),
    new File([json], `${name}.json`, { type: 'application/json' }),
  ];
}

function download(file: File): void {
  const url = URL.createObjectURL(file);
  Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFE_MS);
}

/** The share sheet on touch devices that take these files, downloads elsewhere. Call inside the tap. */
export function saveFiles(clip: ClipDetails, sound: Blob): void {
  const both = files(clip, sound);
  const downloads = () => both.forEach(download);
  if (!matchMedia('(pointer: coarse)').matches || !navigator.canShare?.({ files: both })) return downloads();
  navigator.share({ files: both }).catch((error: Error) => {
    if (error.name !== 'AbortError') downloads(); // AbortError: the sheet was closed
  });
}
