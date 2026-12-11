# skillcheck のアーキテクチャ

`src/cli.ts` 1 ファイルに型定義、ヘルパー、実行、grader、サブコマンドがこの順に並ぶ。`src/cli.test.ts` は subprocess として CLI を起動し、外から見える振る舞いだけを見る。何を満たすべきかは [spec.md](spec.md)。

## executePi

executor と judge はどちらも `executePi` を通る。pi の起動引数の組み立て、stdin へのプロンプト渡し、タイムアウトでの子プロセス終了、終了コードのエラー化はここに集まっている。`runOneTrial` は executor として、 `gradeLlm` は judge としてこの関数を呼ぶ。

境界を 2 つに分けると隔離フラグや system prompt の条件がずれる。実行条件がずれれば試行同士の比較にならない。

`executePi` は `--mode json` の NDJSON を行ごとに読む。逐次読むのは、1 ターン目の発火チェックとトークン上限チェックをターン境界で効かせるため。読むのを溜めてしまうと、skill を読まなかった試行に最後まで走らせてしまう。

JSON として解析できない行や、assistant メッセージの無いストリームはエラーにする。空の出力を成功として返さない。

`--system-prompt` を使うと pi は `<available_skills>` を自動で足さない。そのため広告の描画は `skillPromptSection` が担う。`--no-skills` は skill の探索だけを止めるので、評価対象を `--skill` で 1 つ登録すれば、操作者の環境に入っている他の skill はセッションに入らない。

ツールの allowlist は `executePi` の引数で受け取り、`--tools <csv>` に変換する。executor には `read` を既定で渡し、`config.tools` はその追加分。judge には渡さないので `--no-tools` になる。system prompt の文言も allowlist の有無で切り替える。ツールが無いのに「外部ツールを使うな」と書いたり、その逆になったりしないようにするため。

## レイアウト

`resolveLayout` が eval.yaml の場所から skillDir と workspaceRoot を決める。

- skill-local: eval.yaml の親が `evals` で `../SKILL.md` があれば、そこの skill を対象にする
- monorepo-legacy: 上記に当てはまらなければ `.skillcheck.yaml` を上位に探し、`<root>/<skill>/SKILL.md` を読む。見つからなければ skill ディレクトリの親を workspaceRoot にする

成果物は `<workspaceRoot>/.results/<skill>/iteration-N/` に置く。

`variant` は同じ eval.yaml のまま skillDir だけ差し替えて実行する。frontmatter の検証は `resolveSkillTarget` が行う。

## 試行と採点

`runTask` は `trials_per_task` の回数だけ `runOneTrial` を呼ぶ。プロンプトはシナリオと、必要に応じて self-report の要求だけ。skill ありのときは登録と広告を足し、baseline ではどちらも外す。本文が届くかどうかは executor が `read` を呼ぶかどうかに掛かっている。

発火の判定はストリームの読み取りと同時に行う。`tool_execution_start` の引数と、assistant メッセージ中の `toolCall` ブロックの引数を文字列化し、SKILL.md の絶対パスか cwd からの相対パスが含まれていれば発火とする。`read` 専用にしていないのは、`bash` を許可した評価で `cat` 経由の読み込みも発火と数えるため。

grader は eval 共通のものと task 固有のものを連結し、`_output_contains` を先頭に置く。text、code、self-report はその場で同期的に判定し、llm だけが pi を呼ぶ。

self-report の抽出は `extractSelfReport` が `## Self-report` 以降を正規表現で分解する。節が欠けていたら「無い」ではなく phase の missing として扱い、grader で落とす。

`code` grader の Python 互換は `pythonToJs` という狭い置換で、`len(x)` と `in` / `not in` だけを JS に読み替える。`and` や `or` は変換しない。文字列リテラルとの衝突を避けるためで、凝った条件は JS で直接書くか、grader を分ける。

## iterate の ledger

ledger は eval 名と skill 名、ルールごとの `seen_in`、イテレーションごとの集計を持つ。`classifyUnclear` がルール文を小文字化して照合し、新規と再出現に分ける。

収束判定は直前の zero-unclear 連続回数を ledger から復元する。実行日を分けても連続回数が通算されるのはそのため。

並列実行は baseline 無しでタスクが 2 件以上のときだけ有効。それ以外は直列に固定する。

## 依存

Bun の `Bun.YAML`、`Bun.spawn`、`Bun.Glob` と Node の fs / path に直接依存する。外部との接点は pi プロセスだけで、依存は `bun.lock` で固定する。型は TypeScript strict、`moduleResolution: Bundler`、`noEmit`。
