'use client';

export { default as Hls } from 'hls.js';

/**
 * 何も描かない。hls.js（圧縮後 約 180KB）を HLS の配信のときだけ読むための入れ物（src/components/player.tsx）。
 * next/dynamic で置くと、サーバーの返す HTML に先読みの印が付き、画面が動き出す前から読み始める
 */
export default function HlsEngine() {
  return null;
}
