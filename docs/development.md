# skillcheck の開発手順

## 環境

Bun を使う。依存は `bun install --frozen-lockfile` で入れる。

実モデルの評価を走らせる場合だけ、PATH に `pi` を用意して provider に認証する。使うモデルは `pi --list-models` で確認し、`config.model` に明示する。モデル呼び出しには費用がかかる。

## コマンド

入口は `package.json` の scripts。

| コマンド | 用途 |
| --- | --- |
| `bun run check` | typecheck と test をまとめて実行する。変更後の確認はこれ |
| `bun run typecheck` | `tsc --noEmit` |
| `bun test` | 偽 pi を使うので認証不要 |
| `bun run skillcheck <args>` | `bun src/cli.ts <args>` の省略形 |

## 振る舞いを変えるとき

まず [spec.md](spec.md) の該当する契約を確認する。次に、外から観測できる境界で失敗するシナリオを `src/cli.test.ts` に足す。見るのは pi への引数とプロンプト、成果物ファイル、終了コード。内部の関数呼び出しの順序を固定するテストは書かない。

テストが失敗することを確認したら `src/cli.ts` を直し、`bun run check` が通るまで繰り返す。

変更した内容に合わせて、更新する文書も決まっている。

| 変えたもの | 更新する文書 |
| --- | --- |
| 満たすべき振る舞い、終了コード、成果物の形 | [spec.md](spec.md) |
| 内部の構造、境界の置き方、依存 | [architecture.md](architecture.md) |
| テストで守る不変条件、カバー範囲 | [verification.md](verification.md) |
| 開発コマンド、進め方 | この文書 |
| 利用者向けの手順や設定例 | [README.md](../README.md) |

機能を足しただけでは [AGENTS.md](../AGENTS.md) は書き換えない。開発の前提や制約が変わるときだけ触る。

## 評価データを触るとき

`skillcheck init` が出す eval.yaml とシナリオは雛形なので、モデル名、シナリオ本文、rubric のプレースホルダーは必ず置き換える。

実行結果は `.results/` に溜まる。リポジトリにはコミットしない（`.gitignore` 済み）。
