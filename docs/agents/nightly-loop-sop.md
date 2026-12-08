# 夜间循环 SOP：Matt 流程定义工作，gnhf 执行工作

把白天想清楚的工作，交给夜里的 gnhf 循环在隔离分支上无人值守完成，早上按证据验收。

本文件是 `docs/agents/` 的消费规则之一，与 `issue-tracker.md`、`domain.md`、`triage-labels.md` 并列。它不替代任何 skill 的说明：流程细节以 `ask-matt`、`overnight-coding-loop` 的 `SKILL.md` 为准，本文件只写两套 skill 在本仓库的交接契约。

## 1. 角色与硬边界

| 阶段 | 谁在做 | 用的 skill / 工具 | 产物 |
|---|---|---|---|
| 白天：定义 | 人 + agent 同窗 | `/grill-with-docs` → `/to-spec` → `/to-tickets` | GitHub issue 上的 spec 与 blocker 清晰的 ticket |
| 睡前：派活 | 人 + agent 同窗 | `overnight-coding-loop`（加班模式）的安全闸门 + 派活单 | 带上限的启动命令、派活单 |
| 夜里：执行 | gnhf 驱动的 CodeBuddy（独立 ACP 会话） | gnhf 循环 | `gnhf/` 分支或 worktree、逐轮 `gnhf N:` 提交、`.gnhf/runs/<runId>/` |
| 早上：验收 | 人 + agent 同窗 | `overnight-coding-loop` 的验收清单 → `/code-review` → `/retro` | 收工合并 / 返工再跑 / 作废；环境改进项 |

两条不可破的硬规则：

1. **循环在跑时，不碰同一批文件。** 不要对夜间正在改的路径并行跑 `/implement` 或 `/implement-spec`，否则会和循环的提交互相覆盖。
2. **合并、推送、stash、reset、删除分支/worktree 都由用户本人执行。** agent 只给命令和证据，不代做这些动作。

分工依据：`overnight-coding-loop` 的角色是「派活和验收的人」，真正改代码的是 gnhf 驱动的 CodeBuddy；Matt 套件的 `implement` / `implement-spec` 是自己写代码。因此**同一时刻只能有一个执行者**——夜里只让 gnhf 执行，Matt 的实现 skill 只在白天或分段派活的间隙使用。

## 2. 前置条件

- 本仓库的 `AGENTS.md` 已有 `## Agent skills` 块，issue tracker 为 GitHub（`docs/agents/issue-tracker.md`）——即 `/setup-matt-pocock-skills` 已跑过。
- 本机已安装 `gnhf` 和 `codebuddy` CLI，且 CodeBuddy 已登录（先手动跑一次 `codebuddy -p "hello"` 确认）。
- `$HOME/.gnhf/config.yml` 已登记 ACP 目标 `acp:codebuddy`。本机实测配置形态：

  ```yaml
  agent: acp:codebuddy
  acpRegistryOverrides:
    codebuddy: "/home/chjlxxc/.local/bin/codebuddy --acp --port 37539 --model auto --permission-mode acceptEdits"
  maxConsecutiveFailures: 3
  preventSleep: true
  ```

  路径与模型 ID 以本机 `codebuddy --help` 为准；权限用 `acceptEdits`，不要为省事改成 `bypassPermissions`。
- 至少一条验收命令在本机能跑。本仓库用 `npm run check`（`python3 -m unittest discover -s build/tests -v && npm test`，其中 `pretest` 会先跑 `npm run site` 生成 `dist/`）。

## 3. 白天：把工作变成 frontier 上的一张票

1. `/grill-with-docs` 把想法问清楚，顺手维护 `GLOSSARY.md` 与 ADR。
2. `/to-spec` 综合成规格，发布到 GitHub issue，打 `ready-for-agent` 标签。规格的 `Implementation Decisions` 段要写清将改哪些模块——这是夜里【允许改】路径的唯一来源。
3. `/to-tickets` 拆成 tracer-bullet 小票，每张标注 `Blocked by`（GitHub 原生 blocking 边）。拆票时按 `issue-tracker.md` 的约定登记阻塞关系。
4. **一张票 = 一夜的活。** 票太大就再拆。每晚从 frontier（所有 blocker 已 closed 的票）取一张派；早上验收并合并后，被它阻塞的票才进入 frontier。这实现了「依次派遣 ticket，但按依赖关系执行派遣」，也避免了多 worktree 并行带来的合并冲突。

**必须人工补的一步**：`/to-tickets` 刻意不写具体文件路径，而 gnhf 派活单的【允许改】必须写路径列表。派活前从 spec 的 `Implementation Decisions` 人工推导出具体路径，写进派活单；不要用票里的笼统描述代替。

## 4. 睡前：安全闸门（任一不过就不启动）

在仓库根目录按顺序跑，把输出留给后续验收：

```bash
cd /home/chjlxxc/CodeBuddy/kaishi-reading-quiz

# 1. 是 git 仓库 → 输出 true
git rev-parse --is-inside-work-tree

# 2. 工作区干净 → 必须无输出；有输出则停，由用户自己提交或 stash
git status --porcelain

# 3. 当前分支 → 记下来；用 --worktree 时不能在 gnhf/ 分支上
git branch --show-current

# 4. 最近提交 → 记下起点提交，早上回滚与 code-review 的 fixed point 要用
git log --oneline -5

# 5. 上限 → 命令中必须有 --max-iterations 或 --max-tokens，建议两个都有

# 6. 不推送 → 命令中不得出现 --push 或 --current-branch

# 7. 密钥 → 本仓库无 .env；若有，必须已被忽略
git check-ignore -q .env && echo ignored

# 8. 工具就绪 → 都有版本号，且参数在本机 --help 里查得到
gnhf --version
codebuddy --version
```

截至 2026-12-08 的本仓库检查：闸门 1、3、4、6、7、8 的配置面就绪；闸门 2 曾因 `AGENTS.md`、`TODO.md` 未提交而未过，用户已提交，复核时以 `git status --porcelain` 的实际输出为准；闸门 5 的上限在派活单里确定。`.gnhf/runs/` 尚不存在是正常的——它是运行后才生成，且 gnhf 会自动写进 `.git/info/exclude`，不会污染工作区。

**闸门拒绝话术按 `overnight-coding-loop/references/safety-gate.md` 原样使用。** 特别是：不替用户 stash、reset、删除任何文件；用户坚持不设上限或要求自动推送（尤其推到 main/master）时拒绝。

## 5. ticket → 派活单字段映射

派活单模板见 `overnight-coding-loop/references/prompt-templates.md`。映射如下：

| ticket / spec 来源 | 派活单字段 | 说明 |
|---|---|---|
| ticket 的 **What to build** | 【目标】 | 一条能验收的结果，不要写成步骤清单 |
| spec 的 **Implementation Decisions** | 【允许改】 | 人工推导出的路径列表；这是最容易漏的一步 |
| spec 的 **Out of Scope** + 架构约束（本仓库 `AGENTS.md` 的分层规则） | 【禁区】 | 明确写出不许碰的路径、锁文件、CI 配置 |
| 固定内容 | 【每轮规则】 | 一轮一小步，改完立刻跑验收命令；动手前先读相关文件和最近提交 |
| 本仓库 `npm run check` | 【验收命令】 | 必须按 `_shared/command-execution.md` 加超时、留存输出；默认 `timeout 180s`，若本机 e2e 实测更久则按实测值调整 |
| 固定内容 | 【安全】 | 不读、不改、不提交 `.env`、密钥、证书、令牌；不运行 `git push`；不改 git remote |
| ticket 的 **Acceptance criteria** + `git diff --stat` 范围 | 【完工标准】 → `--stop-when` | 写成一条命令或一次 diff 能判断真假的话，同时写清结果与范围 |
| ticket 的 **Blocked by** | 派活前置条件（不写进派活单正文） | 有未 closed 的 blocker 就不派这张票 |
| 固定内容 | 【卡住时】 | 别硬凑，把卡在哪、报错原文写进本轮说明，然后结束这一轮 |

完工标准的写法示例（照此风格，不要写「代码更整洁」这类无法判断的话）：

```text
npm run check 退出码为 0，且 git diff --stat main 只出现 src/ 和 test/ 下的文件
```

## 6. 启动命令模板

给用户的命令必须完整可复制，上限填具体数字，不留 `<...>` 占位：

```bash
cd /home/chjlxxc/CodeBuddy/kaishi-reading-quiz
GNHF_TELEMETRY=0 gnhf \
  --agent acp:codebuddy \
  --max-iterations 5 \
  --max-tokens 2000000 \
  --stop-when "npm run check 退出码为 0，且 git diff --stat 只出现第 5 节派活单【允许改】里的路径" \
  --prevent-sleep on \
  "<第 5 节填好的派活单全文>"
```

- `GNHF_TELEMETRY=0` 关闭匿名使用统计。
- 默认派到新分支 `gnhf/<目标缩写>`；每张票一条命令，从 main 启动，不用 `--worktree`。若确需同时派几件活，每条命令都加 `--worktree`，并在非 `gnhf/` 分支上启动——但这与「一张票一夜」的依次派遣策略冲突，只在明确知道要解决冲突时才用。
- 想限定总时长可在外面套 `timeout 8h`；到点会强行结束当前一轮，第二天要多看一眼 `git status`。
- 启动后告诉用户：改动在 `gnhf/` 分支上，运行记录在 `.gnhf/runs/<runId>/`。

## 7. 早上：验收顺序

**顺序：morning-review 清单 → `code-review` → 下结论。** `code-review` 放在亲自重跑验收命令**之后**，原因有三：

1. **fail fast**：验收命令红了直接返工，不浪费两轮并行 subagent 做深度审查——返工后代码会变，审查结论大概率过期。
2. **前置条件对齐**：`code-review` 要求 fixed point 可解析、diff 非空，这两点在步骤 2 已验证完。
3. **分层判定**：验收命令回答「能不能用」（行为层），`code-review` 回答「写得对不对、做对事没」（Standards + Spec 层）。先用行为层挡掉明显失败，再用质量层做精判——这一步恰好补上「测试绿但做错了」的盲区（Spec fail）。

### 步骤 1：循环还在跑吗

```bash
pgrep -fl 'gnhf|codebuddy' || echo "没有在跑"
```

在跑就先问用户要等它结束，还是在终端按一次 Ctrl+C（等当前一轮做完再停）。

### 步骤 2：分支、提交与改动范围

```bash
git status --short
git branch --list 'gnhf/*'
git log --oneline <起点提交>..<gnhf 分支>
git diff --stat <起点提交>..<gnhf 分支>
```

起点提交来自退出摘要的 `next steps`，或 `.gnhf/runs/<runId>/base-commit`。对照派活单的【允许改】和【禁区】，看改动有没有出界，尤其是依赖、锁文件、CI、像密钥的文件。

### 步骤 3：亲自重跑验收命令

切到 `gnhf` 分支，按 `_shared/command-execution.md` 重跑 `npm run check`（带超时、留存输出、记退出码）。**红了就停在返工判断，不进步骤 5。**

### 步骤 4：翻运行记录

- `.gnhf/runs/<runId>/notes.md`：每轮做了什么（循环自己写的，只作线索）
- `.gnhf/runs/<runId>/end-state.json`：怎么结束的、成功几轮、失败几轮
- `.gnhf/runs/<runId>/gnhf.log`：出错时看这里

记录里写「通过了」不等于通过，以步骤 3 为准。

### 步骤 5：`code-review`（仅当步骤 3 绿）

在 `gnhf` 分支上调用 `/code-review`：

- fixed point 用 `<起点提交>`（`base-commit`），它会捕获 `git diff <base-commit>...HEAD`。
- **把 spec / ticket 的路径或内容显式传给它。** gnhf 的提交说明以 `gnhf N:` 开头，不会带 `#123` 之类的 issue 引用，而 `/code-review` 默认从提交信息里找 spec 来源——不显式传就会漏掉 Spec 轴。
- 两轴结果分开看：Standards 过 / Spec 失败 = 测试绿但做错了；Spec 过 / Standards 失败 = 做对了但不合规范。任一轴有 finding 就写进返工单。

### 步骤 6：下结论

| 结论 | 判断依据 |
|---|---|
| **收工合并** | 步骤 3 全过、改动都在允许范围内、步骤 5 两轴无 finding、完工标准成立 |
| **返工再跑** | 方向对但没做完；或剩一个说得清的小问题；或 `code-review` 有 finding——写返工单再派 |
| **作废** | 改错方向、出界改动、测试红且不好修 |

合并、推送由用户本人做。可给参考命令（如 `git switch main && git merge --no-ff <gnhf 分支>`），但不替用户执行推送。

### 步骤 7：回滚做法（用户自己选）

- 整条分支不要：确认 main 没动后，用户自己 `git branch -D <gnhf 分支>`。
- 只要其中几个提交：`git cherry-pick <提交>` 到自己的分支。
- 合并后又不想要：`git revert -m 1 <合并提交>`，不要改写已推送过的历史。
- worktree 用完：`git worktree remove <路径>`。

### 收尾：`/retro`

票据收工后，在本次会话里跑 `/retro`，把夜间反复出现的问题（某类错误测试没抓到、某类改动总出界）变成环境改进：lint 规则、pre-commit hook、导航指针、编码标准。下一次派活的验收命令因此更强——两套 skill 不是简单叠加，而是互相加固。

## 8. 出问题时

循环报错退出、连续失败中止、token 用完、发现越界改动：**先停手，现场原样保留**。不删 `.gnhf/runs/`、分支或 worktree，不 `git reset --hard`，不清日志；把退出摘要、`end-state.json` 和日志位置交给用户。详见 `overnight-coding-loop/references/troubleshooting.md`。

## 9. 本仓库特有的注意点

- **验收命令**：`npm run check` 会先跑 Python unittest，再 `pretest`（`npm run site`）生成 `dist/`，最后 Playwright e2e。它依赖 `dist/` 的生成产物——`dist/` 被 gitignore，属于正常生成物，不要把它写进【允许改】。
- **`dist/` / `node_modules/` / `test-results/` / `playwright-report/` / `blob-report/`** 均已在 `.gitignore`，不会因运行验收命令而污染工作区。
- **`.scratch/`** 已被 gitignore。若 `/implement` 或子任务需要写本地进度文件，放这里，不影响闸门 2 的干净检查。
- **新 worktree 先 `npm ci`**：Playwright 的 `devDependencies` 不会随 worktree 自动出现。
- **样式约束**：改前端样式时先读 `docs/adr/0006-material-design-baseline.md`，新 CSS 只引用角色层令牌；这条写进派活单的【禁区】或【每轮规则】。
- **提交边界**：`data/` 提交，`dist/` 不提交。派活单的完工标准若涉及 `git diff --stat`，按这个边界判断。
