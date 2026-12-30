// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Comment, RelayMessage } from '@/lib/comment';
import { Comments } from '@/components/comments';
import messages from '../messages/ja.json';
import { WithMessages } from './with-messages';

/**
 * コメントの行を描き直しすぎないか。書く欄の1文字ごと、届いた1件ごとに全部の行を描くと、遅いスマホで文字が遅れて出る。
 * 一方で、名前を押したときの操作の一覧は、行を描き直さなくても新しい中身を出さなければならない
 */
const { drawn, actions } = vi.hoisted(() => ({
  drawn: [] as string[],
  actions: {
    commentTokenAction: vi.fn(),
    reportCommentAction: vi.fn(),
    appointModeratorAction: vi.fn(),
    blockCommenterAction: vi.fn(),
    removeChannelCommentAction: vi.fn(),
  },
}));

vi.mock('@/app/[channelId]/actions', () => actions);
// 印は1行に1つ。描いた行を数えるのに使う
vi.mock('@/components/avatar', () => ({
  Avatar: ({ name }: { name: string }) => {
    drawn.push(name);
    return null;
  },
}));
vi.mock('@/components/display-name-form', () => ({ DisplayNameForm: () => null }));
vi.mock('@/components/sign-in-button', () => ({ SignInButton: () => null }));

/** 中継の代わり。つないだ画面へ send で送る */
class FakeSocket {
  static last: FakeSocket;
  static readonly OPEN = 1;
  readyState = FakeSocket.OPEN;
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onclose?: (event: { code: number }) => void;
  constructor() {
    FakeSocket.last = this;
  }
  send() {}
  close() {}
}

const relay = (message: RelayMessage) =>
  act(async () => FakeSocket.last.onmessage?.({ data: JSON.stringify(message) }));

const comment = (n: number): Comment => ({
  id: `c${n}`,
  name: `人${n}`,
  text: `コメント${n}`,
  at: n,
  guest: false,
  author: `札${n}`,
  proof: '印',
});

let root: Root;
const open = (props: Partial<Parameters<typeof Comments>[0]>) =>
  act(async () =>
    root.render(
      createElement(
        WithMessages,
        null,
        createElement(Comments, {
          channelId: 'ch',
          relayUrl: 'ws://localhost:1',
          viewer: 'ready',
          guestComments: false,
          own: false,
          reportedComments: [],
          ...props,
        }),
      ),
    ),
  );

const buttons = () => [...document.querySelectorAll('button')];
const press = (label: string) =>
  act(async () => {
    const button = buttons().find((b) => b.textContent === label);
    if (!button) throw new Error(`${label} のボタンが無い`);
    button.click();
  });
const sheetButton = (label: string) =>
  [...document.querySelectorAll('dialog button')].find((b) => b.textContent === label);

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('confirm', () => true);
  actions.commentTokenAction.mockResolvedValue({
    token: 't',
    blocked: false,
    followersOnly: null,
  });
  drawn.length = 0;
  const container = document.createElement('div');
  document.body.replaceChildren(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const HISTORY = Array.from({ length: 50 }, (_, n) => comment(n));

describe('コメントの行', () => {
  it('書く欄に1文字入れても、行は描き直さない', async () => {
    await open({});
    await relay({ type: 'history', comments: HISTORY });
    expect(drawn).toHaveLength(HISTORY.length);
    drawn.length = 0;
    const input = document.querySelector('form input') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'あ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(input.value).toBe('あ');
    expect(drawn).toEqual([]);
  });

  it('1件届いたら、その1行だけ描く', async () => {
    await open({});
    await relay({ type: 'history', comments: HISTORY });
    drawn.length = 0;
    await relay({ type: 'comment', comment: comment(99) });
    expect(drawn).toEqual(['人99']);
  });

  it('通報したら、同じコメントの一覧は「通報しました」になる', async () => {
    await open({});
    await relay({ type: 'history', comments: HISTORY });
    await press('人3');
    await press(messages.comments.report);
    expect(actions.reportCommentAction).toHaveBeenCalledOnce();
    await press('人3');
    expect(sheetButton(messages.comments.reported)?.hasAttribute('disabled')).toBe(true);
  });

  it('モデレーターにしたら、同じ人の一覧は「モデレーターにしました」になる', async () => {
    await open({ own: true, reportedComments: null });
    await relay({ type: 'history', comments: HISTORY });
    await press('人3');
    await press(messages.comments.appoint);
    expect(actions.appointModeratorAction).toHaveBeenCalledWith('ch', '札3');
    await press('人3');
    expect(sheetButton(messages.comments.appointed)?.hasAttribute('disabled')).toBe(true);
  });

  it('モデレーターになってつなぎ直したら、押せなかった名前が押せるようになる', async () => {
    // 札も印も無いので、ふつうの人には何もできないコメント
    const plain = { ...comment(1), author: undefined, proof: undefined, mine: true };
    await open({});
    await relay({ type: 'history', comments: [plain] });
    expect(buttons().some((b) => b.textContent === '人1')).toBe(false);
    actions.commentTokenAction.mockResolvedValue({
      token: 't2',
      blocked: false,
      followersOnly: null,
      moderator: true,
    });
    await act(async () => {
      FakeSocket.last.onclose?.({ code: 4004 });
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(buttons().some((b) => b.textContent === '人1')).toBe(true);
  });
});
