"use client";

import AutoFitName from "@/components/AutoFitName";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { calculateGameScores } from "@/lib/game-score";
import type { Result } from "@/lib/game-score";

type Match = {
  id: number;
  name: string;
  return_point: string;
  uma: string;
  split_uma: string;
  bankruptcy: string;
  tip: string;
};

type Member = {
  id: number;
  name: string;
  color: string;
};

type MatchPlayer = {
  member_id: number;
  seat_order: number;
};


export default function AddGamePage() {
  const params = useParams();
  const router = useRouter();
  const matchId = Number(params.id);

  const [match, setMatch] = useState<Match | null>(null);
  const [players, setPlayers] = useState<Member[]>([]);
  const [scores, setScores] = useState<Record<number, string>>({});
  const [chips, setChips] = useState<Record<number, number>>({});
  const [showChipInput, setShowChipInput] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const fetchData = async () => {
      const { data: matchData } = await supabase
        .from("matches")
        .select("*")
        .eq("id", matchId)
        .single();

      const { data: playerData } = await supabase
        .from("match_players")
        .select("*")
        .eq("match_id", matchId)
        .order("seat_order", { ascending: true });

      const memberIds = (playerData ?? []).map(
        (player: MatchPlayer) => player.member_id
      );

      const { data: memberData } = await supabase
        .from("members")
        .select("*")
        .in("id", memberIds);

      const sortedPlayers = (playerData ?? [])
        .map((player: MatchPlayer) =>
          (memberData ?? []).find(
            (member: Member) => member.id === player.member_id
          )
        )
        .filter(Boolean) as Member[];

      const initialChips: Record<number, number> = {};
      sortedPlayers.forEach((player) => {
        initialChips[player.id] = 0;
      });

      setMatch(matchData as Match);
      setPlayers(sortedPlayers);
      setChips(initialChips);
      setLoading(false);
    };

    fetchData();
  }, [matchId]);

  const totalInputScore = players.reduce((total, player) => {
    const input = scores[player.id];

    if (!input || !/^-?\d+$/.test(input)) {
      return total;
    }

    return total + Number(input);
  }, 0);

  const expectedTotal = players.length === 3 ? 700 : 1000;
  const isTotalCorrect = totalInputScore === expectedTotal;

  const calculateResults = (): Result[] | null => {
    if (!match) return null;

    const rawResults = players.map((player) => {
      const input = scores[player.id];

      if (!input || !/^-?\d+$/.test(input)) {
        return null;
      }

      const rawScore = Number(input) * 100;

      return {
        memberId: player.id,
        rawScore,
      };
    });

    if (rawResults.some((result) => result === null)) {
      alert("全員の点数を整数で入力してください");
      return null;
    }

    if (!isTotalCorrect) {
      alert(
        `点数の合計が正しくありません。合計は${expectedTotal}になる必要があります。`
      );
      return null;
    }

    return calculateGameScores(match, rawResults as { memberId: number; rawScore: number }[], chips);
  };

  const changeChip = (memberId: number, amount: number) => {
    setChips((prev) => ({
      ...prev,
      [memberId]: (prev[memberId] ?? 0) + amount,
    }));
  };

  const saveGame = async () => {
    if (saving) return;

    const results = calculateResults();
    if (!results) return;

    setSaving(true);

    const { data: existingGames } = await supabase
      .from("games")
      .select("*")
      .eq("match_id", matchId);

    const gameNumber = Math.max(0, ...(existingGames ?? []).map((game) => Number(game.game_number) || 0)) + 1;

    const { data: gameData, error: gameError } = await supabase
      .from("games")
      .insert({
        match_id: matchId,
        game_number: gameNumber,
      })
      .select()
      .single();

    if (gameError) {
      alert("対局の保存に失敗しました");
      console.error(gameError);
      setSaving(false);
      return;
    }

    const gameResults = results.map((result) => ({
      game_id: gameData.id,
      member_id: result.memberId,
      rank: result.rank,
      raw_score: result.rawScore,
      base_point: result.basePoint,
      uma_point: result.umaPoint,
      final_score: result.finalScore,
      chip: result.chip,
    }));

    const { error: resultError } = await supabase
      .from("game_results")
      .insert(gameResults);

    if (resultError) {
      alert("対局結果の保存に失敗しました");
      console.error(resultError);
      setSaving(false);
      return;
    }

    router.push(`/matches/${matchId}`);
  };

  const chipEnabled = match?.tip !== "なし";

  if (loading || !match) {
    return (
      <main className="min-h-screen bg-gray-100 p-4">
        読み込み中...
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-gray-100 p-4">
      <Link
        href={`/matches/${matchId}`}
        className="mb-4 inline-block text-sm text-purple-700"
      >
        ← 対戦詳細へ戻る
      </Link>

      <h1 className="mb-6 text-2xl font-bold">対局結果を追加</h1>

      <div className="space-y-5">
        <section className="rounded-xl bg-white p-4 shadow">
          <h2 className="mb-3 text-lg font-bold">点数入力</h2>

          <p className="mb-4 text-sm text-gray-500">
            ※点数は100点単位で入力してください。例：381→38100点、132→13200点、-5→-500点
          </p>

          <div className="space-y-4">
            {players.map((player) => (
              <div key={player.id} className="space-y-2">
                <div className="flex items-center gap-2 font-bold">
                  <span
                    className="h-4 w-4 rounded-full border border-gray-300"
                    style={{ backgroundColor: player.color }}
                  />
                  {player.name}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    value={scores[player.id] ?? ""}
                    onChange={(e) =>
                      setScores({ ...scores, [player.id]: e.target.value })
                    }
                    className="min-w-0 flex-1 rounded-lg border p-3"
                    placeholder="例: -50"
                    type="text"
                    inputMode="text"
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <span className="whitespace-nowrap font-bold text-gray-600">
                    ×100点
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div
            className={`mt-4 rounded-lg p-3 text-center font-bold ${
              isTotalCorrect
                ? "bg-green-100 text-green-700"
                : "bg-red-100 text-red-700"
            }`}
          >
            現在合計：{totalInputScore} / {expectedTotal}
          </div>
        </section>

        {chipEnabled && (
          <section className="rounded-xl bg-white p-4 shadow">
            <button
              type="button"
              onClick={() => setShowChipInput(!showChipInput)}
              className="flex w-full items-center justify-between font-bold"
            >
              <span>チップ入力（任意）</span>
              <span>{showChipInput ? "▲" : "▼"}</span>
            </button>

            {showChipInput && (
              <div className="mt-4 overflow-hidden rounded-lg border border-purple-700">
                <table className="w-full table-fixed text-center">
                  <thead className="bg-purple-100">
                    <tr>
                      {players.map((player, index) => (
                        <th
                          key={player.id}
                          className={`py-2 ${
                            index !== players.length - 1
                              ? "border-r border-purple-700"
                              : ""
                          }`}
                        >
                          <AutoFitName name={player.name} />
                        </th>
                      ))}
                    </tr>
                  </thead>

                  <tbody>
                    <tr>
                      {players.map((player, index) => (
                        <td
                          key={player.id}
                          className={`py-4 ${
                            index !== players.length - 1
                              ? "border-r border-purple-700"
                              : ""
                          }`}
                        >
                          <div className="flex items-center justify-center gap-2">
                            <button
                              type="button"
                              onClick={() => changeChip(player.id, -1)}
                              className="h-8 w-8 rounded-full bg-gray-200 font-bold"
                            >
                              -
                            </button>

                            <span className="w-6 text-center text-lg font-bold">
                              {chips[player.id] ?? 0}
                            </span>

                            <button
                              type="button"
                              onClick={() => changeChip(player.id, 1)}
                              className="h-8 w-8 rounded-full bg-purple-700 font-bold text-white"
                            >
                              +
                            </button>
                          </div>
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        <button
          onClick={saveGame}
          disabled={saving}
          className={`w-full rounded-xl py-4 text-lg font-bold text-white ${
            saving ? "bg-gray-400" : "bg-purple-700"
          }`}
        >
          {saving ? "保存中..." : "保存"}
        </button>
      </div>
    </main>
  );
}