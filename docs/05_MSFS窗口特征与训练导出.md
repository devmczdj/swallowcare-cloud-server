# MSFS v1.0 窗口特征与训练导出

**联调范围**　上位机完成标定、分窗、特征计算和离线复核。服务器接收特征，核对格式与完整性，按已复核的时间区间生成训练标签，按机构控制导出。这里没有新增滤波、事件识别、评分或模型训练。原始 ADC、波形、录音、视频和对应身份表留在本地。

## 先跑一次模拟

在仓库根目录执行。已有虚拟环境也要安装更新后的依赖。以下命令适用于 macOS 与 Linux。

```bash
./start_server.sh --setup
backend/.venv/bin/python -m pip install -r backend/requirements.txt
cd backend
.venv/bin/python -m scripts.msfs_demo scripts/runtime/full-demo
.venv/bin/python -m scripts.read_msfs_training scripts/runtime/full-demo/L2.parquet --allow-simulated
```

演示使用独立临时 SQLite、虚构设备、临时科研账号和仅监听 127.0.0.1 的 HTTPS 服务。证书只用于本次进程。它不连接已启动的工作台或生产库。输出目录必须为新目录，重复运行请换名。

| 文件 | 如何使用 |
| --- | --- |
| `task.json` | 一份模拟任务文件。上位机可按此结构输出 |
| `L2.parquet`、`L2.jsonl` | 同一份逐窗数据，保留未标注窗、作废窗及缺失原因 |
| `L2_labeled.parquet` | 只含 `loss_mask=1` 的已标注窗 |
| `L3.parquet`、`L3.jsonl` | 每个已提交事件一行，可含分模态边界、峰簇和事件特征 |
| `verification.json` | 上传回执、导出行数、SHA-256、标签分布及临床与原件表检查 |

默认 1 秒共 334 行，含 202 个已标注窗、116 个未标注窗、16 个作废窗，对应一个模拟事件。可在 `backend/` 下运行以下两种变体。

```bash
.venv/bin/python -m scripts.msfs_demo scripts/runtime/five --duration-ms 55303
.venv/bin/python -m scripts.msfs_demo scripts/runtime/legacy --schema msfs-v1.0-compact --legacy
```

第一条用模拟的 5 个事件验证较长记录，预期共 22,054 个窗口。第二条用非整数实测率模拟旧板。所有示值仅用来验证数据流，不反映硬件、人体或模型表现。

## 上位机提交什么

在本地服务查看 `GET /api/v1/workstation/msfs/contract` 可获取字段名、类型、单位、七组窗口、精简版列序和 L3 字典。`/docs` 提供请求模型。单任务文件采用 UTF-8 JSON。一个任务可以含多次试次，一次试次可以有零到多个事件。

| 字段 | 约定 |
| --- | --- |
| `subject_id`、`session_id`、`record_id` | 保留 S01、S02 等研究编号的前导零。会话号关联一次到访。记录号可保留 `Record_S01_DRY_20300102_120001` 形式。文件名中的人、任务须与字段一致，不据此推断采样时间 |
| `capture_uid` | 小写 UUID，每次采集新建一次，写入本地文件。重试沿用，同一秒重测也要换号 |
| `condition`、`trials` | 各试次有独立 `trial_id` 和一致的 `task_code`。干吞咽用 `DRY`，水量留空或为 0。按实记录剂量或质地 |
| `source_kind` | 必填 `device`、`simulated` 或 `external`。禁用模拟样例冒充实采 |
| `record_length_ns`、`started_at` | 记录内部按同一设备相对时间轴使用整数纳秒。日历时间需带时区，不确定时省略 |
| `profile_id`、`config_id`、`algorithm_version` | 分别定位采集配置、处理配置和提取程序。滤波、重采样、阈值或算法有变化时更新版本。可附 `preprocess_id` 与 `hardware_rev` |
| `channels` | 每路携带 `nominal_hz`、`sample_rate_hz`、`processing_hz`，分别表示标称、实测、计算使用的采样率。实测未知可空。旧板显式设 `hardware_profile=legacy` 并填写各路实测值。各路记录 `clock_id`、`sync_status`，可提供 `t0_ns`、`end_ns` 和同步误差 |
| `markers`、`annotations` | 按键只有粗定位作用。已确认事件、经核实背景、作废和不确定区间分别放在 `events`、`reviewed_backgrounds`、`exclusions`、`uncertain`。`bursts` 记录模态内峰簇。只有按键时允许空标注 |
| `windows` | 每个 `channel + window_kind` 独立从 `win_idx=0` 递增。记录起止、首样本索引、首个有效采样时刻、预计点数和有效点数。`features` 仅含该组的字典字段，空值在 `invalid_features` 提供一一对应的原因 |

两个 sEMG 通道标称各 1000 Hz，PVDF 128 Hz，音频 16000 Hz。上位机按板卡、增益和零点把肌电换算成 μV。实采上传物理单位肌电特征时提供 `calibration_id`，可附 `adc_scale_uv_per_lsb`。缺少标定时这些特征填 `null` 并标 `no_cal`。旧流式接口的占位参数不用于 MSFS。

### 分窗与字段

| 通道 | 窗型 | 窗长 / 步长（ms） | 完整 1 秒行数 | 常规全量字段数 |
| --- | --- | --- | ---: | ---: |
| EMG1、EMG2 | `emg_time` | 50 / 20 | 每路 48 | 每路 9 |
| EMG1、EMG2 | `emg_freq` | 250 / 20 | 每路 38 | 每路 13 |
| PVDF | `pv_stat` | 250 / 20 | 38 | 7 |
| PVDF | `pv_dyn` | 500 / 20 | 26 | 1 |
| Audio | `audio_short` | 25 / 10 | 98 | 34 |

以通道 `t0_ns` 为原点，按时间步长生成左闭右开区间 `[start_ns, end_ns)`。只发送结束时刻不超过通道末尾的完整窗，末尾不补样。保留原始文件。实际取点按设备时间戳定位。128 Hz 的 PVDF 第二个统计窗起点为 20 ms，首个采样时刻可为 23.4375 ms。窗内缺采仍须保留窗序、质量标志和有效点数。无有效点的窗全部特征为空。有效数值 0 原样保留。

- `msfs-v1.0-full` 为常规全量。双路和频带展开后共 86 个 L2 字段，包含按频带展开的 BP、RBP、64 项 Mel 与 LogMel、13 项 MFCC 与 DeltaMFCC 等。相对功率的通用定义不重复存一份。可省略的派生量保留字段并用 `null` 和 `not_computed` 说明。
- `msfs-v1.0-compact` 为精简版。43 个标量或数组字段中，MFCC 展开成 C0 至 C12 后共 55 维。不同窗型先按各自步长保存，训练端如需融合，应按时间对齐。
- `msfs-v1.0-full-spectrum` 另含 `Audio_STFT` 的 257 对实部和虚部。复频谱含有可用于还原声音的相位信息。SDK 限本机模拟，服务端禁用实采和生产环境的该模式。
- L3 支持 48 个分通道事件特征字段，允许仅提交已知的子集。标签规则不要求预先得到全部事件特征。

## 如何上传、重试和补标

使用 [上位机上传工具](../backend/sdk/msfs_uploader.py) 时，从 `backend/` 运行。调用方通过环境变量 `WORKSTATION_API_KEY` 提供网关密钥。设备必须已登记到有效机构，且工位与设备登记一致。健康志愿者无需建患者档案。下例要求本机测试服务已在运行，编号需换成测试库中的登记值。

```bash
.venv/bin/python -m sdk.msfs_uploader scripts/runtime/full-demo/task.json \
  --api http://127.0.0.1:8000 --device-sn NS-0125 --workstation-id PC-WS-LAB-01
```

工具默认要求 HTTPS，仅本机模拟允许 HTTP。发送前整份校验，拒绝未知字段、原始样本和重复 JSON 键。每个请求使用 `X-Workstation-Key`、`X-Device-SN`、`X-Workstation-ID`，SDK 还发送请求体 `X-Content-SHA256`。下面的路径均相对 `/api/v1/workstation/msfs`。

| 方法与路径 | 请求与效果 |
| --- | --- |
| `POST /records` | 任务文件去掉 `windows`。返回 `receiving` 与应收行数。重复登记同一文件可获得已收批次摘要 |
| `PUT /records/{capture_uid}/windows` | `{"rows":[...]}`，每批同一通道同一窗型，按 128 行对齐，各组最后一批允许少于 128 行。每个 JSON 请求最多 4 MiB。批次可乱序，内容相同重传不会增加行数 |
| `POST /records/{capture_uid}/complete` | 空请求体。七组计数通过才标记 `complete`。缺批返回 409 和分组差异 |
| `PUT /records/{capture_uid}/annotations/{revision}` | 从版本 2 起提交完整标注快照，保留历史。只改标注时无需重传窗口。清空的区间不会从前一版继承 |

网络中断后重新提交同一任务文件即可。摘要匹配的批次被跳过。已用编号对应不同内容时返回 409。上传工具不读取旧的原件队列。旧 `/workstation/results/ingest`、`/streams` 和原件存储服务继续承担既有业务，不要把研究文件交给旧上传程序。

## 科研账号如何导出

所属机构有效的 `researcher` 或 `admin` 通过 `POST /api/v1/auth/login` 获取 JWT，使用 `Authorization: Bearer <jwt>`。下面路径相对 `/api/v1/hospital/research/msfs`。默认只查 `source_kind=device`，模拟任务要显式选择 `simulated`。禁用跨机构读取。

- `GET /records?source_kind=simulated&subject_id=S98` 只列完整记录，支持 `limit` 和 `offset`。
- `GET /records/{capture_uid}?source_kind=simulated` 查看各路实际采样率、标定和任务条件。
- `GET /export?source_kind=simulated&capture_uid=<uuid>&level=L2&fmt=parquet` 返回训练文件。可切换 `level=L3` 或 `fmt=jsonl`。指定 `revision=1` 可复现首版标注，默认使用最新版本。加 `labeled_only=true` 只取已标注数据。
- 重复 `capture_uid` 参数可以合并至多 32 份兼容任务，单次最多 200 万个窗口。来源、字段版本、采集与处理配置、处理采样率、算法及标注规则应一致。返回头 `X-MSFS-Rows` 和 `X-Content-SHA256` 可用于核对。服务器先验证数据再发送文件。

### 训练输入与标签

以单个经人工确认的完整吞咽事件与窗口的交集时长除以窗长，达到 50% 且无歧义时标正。50 ms 窗重叠 25 ms 恰好达标。负样本要求整窗位于已复核的背景或干扰段。中心点、评测 IoU 和按键均不参与判定。未复核、边界模糊、事件冲突或时钟未对齐的窗口留作 `unlabeled`。作废和无有效采样的窗口标 `excluded`。这两类均为 `label=null`、`loss_mask=0`，不得把它们当作负样本。

[读取示例](../backend/scripts/read_msfs_training.py) 只依赖 PyArrow。按受试者分训练集与验证集，输入只用同组 `features`。标识、时间和标注用于分组、对齐或监督。不同组没有按行拼接的约定。

```python
from pathlib import Path
from scripts.read_msfs_training import examples

rows = examples(Path("scripts/runtime/full-demo/L2.parquet"), "EMG1", "emg_time", allow_simulated=True)
subject, inputs, target, provenance = next(rows)
print(subject, sorted(inputs), target, provenance["start_ns"])
```

Parquet 的 `features` 是各窗型字段的并集，未适用的列为空。JSONL 每行只列适用字段。缺测原因看 `invalid_features`，列定义看 Parquet 元数据 `msfs` 或字典接口。模拟文件只用于验证接口、读取与标签逻辑。真实数据的标定、传感器时间同步和事件起止仍由上位机及复核人员负责。

数据库升级参考[迁移说明](../backend/sql/README.md)。不要向公开仓库提交真实数据、标注、特征、密钥或导出文件。
