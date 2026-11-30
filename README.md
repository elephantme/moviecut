# MovieCut

MovieCut 是一款使用 Electron、React、TypeScript 和 FFmpeg 构建的桌面视频剪辑器，带中文界面和内置演示项目。

## 功能

- 从文件管理器拖入视频、图片和音频，或通过素材库导入。
- 在主轨上拼接和排序片段，拖动边缘裁切，在播放头处切割，并撤销或重做编辑。
- 调整片段速度、缩放、旋转和音量，添加背景音乐与文字。
- 自动保存草稿，可将工程另存为 `.moviecut` 文件。
- 将时间轴导出为 H.264/AAC MP4，可选画面比例、分辨率和帧率。

## 从源码运行

在安装了 Git 和 Node.js 22.12 或更高版本的环境中运行下列命令。

```sh
git clone https://github.com/elephantme/moviecut.git
cd moviecut
npm ci
npm start
```

首次启动会加载内置的「海岸公路」示例，可以直接在时间轴练习裁切、排序和导出。保存的工程文件记录素材路径，移动工程时也要保留源素材。

## 打包 macOS 安装镜像

在 macOS 上运行 `npm run package:mac`。生成的 `.dmg` 位于 `release/`，适用于打包机器的 CPU 架构。打开镜像，将 MovieCut 拖入「应用程序」。默认构建使用临时签名，供本地测试。

## 贡献

欢迎通过 GitHub Issue 反馈问题或提出功能建议。报告问题时，请附上操作系统、MovieCut 版本和复现步骤。提交 Pull Request 前运行 `npm run build`，并说明改动和验证结果。

## 许可证

MovieCut 使用 [MIT 许可证](LICENSE)。Electron 和 FFmpeg 等第三方依赖适用各自的许可证。内置海岸演示画面与应用图标由 ImageGen 生成，演示音频由合成音源制作。
