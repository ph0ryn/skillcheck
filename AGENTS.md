# skillcheck

Agent Skill を評価するローカル CLI。実装は `src/cli.ts` 1 ファイル、検証は `src/cli.test.ts`。

原作は mizchi/skills の waxa だが、上流の実装を正解にはしない。skillcheck は Bun と pi 向けに作り直した独立ツールで、レイアウトや収束条件などの由来は `src/cli.ts` の冒頭コメントにある。1 ファイルに集まっているのは現状の置き方であり、分割を禁止する規則ではない。

## 変更するときの前提

- SKILL.md の本文をプロンプトに連結しない。skill は pi の `--skill` で登録し、executor が `read` で読みにいくかで評価する。judge にも skill もツールも渡さない。ここを変えると「読んだかどうか」が観測できなくなる。
- executor も LLM judge も `executePi` を通す。pi の隔離フラグはそこに集まっている。呼び出し方を分けると実行条件がずれ、結果の比較ができなくなる。
- `config.model` は `provider/model-id` の明示値を要求する。不正な値を既定モデルに置き換えない。
- pi の失敗、タイムアウト、judge の失敗は非ゼロ終了にする。失敗を成功側に入れると `iterate` の収束判定が壊れる。
- `code` grader は eval.yaml 内の JavaScript を実行する。信用できない YAML を渡す設計にしない。
- `compare` と `variant` で LLM に優劣を判定させない。小規模な比較では位置バイアスと自己選好バイアスで結論が揺れるため、正答率、unclear 数、所要時間などの客観軸だけで比べる。収束条件（unclear 0 が 2 回連続）も empirical-prompt-tuning の方法論由来なので、ルールを変えるときはそちらに照らす。
- レイアウトは skill-local（`<skill>/evals/eval.yaml`）を優先する。monorepo-legacy は後方互換として残す。
- ランタイムは Bun で、依存は `bun.lock` で固定する。

動作の契約は [docs/spec.md](docs/spec.md)、内部構造は [docs/architecture.md](docs/architecture.md)、検証の範囲は [docs/verification.md](docs/verification.md)、開発手順は [docs/development.md](docs/development.md) にある。
