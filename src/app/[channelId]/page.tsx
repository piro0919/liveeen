import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { cache } from 'react';
import { Comments } from '@/components/comments';
import { FollowButton } from '@/components/follow-button';
import { Avatar } from '@/components/avatar';
import { Player, PlayerMessage } from '@/components/player';
import { ReportButton } from '@/components/report-button';
import { ShareButton } from '@/components/share-button';
import { ViewerCount } from '@/components/viewer-count';
import { channelByHandle, channelById, channelOf } from '@/lib/channels';
import { followerCount, isFollowing } from '@/lib/follows';
import { reportedCommentIdsOf } from '@/lib/comment-reports';
import { channelPath, handleOfSegment } from '@/lib/handle';
import { liveStream } from '@/lib/live';
import { displayNameOf } from '@/lib/profiles';
import { hasReported } from '@/lib/reports';
import { currentUserId } from '@/lib/session';
import { viewingCapReached } from '@/lib/transfer';
import { ui } from '@/lib/ui';
import { env } from '@/env';

/** 住所の一節（@ハンドルかチャンネルの id）からチャンネル。題名と画面の両方で読むので、1回の表示で1度だけ引く */
const channelOfSegment = cache(async (segment: string) => {
  const handle = handleOfSegment(segment);
  return handle ? await channelByHandle(handle) : await channelById(segment);
});

/**
 * ログインした人と、このチャンネルの間柄。自分のチャンネルはフォローも通報もできず、配信者の画面にはコメントの通報も出さないので、
 * 自分のチャンネルかが分かってから、要るものだけを読む
 */
async function relationOf(userId: string, channelId: string) {
  const own = (await channelOf(userId))?.id === channelId;
  if (own) return { own, reported: false, reportedComments: null };
  const [live, reportedComments] = await Promise.all([
    liveStream(channelId),
    reportedCommentIdsOf(userId, channelId),
  ]);
  return { own, reported: live ? await hasReported(userId, live) : false, reportedComments };
}

/** タブの題名。タイトルがあればタイトル、無ければ配信者の名前（共有したときに何の配信か分かるように） */
export async function generateMetadata({ params }: PageProps<'/[channelId]'>): Promise<Metadata> {
  const channel = await channelOfSegment((await params).channelId);
  if (!channel) return { title: 'Liveeen' };
  // 共有したときのカードの題も、ここから Next.js が作る。画像は同じフォルダの opengraph-image.tsx。
  // openGraph を書くと、その画像が外れる
  return { title: `${channel.title ?? channel.displayName ?? channel.id} | Liveeen` };
}

/**
 * 配信者の住所。配信を見る画面。見るのにログインは要らない（CLAUDE.md）。コメントを書くにはログインと名前が要る。
 * 住所は /@ハンドル。チャンネルの id の住所は、ハンドルがあればそちらへ送る（前に配った住所も開けるように）
 */
export default async function ChannelPage({ params }: PageProps<'/[channelId]'>) {
  const { channelId: segment } = await params;
  const handle = handleOfSegment(segment);
  const [channel, userId] = await Promise.all([channelOfSegment(segment), currentUserId()]);
  if (!channel) notFound();
  // ハンドルは変えられるので、転送は恒久にしない
  if (channel.handle && handle !== channel.handle) redirect(channelPath(channel));
  // 互いに待たなくてよいものは並べて読む。順に待つと、その数だけ DB との往復が画面を待たせる
  const [displayName, relation, following, capReached, followers, t] = await Promise.all([
    userId ? displayNameOf(userId) : null,
    userId
      ? relationOf(userId, channel.id)
      : { own: false, reported: null, reportedComments: null },
    userId ? isFollowing(userId, channel.id) : null,
    // 上限に届くと配信サーバーが視聴を断るので、つなぎに行かずに理由を出す
    viewingCapReached(),
    followerCount(channel.id),
    getTranslations('watch'),
  ]);
  const viewer = !userId ? 'signed-out' : displayName ? 'ready' : 'no-name';
  const { own, reported, reportedComments } = relation;
  const name = channel.displayName ?? channel.id;
  // 手本は YouTube の視聴画面：左に映像と配信者、右にコメント。狭い画面では縦に並べる。
  // スマホでは映像を画面の端まで広げ、配信者の行とコメントだけに余白を付ける。コメントは画面の残りの高さを埋める（YouTube のアプリと同じ）
  return (
    <main
      data-watch
      className="mx-auto flex h-below-header w-full max-w-screen-2xl flex-col gap-4 sm:gap-6 sm:px-6 sm:py-6 lg:h-auto lg:flex-row phone-landscape:flex-row phone-landscape:gap-2 phone-landscape:p-0"
    >
      {/* 横にしたスマホでは、映像とコメントを画面に収め、配信者の行は左の列の中で送って見る */}
      <div className="flex min-w-0 shrink-0 flex-col gap-3 lg:flex-1 phone-landscape:w-watch-landscape phone-landscape:overflow-y-auto">
        {capReached ? (
          <div className={ui.watchFrame}>
            <PlayerMessage>{t('capReached')}</PlayerMessage>
          </div>
        ) : (
          <Player
            channelId={channel.id}
            latencyMode={channel.latencyMode}
            hlsUrl={env.NEXT_PUBLIC_MEDIA_HLS_URL}
            webrtcUrl={env.NEXT_PUBLIC_MEDIA_WEBRTC_URL}
            lastLiveAt={channel.lastLiveAt?.getTime() ?? null}
          />
        )}
        {/*
          手本は m.youtube.com の視聴画面：タイトル、名前の行、印と登録と共有と「…」の行。
          名前を独りで1行にするので、狭い画面でも切れにくい
        */}
        <div className="flex flex-col gap-0.5 px-4 sm:px-0">
          {/* タイトルが無ければ、配信者の名前がこの画面の見出し。スマホではコメントの高さを削らないよう2行で切る */}
          {channel.title ? (
            <h1 className="line-clamp-2 text-lg font-bold wrap-break-word sm:line-clamp-none">
              {channel.title}
            </h1>
          ) : (
            <h1 className="truncate text-lg font-bold">{name}</h1>
          )}
          {/* 収まらないときだけ折り返す。いつも2行にすると、スマホのコメントの高さを削るため */}
          <div className={`flex flex-wrap items-baseline gap-x-2 ${ui.note}`}>
            {channel.title && <span className="max-w-full truncate">{name}</span>}
            {channel.handle && <span className="max-w-full truncate">@{channel.handle}</span>}
            <span className="shrink-0">{t('followers', { count: followers })}</span>
            <ViewerCount channelId={channel.id} whilePlaying className="shrink-0" />
          </div>
        </div>
        <div className="flex items-center gap-2 px-4 sm:px-0">
          <Avatar name={name} src={channel.avatar} size="lg" />
          {!own && <FollowButton channelId={channel.id} following={following} />}
          <div className="ml-auto flex items-center">
            <ShareButton title={channel.title ?? name} />
            {!own && <ReportButton channelId={channel.id} reported={reported} />}
          </div>
        </div>
      </div>
      {/* 広い画面では、コメントの枠を左の列（映像と配信者）と同じ高さにする。中身の多さで伸びないように、中は枠いっぱいに置く */}
      <aside className="relative mx-4 mb-4 min-h-60 flex-1 sm:mx-0 sm:mb-0 lg:w-100 lg:flex-none phone-landscape:m-0 phone-landscape:min-h-0 phone-landscape:min-w-0">
        <div className="absolute inset-0 flex flex-col">
          <Comments
            channelId={channel.id}
            relayUrl={env.NEXT_PUBLIC_COMMENT_RELAY_URL}
            viewer={viewer}
            guestComments={channel.guestComments}
            own={own}
            following={following}
            reportedComments={reportedComments}
          />
        </div>
      </aside>
    </main>
  );
}
