// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WithMessages } from './with-messages';

/** hls.js は大きい（圧縮後 約 180KB）ので、それで再生するときにだけ読む */
const hls = {
  read: 0,
  supported: true,
  sources: [] as string[],
  destroyed: 0,
  arrives: Promise.resolve(),
};

/** hls.js の代わり。読んだ回数を数え、arrives が済むまで届かない */
async function fakeHls() {
  hls.read += 1;
  await hls.arrives;
  return {
    default: class {
      static isSupported = () => hls.supported;
      static Events = { MANIFEST_PARSED: 'parsed', ERROR: 'error' };
      on() {}
      loadSource(src: string) {
        hls.sources.push(src);
      }
      attachMedia() {}
      destroy() {
        hls.destroyed += 1;
      }
    },
  };
}

const playWhep = vi.hoisted(() => vi.fn());
vi.mock('@/lib/whep', () => ({ playWhep }));
vi.mock('@/app/[channelId]/actions', () => ({
  channelPublishingAction: vi.fn(),
  viewingCapAction: vi.fn(),
}));

const SRC = 'http://hls.test/ch/index.m3u8';
let root: Root;

async function open(latencyMode: 'hls' | 'low') {
  const { Player } = await import('@/components/player');
  await act(async () =>
    root.render(
      createElement(
        WithMessages,
        null,
        createElement(Player, {
          channelId: 'ch',
          latencyMode,
          hlsUrl: 'http://hls.test',
          webrtcUrl: 'http://webrtc.test',
          lastLiveAt: null,
        }),
      ),
    ),
  );
}

beforeEach(() => {
  vi.resetModules();
  // 読み込み直すたびに数え直す（vi.mock だと、2つ目のテストからは前に読んだものが返る）
  vi.doMock('hls.js', fakeHls);
  Object.assign(hls, {
    read: 0,
    supported: true,
    sources: [],
    destroyed: 0,
    arrives: Promise.resolve(),
  });
  playWhep.mockResolvedValue({ stop: () => undefined });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  document.body.replaceChildren(container);
  root = createRoot(container);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('hls.js を読むとき', () => {
  it('低遅延（WebRTC）の配信では読まない', async () => {
    await open('low');
    expect(playWhep).toHaveBeenCalledOnce();
    expect(hls.read).toBe(0);
    await act(async () => root.unmount());
  });

  it('HLS の配信では読んで再生し、離れたら片付ける', async () => {
    await open('hls');
    await vi.waitFor(() => expect(hls.sources).toEqual([SRC]));
    await act(async () => root.unmount());
    expect(hls.destroyed).toBe(1);
  });

  it('hls.js の使えないブラウザ（古い iPhone）では、そのまま再生させる', async () => {
    hls.supported = false;
    await open('hls');
    await vi.waitFor(() => expect(document.querySelector('video')?.getAttribute('src')).toBe(SRC));
    expect(hls.sources).toEqual([]);
    await act(async () => root.unmount());
  });

  it('読んでいる間に画面を離れたら、つながない', async () => {
    let arrive = () => {};
    hls.arrives = new Promise((resolve) => (arrive = resolve));
    await open('hls');
    await vi.waitFor(() => expect(hls.read).toBe(1));
    await act(async () => root.unmount());
    arrive();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(hls.sources).toEqual([]);
  });
});
