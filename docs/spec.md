# skillcheck の仕様

skillcheck は SKILL.md を pi の skill として executor に実行させ、出力と採点結果を `.results/` に残す。やらないことが一つある。LLM に「A と B のどちらがよいか」を判定させることだ。小規模な比較では位置バイアスと自己選好バイアスで判断が揺れるため、`compare` と `variant` は客観軸だけを使う。

## 入力

読むのは次の 3 つ。

- `<skill>/SKILL.md`
- `<skill>/evals/eval.yaml`
- `eval.yaml` の `tasks` が指す `tasks/*.yaml`

SKILL.md の frontmatter に `name` と `description` が必要。description の無い skill を pi は読み込まないし、name が skill の識別子になる。どちらか欠けたらモデルを呼ぶ前に失敗させる。

`eval.yaml` 側で検証するのは次の項目で、違反したら実行せずに失敗する。

- `skill`: 小文字の kebab-case
- `config.model`: `provider/model-id` 形式で、必ず明示する
- `config.timeout_seconds`: 正の数
- `config.trials_per_task`、`config.workers`: 正の整数
- `config.tools`: pi のツール名（英数字、`_`、`*` のみ）の配列
- `regression.enabled`: 真偽値
- `regression.min_pass_rate_delta`: [-1, 1] の数
- `regression.require_gain_or_savings`: 真偽値
- `regression.max_token_ratio`: 正の数

タスク側では `id` の形式と重複、`inputs.prompt` の有無、`expected.max_tokens` が正の整数であることを見る。

## 実行

executor と LLM judge はどちらも pi の print セッションで動く。JSON モードで起動し、skill 探索、MCP、拡張、コンテキストファイルを使わせない。テキストモードは token と費用の情報を捨ててしまうため使わない。

対象の skill は executor にだけ `--skill <SKILL.md>` で登録する。本来は pi が `<available_skills>` の広告を足すはずだが、`--system-prompt` を渡すとその自動追加が効かないため、広告は skillcheck が描く。本文はプロンプトに入れないし、`/skill:` も入れない。executor が `read` で読むかどうかはモデルに任せる。

baseline（skill なし）では `--skill` も広告も渡さない。judge にはシナリオ、出力、rubric だけを渡す。

ツールの扱いは役割で変わる。executor は既定で `read` を持ち、`config.tools` はそこへの追加。judge は `config.tools` の値にかかわらず常にツール無し。pi のツールは `bash` という単位で選ぶもので、`curl` だけ追加するような指定はできない。

## 発火とトークン上限

executor が SKILL.md を読んだかどうかは、JSON ストリームに出てくる tool 呼び出しの引数に SKILL.md のパス（絶対パスか、cwd からの相対パス）が含まれるかで判定する。結果は試行ごとの `skill_invoked`、`timing.json` の集計、`benchmark.json` の `skill_invocation` に出す。

1 ターン目が終わるまでに読まなかった with_skill 試行は、その場で pi を打ち切る。採点はしない。結果は `_skill_not_fired` という失敗の grader だけが付いた試行になる。baseline と judge にはこの判定を掛けない。

タスクに `expected.max_tokens` がある試行では、ターン境界で累計 `total_tokens` が上限を超えた時点で pi を打ち切る。こちらも採点せず `_token_limit` で失敗にする。上限は judge には適用しない。

## 採点

各試行の passRate は、通った grader の数を全 grader 数で割ったもの。タスクの passRate は試行の平均。

`expected.output_contains` は常に見られる。指定した文字列のうち出力に含まれていた割合が得点になる。

| grader | 判定 |
| --- | --- |
| `text` | `regex_match` がすべて一致し、`regex_not_match` が一つも一致しないこと |
| `code` | `assertions` の JavaScript がすべて真を返すこと |
| `self-report` | 構造化ブロックがあること、全 phase が OK であること、unclear と retries が上限以下であること |
| `llm` | rubric に対して judge が PASS / SCORE / REASON を返すこと。PASS が yes なら score は SCORE を 100 で割った値 |

self-report は executor の出力末尾に強制する。節は Phase trace（Understanding / Planning / Execution / Formatting）、Unclear points、Discretionary fill-ins、Retries の 4 つ。タスクで `require_self_report: false` を明示したときだけ省略できる。

`code` grader は eval.yaml 内の JavaScript を Bun で実行する。信用できない YAML を評価に渡さないことが前提。

## 回帰ゲート

`eval.yaml` に `regression` がある単回実行では、`--no-regression` が無い限り baseline も自動で実行する（`regression.enabled: false` でも止められる）。

次のどれかに当てはまれば失敗で、理由は `benchmark.json` の `regression` に残る。

- `pass_rate` の差（with_skill − without_skill）が `min_pass_rate_delta` 未満
- 品質が上がっていない（差分が 0 以下）うえにトークンが増えている。`require_gain_or_savings: true` のときに限る
- トークンの倍率が `max_token_ratio` を超える

## 出力

配置は `.results/<skill>/iteration-N/<task.id>/<config>/`。`config` は `with_skill` か `without_skill`。

- `output-trial-<n>.txt`: 試行ごとの出力
- `timing.json`: 所要時間の平均、executor の token 使用量（試行ごとと合計）、`skill_invoked` の集計
- `grading.json`: grader ごとの結果、judge の token 使用量、pass_rate の要約

イテレーション全体の `benchmark.json` には `skill_invocation`（試行数、発火数、発火率）、`run_summary.with_skill` が入る。baseline を走らせた場合は `run_summary.without_skill` と差分 `delta`（pass_rate、duration_ms、total_tokens、cost_usd）も入る。回帰ゲートを走らせた場合は `regression`（合否、理由、全体とタスクごとの差分）も入る。

反復ループの状態は `evals/ledger.yaml` に残る。

## サブコマンド

| 呼び出し | 契約 |
| --- | --- |
| `skillcheck <eval.yaml> [--task ID] [--baseline] [--no-regression]` | 単回実行。`--baseline` で skill あり／なしの両方を走らせる |
| `skillcheck iterate <eval.yaml> [--max N] [--task ID]` | 反復実行。unclear のルールを ledger に記録し、新規と再出現を分ける。new_unclear が 0 で全通過が 2 回連続したら `CONVERGED`。直近 3 回の new_unclear がすべて 1 以上で、3 回目が 1 回目以上なら `DIVERGENCE-SIGNAL`。上限に達したら `CAPPED` |
| `skillcheck compare <eval.yaml> --models CSV [--task ID]` | モデルごとに正答率、所要時間、unclear 数を出す |
| `skillcheck variant <eval.yaml> --base SKILL --candidate SKILL [--task ID]` | 2 つのスキルを比べ、正答率 → unclear 数 → 所要時間の順で推奨を出す |
| `skillcheck init [--skill NAME] [--force]` | `<cwd>/evals/` に eval.yaml と typical / edge のシナリオを作る。既存ファイルは `--force` なしで上書きしない |
| `skillcheck audit [skill-dir ...] [--json]` | SKILL.md の frontmatter、名前とディレクトリの一致、本文長、`scripts/` の疑わしいパターン、LICENSE の有無を検査する。引数がなければカレント直下を走査する |

`compare` と `variant` の推奨は客観軸の並び順で決める。LLM に優劣を尋ねることはしない。

## 終了コード

| 終了コード | 条件 |
| --- | --- |
| 0 | 全タスクが全 grader を通過し、エラーがない。`CONVERGED`、`audit` で error なし、`init` / `compare` / `variant` の正常終了も 0 |
| 1 | pi、judge、grader の失敗、`audit` の error、`iterate` が `CONVERGED` に至らなかった場合 |
| 2 | 一致するタスクが 0 件、skill 名を推測できない場合 |
