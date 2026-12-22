"use client";

import Link from "next/link";
import { useParams } from "next/navigation";

export default function RecordModePage() {
  const params = useParams<{ id: string }>();
  const matchPath = `/matches/${params.id}`;

  return (
    <main className="mx-auto min-h-screen max-w-lg p-4">
      <Link href={matchPath} className="mb-6 inline-block text-sm text-purple-700">
        ← 対戦詳細へ戻る
      </Link>

      <h1 className="mb-2 text-2xl font-bold">対局結果を追加</h1>
      <p className="mb-6 text-sm text-gray-500">今回の記録方法を選択してください。</p>

      <div className="space-y-4">
        <Link
          href={`${matchPath}/add-game`}
          className="block rounded-2xl border border-[#373737] bg-[#141414] p-5 transition hover:border-[#86c99d]"
        >
          <div className="flex items-center gap-4">
            <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[#242424] text-[#a7dfb8]">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-7 w-7">
                <rect x="4" y="3" width="16" height="18" rx="2" />
                <path d="M8 8h8M8 12h8M8 16h5" strokeLinecap="round" />
              </svg>
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-bold">最終結果を入力</h2>
              <p className="mt-1 text-sm leading-relaxed text-gray-500">
                半荘終了後に点数やチップを入力する、これまでの記録方法。
              </p>
            </div>
            <span aria-hidden="true" className="text-2xl text-gray-500">›</span>
          </div>
        </Link>

        <Link
          href={`${matchPath}/live`}
          className="block rounded-2xl border border-[#365c42] bg-[#141414] p-5 transition hover:border-[#86c99d]"
        >
          <div className="flex items-center gap-4">
            <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[#193b29] text-[#a7dfb8]">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-7 w-7">
                <rect x="7" y="7" width="10" height="10" rx="2" />
                <path d="M10 3h4M10 21h4M3 10v4M21 10v4" strokeLinecap="round" />
                <path d="M10 12h4M12 10v4" strokeLinecap="round" />
              </svg>
            </div>
            <div className="min-w-0 flex-1">
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold">リアルタイム記録</h2>
                <span className="rounded-full border border-[#49614e] px-2 py-0.5 text-xs text-[#a7dfb8]">局ごと</span>
              </div>
              <p className="text-sm leading-relaxed text-gray-500">
                座席を設定して、麻雀卓のような画面で持ち点を管理します。
              </p>
            </div>
            <span aria-hidden="true" className="text-2xl text-[#a7dfb8]">›</span>
          </div>
        </Link>
      </div>

      <div className="mt-5 rounded-xl border border-[#333333] bg-[#111111] p-4 text-sm leading-relaxed text-gray-500">
        対局中はクラウドと端末に下書きを自動保存します。同じアカウントで別の端末からも再開できます。対局終了時に成績と局ごとの記録を登録できます。
      </div>
    </main>
  );
}
