import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 画面が DB・配信サーバー・中継を読むとき、互いに関係のない読み取りを順に待っていないか。
 * どの読み取りも同じ時間かかることにして、画面が組み上がるまでに何回分待ったか（段数）を数える
 */

type Read = (...args: unknown[]) => Promise<unknown>;
const { read, calls, READ_MS } = vi.hoisted(() => {
  const READ_MS = 100;
  const calls: string[] = [];
  return {
    calls,
    READ_MS,
    read:
      (name: string, value: unknown): Read =>
      () => {
        calls.push(name);
        return new Promise((resolve) => setTimeout(() => resolve(value), READ_MS));
      },
  };
});

const state = vi.hoisted(() => ({
  userId: 'viewer' as string | null,
  ownChannel: null as string | null,
  live: true,
}));

vi.mock('@/env', () => ({ env: { NEXT_PUBLIC_COMMENT_RELAY_URL: 'ws://localhost:1' } }));
vi.mock('next/server', () => ({ connection: () => Promise.resolve() }));
vi.mock('next/navigation', () => ({ notFound: vi.fn(), redirect: vi.fn() }));
vi.mock('next-intl/server', () => ({ getTranslations: () => Promise.resolve(() => '') }));
vi.mock('@/lib/session', () => ({
  // 5分は署名付きのクッキーで済むので、段に数えない
  currentUserId: () => Promise.resolve(state.userId),
}));
vi.mock('@/lib/channels', () => ({
  channelByHandle: read('channelByHandle', { id: 'ch', handle: 'neko' }),
  channelById: read('channelById', null),
  channelOf: (...args: unknown[]) =>
    read('channelOf', state.ownChannel ? { id: state.ownChannel } : null)(...args),
}));
vi.mock('@/lib/follows', () => ({
  isFollowing: read('isFollowing', true),
  followerCount: read('followerCount', 3),
  followedOnTop: (_: string, channelIds: string[]) =>
    channelIds.length === 0 ? Promise.resolve(new Set()) : read('followedOnTop', new Set(['ch']))(),
}));
vi.mock('@/lib/comment-reports', () => ({
  reportedCommentIdsOf: read('reportedCommentIdsOf', ['c1']),
}));
vi.mock('@/lib/reports', () => ({ hasReported: read('hasReported', true) }));
vi.mock('@/lib/profiles', () => ({ displayNameOf: read('displayNameOf', '見る人') }));
vi.mock('@/lib/transfer', () => ({ viewingCapReached: read('viewingCapReached', false) }));
vi.mock('@/lib/viewers', () => ({ viewerCounts: read('viewerCounts', new Map()) }));
vi.mock('@/lib/live', () => {
  const stream = { channelId: 'ch', startedAt: new Date(0) };
  return {
    liveStream: (...args: unknown[]) => read('liveStream', state.live ? stream : null)(...args),
    liveChannels: (...args: unknown[]) => read('liveChannels', state.live ? [stream] : [])(...args),
  };
});
// 画面の部品は見ない。渡されたものだけを見る
vi.mock('@/components/comments', () => ({ Comments: 'comments' }));
vi.mock('@/components/player', () => ({ Player: 'player', PlayerMessage: 'message' }));
vi.mock('@/components/follow-button', () => ({ FollowButton: 'follow-button' }));
vi.mock('@/components/report-button', () => ({ ReportButton: 'report-button' }));
vi.mock('@/components/share-button', () => ({ ShareButton: 'share-button' }));
vi.mock('@/components/viewer-count', () => ({ ViewerCount: 'viewer-count' }));
vi.mock('@/components/live-refresh', () => ({ LiveRefresh: 'live-refresh' }));
vi.mock('@/components/live-tag', () => ({ LiveTag: 'live-tag' }));
vi.mock('@/images/marmot.png', () => ({ default: { src: '', width: 1, height: 1 } }));

type Node = { type?: unknown; props?: Record<string, unknown> & { children?: unknown } };

/** 組み上がった画面から、その部品に渡したもの。置いていなければ undefined */
function propsOf(node: unknown, type: string): Record<string, unknown> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = propsOf(child, type);
      if (found) return found;
    }
    return undefined;
  }
  if (typeof node !== 'object' || node === null) return undefined;
  const { type: own, props } = node as Node;
  return own === type ? props : propsOf(props?.children, type);
}

/** 画面を組み上げ、待った段数と一緒に返す */
async function render(page: () => Promise<unknown>): Promise<{ steps: number; screen: unknown }> {
  const start = Date.now();
  const done = page().then((screen) => ({ steps: (Date.now() - start) / READ_MS, screen }));
  await vi.runAllTimersAsync();
  return done;
}

beforeEach(() => {
  vi.useFakeTimers();
  calls.length = 0;
  Object.assign(state, { userId: 'viewer', ownChannel: null, live: true });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('見る画面', async () => {
  const { default: ChannelPage } = await import('@/app/[channelId]/page');
  const open = () =>
    render(() =>
      ChannelPage({
        params: Promise.resolve({ channelId: '%40neko' }),
        searchParams: Promise.resolve({}),
      }),
    );

  it('ログインした人でも4段で読み終える（チャンネル → 自分のものか → 配信 → 通報したか）', async () => {
    const { steps, screen } = await open();
    expect(steps).toBe(4);
    expect(propsOf(screen, 'comments')).toMatchObject({
      viewer: 'ready',
      own: false,
      following: true,
      reportedComments: ['c1'],
    });
    expect(propsOf(screen, 'report-button')).toMatchObject({ reported: true });
  });

  it('配信していなければ、通報したかは聞かずに「まだ」', async () => {
    state.live = false;
    const { screen } = await open();
    expect(calls).not.toContain('hasReported');
    expect(propsOf(screen, 'report-button')).toMatchObject({ reported: false });
  });

  it('自分のチャンネルでは、配信も通報も読まない', async () => {
    state.ownChannel = 'ch';
    const { steps, screen } = await open();
    expect(steps).toBe(2);
    expect(calls).not.toContain('liveStream');
    expect(calls).not.toContain('reportedCommentIdsOf');
    expect(propsOf(screen, 'comments')).toMatchObject({ own: true, reportedComments: null });
    expect(propsOf(screen, 'report-button')).toBeUndefined();
  });

  it('ログインしていなければ、その人のことは何も読まない', async () => {
    state.userId = null;
    const { steps, screen } = await open();
    expect(steps).toBe(2);
    expect(calls.toSorted()).toEqual(['channelByHandle', 'followerCount', 'viewingCapReached']);
    expect(propsOf(screen, 'comments')).toMatchObject({
      viewer: 'signed-out',
      own: false,
      following: null,
      reportedComments: null,
    });
    expect(propsOf(screen, 'report-button')).toMatchObject({ reported: null });
  });
});

describe('トップ', async () => {
  const { default: Home } = await import('@/app/(home)/page');

  it('配信の一覧のあと、人数とフォローを並べて読む', async () => {
    expect((await render(() => Home())).steps).toBe(2);
    expect(calls.toSorted()).toEqual(['followedOnTop', 'liveChannels', 'viewerCounts']);
  });

  it('配信が無ければ、ほかは何も読まない', async () => {
    state.live = false;
    await render(() => Home());
    expect(calls).toEqual(['liveChannels']);
  });
});
