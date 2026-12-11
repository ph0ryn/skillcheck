# skillcheck の検証

検証は `src/cli.test.ts` の `bun test`。CLI を subprocess で起動し、一時ディレクトリに置いた偽の `pi` と `claude` で境界を確認する。実モデルは呼ばないので、認証も課金も要らない。

偽 pi は呼び出し引数とプロンプトを JSONL に記録する。挙動は `FAKE_PI_MODE` で切り替える: pass、fail、hang、bad-json、judge-fail、baseline-fail、no-skill-read、no-skill-read-multi、over-tokens、regression-gain、regression-tie-more-tokens。同じ bin ディレクトリに置いた偽 `claude` は呼ばれたら即エラーになるので、CLI が pi 以外を起動していないことも分かる。

## テストで守っていること

テスト名がそのまま守る契約になっている。読むときはここから入るのが早い。

- `Bun CLI uses isolated pi for execution and judging...`: すべての pi 呼び出しに隔離フラグ（`--print`、`--mode json`、`--no-session`、`--no-mcp`、`--no-extensions`、`--no-skills`、`--no-prompt-templates`、`--no-context-files`、`--no-approve`、`--system-prompt`）が付くこと、`--output-format` と `--disable-slash-commands` が付かないこと。試行と baseline の成果物が config ごとに残り、2 trials × executor と judge × 2 config で pi 呼び出しが 8 回になること。
- `a trial kills pi immediately when turn 1 finishes without loading the skill`: 1 ターン目で発火しなかった試行が `_skill_not_fired` で終わり、passRate が 0 になること。
- `expected.max_tokens kills pi at the turn boundary and skips graders`: トークン上限で打ち切られた試行が採点されないこと。
- `config.tools reaches the executor only...`: `config.tools` が executor にだけ効き、judge の呼び出しと system prompt に漏れないこと。
- `invalid config.tools is rejected before pi runs` / `a skill pi would not load fails before any model call`: 不正な設定や、frontmatter の欠けた skill がモデル呼び出し前に失敗すること。
- `eval regression config runs baseline, enforces efficiency gate, and respects --no-regression`: 回帰ゲートが baseline を走らせ、違反で非ゼロ終了すること。`--no-regression` で止められること。
- `pi failures cannot pass an eval without explicit graders` / `a malformed pi JSON stream fails...` / `pi is killed at timeout...` / `LLM judge failures fail the CLI and are persisted`: 失敗が成功に化けないこと。タイムアウト 0.1 秒のケースが 5 秒未満で終わること。
- `audit validates real YAML and directory names...`: audit が実際の YAML を解析し、name とディレクトリの不一致を error にすること。
- `init scaffolds pi configuration and iterate persists and reloads its ledger`: init の雛形に `claude` や `executor:` というキーが入らないこと。ledger が次回起動で読み直され、壊れた ledger は上書きされずに失敗すること。
- `baseline and comparison commands propagate operational failures` / `failed pi runs do not count as iteration convergence`: compare などの失敗が伝播すること。失敗した実行が収束に数えられないこと。

executor は `config.model`、judge は grader の `model`（無ければ `config.model`）を使う。この使い分けも最初のテストで引数を見て確認している。

## 判定基準

合格は上記のテストがすべて通ること。実モデルの出力に依存する判定はここに入れない。モデルの振る舞いの良し悪しは grader が決めるもので、ここで見るのは CLI の境界が壊れていないかどうか。

## カバーされていないこと

- 偽 pi は固定応答しか返さない。実際にモデルが skill を読むか、self-report を守るかは検証しない。確認できるのは引数とプロンプトの形と、tool 呼び出しが届いたあとの発火判定まで。
- `code` grader の Python 互換 shim、`parallel` / `workers` の並列実行、audit の suspicious-script 検査と LICENSE 検査には専用テストが無い。
- compare / variant の成功時の表と推奨の並び順はテストしない。失敗が伝播することだけを見る。
- audit の既定走査はカレントディレクトリ直下のスキルに限る。
