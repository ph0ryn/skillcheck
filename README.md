# skillcheck

pi で Agent Skill を実行し、grader の採点結果をファイルに残す CLI。

原作は [mizchi/skills の waxa](https://github.com/mizchi/skills/tree/main/tools/waxa)。skillcheck は Bun と pi 向けに作り直した独立ツール。

## Requirements

- Bun
- PATH に `pi` があり、使いたい provider に認証済みであること

モデルを呼ぶため、利用量に応じた費用がかかる場合がある。

## Install

評価したいスキルを置いているリポジトリで、devDependency に加える。

```json
{
  "devDependencies": {
    "@ph0ryn/skillcheck": "github:ph0ryn/skillcheck#v0.1.0"
  }
}
```

```sh
bun install
bunx skillcheck --help
```

## Usage

スキルのディレクトリで雛形を作る。

```sh
cd <skill>
bunx skillcheck init
```

`evals/eval.yaml` と `evals/tasks/scenario-typical.yaml`、`scenario-edge.yaml` が作られる。既存ファイルは `--force` なしでは上書きしない。

あとは 2 か所を書けば実行できる。`evals/eval.yaml` の `config.model` を `pi --list-models` で確認した `provider/model-id` に書き換えることと、シナリオの TODO を埋めること。

```yaml
name: my-skill-eval
skill: my-skill
config:
  model: "provider/model-id"
  trials_per_task: 2
  timeout_seconds: 240
tasks:
  - "tasks/*.yaml"
```

```sh
bunx skillcheck evals/eval.yaml
bunx skillcheck evals/eval.yaml --task <task-id>
bunx skillcheck evals/eval.yaml --baseline
```

結果は `.results/<skill>/iteration-N/` に入る。試行ごとの出力テキスト、`timing.json`、`grading.json` と、全体の `benchmark.json` が残る。

## How it works

executor も LLM judge も pi の print セッションで動く。対象の skill だけを `--skill` で登録し、それ以外は探索させない。executor のツールは既定で `read` だけ。`config.tools` で追加できるが、judge には効かない。

SKILL.md の本文はプロンプトに入れない。executor が `read` で読むかどうかに任せ、読んだかどうかを試行ごとの `skill_invoked` に残す。1 ターン目で読まなかった試行は採点せず、失敗として扱う。タスクに `expected.max_tokens` を書けば、ターン境界で累計トークンが上限を超えた試行も同じように打ち切る。

pi の実行、タイムアウト、採点、JSON 解析に失敗したら非ゼロで終わる。空の出力を成功にはしない。

## Commands

| コマンド | 用途 |
| --- | --- |
| `skillcheck init [--skill NAME] [--force]` | スキル直下に `evals/` の雛形を作る |
| `skillcheck audit [skill-dir ...] [--json]` | SKILL.md の静的検査。引数がなければカレント直下のスキル |
| `skillcheck <eval.yaml> [--task ID] [--baseline] [--no-regression]` | 単回実行 |
| `skillcheck iterate <eval.yaml> [--max N] [--task ID]` | 実行と ledger の記録を繰り返す |
| `skillcheck compare <eval.yaml> --models a,b [--task ID]` | モデル同士を客観軸で比べる |
| `skillcheck variant <eval.yaml> --base SKILL --candidate SKILL [--task ID]` | スキル同士を客観軸で比べる |

`audit` は frontmatter の有無、`name` とディレクトリ名の一致、本文の長さ、`scripts/` 直下のファイルに対する怪しいパターン（`curl | sh`、`eval`、API キーの直書き）、LICENSE の有無を見る。error が一つでもあれば終了コードは 1。

```sh
bunx skillcheck audit path/to/skill --json
```

## Configuration

`eval.yaml` に書く主な項目は次のとおり。必須なのは `skill`、`name`、`config.model` と `tasks`。

| 項目 | 意味 |
| --- | --- |
| `config.model` | `provider/model-id` 形式で明示する。省略や不正な形式はエラー |
| `config.trials_per_task` | タスクごとの試行回数。既定は 1 |
| `config.timeout_seconds` | executor のタイムアウト。正の数 |
| `config.tools` | executor に追加する pi のツール名。`["bash"]` のように書く |
| `expected.output_contains` | 出力に含まれていなければならない文字列。タスクごとに書く |
| `expected.max_tokens` | タスクごとのトークン上限。超えたらその試行を失敗にする |

`eval.yaml` に `regression` を書くと、単回実行で skill なし（baseline）も自動で走らせ、スキルが品質を下げていないか、トークンを無駄に増やしていないかで失敗させる。止めるときは `--no-regression` を付ける。

grader は 4 種類ある。

| 種類 | 判定材料 |
| --- | --- |
| `text` | `regex_match` / `regex_not_match` |
| `code` | 出力を `output` として渡す JavaScript の `assertions` |
| `self-report` | 出力末尾の構造化ブロック（phase、unclear points、retries） |
| `llm` | `rubric` に対する judge の PASS / SCORE / REASON |

`code` grader は eval.yaml 内の JavaScript をそのまま実行する。信用できない YAML は評価に渡さないこと。

## Documentation

- [docs/spec.md](docs/spec.md)
- [docs/architecture.md](docs/architecture.md)
- [docs/verification.md](docs/verification.md)
- [docs/development.md](docs/development.md)

## Development

```sh
bun install --frozen-lockfile
bun run check
```

## License

[MIT](LICENSE)
