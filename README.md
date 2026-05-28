# MiMo Dialogue Workflow

一个本地工作流项目：把对白按句子送入 MiMo V2.5 TTS 生成语音片段，再用 FFmpeg 合并成完整音频。项目包含一个类似 n8n / workflow 的可视化网页，以及一个可直接命令行运行的工作流脚本。

作者：1parado、Codex

## 目录

```text
.
├── workflow.json              # 工作流配置：台词、音色、输出路径、合并参数
├── scripts/
│   └── run_workflow.py        # 命令行执行器
└── web/
    ├── server.py              # 本地 Web 控制台
    └── static/                # 零依赖前端
```

## 环境

需要：

- `MIMO_API_KEY`：MiMo 开放平台 API Key
- Python 3
- FFmpeg
- MiMo TTS skill：默认会自动查找以下目录
  - `C:\Users\李家乐\.agents\skills\mimo-v2-5-tts`
  - `C:\Users\李家乐\.codex\skills\mimo-v2-5-tts`

如果 skill 不在默认路径，可以设置：

```powershell
$env:MIMO_SKILL_DIR="C:\path\to\mimo-v2-5-tts"
```

## 启动可视化工作台

```powershell
python web\server.py
```

打开：

```text
http://127.0.0.1:7860
```

网页里可以编辑每句话、音色、导演提示词、输出文件名，然后点击 `Run`。生成结果默认在 `outputs/demo/`。

## 命令行运行

```powershell
python scripts\run_workflow.py workflow.json
```

## 配置说明

`workflow.json` 的 `defaults` 是默认参数，每条 `lines` 可以覆盖它。

常用字段：

- `engine`: `preset`、`voicedesign`、`voiceclone`
- `voice`: 预置音色，如 `冰糖`、`茉莉`、`苏打`、`白桦`、`Mia`
- `context`: 自然语言控制 / 导演模式
- `pause_ms`: 句子之间插入静音毫秒数
- `merge.output`: 合并后的文件名

`voiceclone` 额外需要在对应台词或默认配置里设置 `voice_file`。
