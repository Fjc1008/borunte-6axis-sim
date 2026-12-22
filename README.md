# 六轴机器人交互式 3D 实训工作站

面向工业机器人教学的零依赖 3D 交互式课件（原型：伯朗特 BRTIRXZ1005A），集成六轴结构观察（含爆炸图、工作空间点云与自定义 TCP）、示教器联动与读图、14 条 NBT 指令离线编程仿真、7 套精校范例 + 4 个物理拓展工位、6 项 100 分制实训闯关、9 题自测及局域网课堂同步。

- 在线体验（GitHub Pages）：<https://fjc1008.github.io/borunte-6axis-sim/>
- 源码与 Release 发布页：<https://github.com/Fjc1008/borunte-6axis-sim>

## 在线访问（GitHub Pages）

在支持 WebGL 的 Edge 或 Chrome 中打开上述在线地址即可，无需下载或安装。GitHub Pages 仅托管静态 `index.html`，**不运行 Node.js，也不提供局域网课堂服务**；手机扫码加入、大屏同步、共享区与作业提交箱需在教师电脑上运行本地局域网服务。

## 单机体验

下载并解压仓库代码或 Release 包，用新版 Edge 或 Chrome 直接打开 `index.html` 即可离线运行全部 3D 示教、7 套范例、4 个物理拓展工位、实训闯关与自测。

## 局域网课堂模式

双击根目录 `启动局域网课堂模式.bat`（纯原生 Windows CMD 脚本，不依赖 PowerShell，兼容 Windows 7–11）：

1. **已安装 Node.js 的教师机**：自动检索系统 Node.js 并启动本地局域网服务；教师与学生连接同一可信局域网，点击页面右上角「扫码」即可加入。
2. **未安装 Node.js 的电脑（免安装便携运行）**：
   - 前往本仓库 [Releases](https://github.com/Fjc1008/borunte-6axis-sim/releases) 下载带便携运行环境的离线包，或自行将 Windows 64 位 `node.exe` 放入 `服务支持/` 目录，脚本会优先调用 `服务支持/node.exe` 直接开启课堂服务；
   - 若本机既无系统 Node.js 也无便携 `node.exe`，脚本会自动回退打开单机免安装版 `index.html`，不会报错中断。

> 排查提示：连接失败时请检查 Windows 防火墙是否允许 `node.exe` 访问「专用网络」。关闭黑色服务窗口即可结束课堂。

学生可切换独立练习，在「程序模拟 → 程序与共享」提交程序、示教点与练习成绩；教师可筛选班级、载入大屏点评、一键返回教师草稿、导出成绩 CSV 及备份全班作业。课堂记录写入 `服务支持/` 目录（已被 `.gitignore` 忽略），分享公开包时请勿附带这些运行数据。

## 目录结构

```text
├── index.html                      # 单文件 3D 交互课件（GitHub Pages 入口）
├── 启动局域网课堂模式.bat            # Windows 纯 CMD 一键启动脚本（优先便携 node.exe）
├── 服务支持/
│   └── 局域网服务.cjs               # 零依赖 Node.js 局域网课堂服务（SSE 实时同步）
├── LICENSE                         # MIT 许可与第三方声明
├── README.md
├── .gitignore                      # 忽略 node.exe、运行时数据与个人参赛材料
└── .nojekyll                       # 跳过 GitHub Pages 的 Jekyll 构建
```

## 操作与边界说明

- **快捷键（程序模拟页）**：`F5` 运行、`F10` 单步、`Esc` 停止、`Ctrl+S` 保存到当前浏览器；跨设备转移程序请使用 JSON 导出/导入。
- **共用设备提示**：换人前请先导出实训报告，再点击「重新练习」。
- **脱敏与边界**：本体与控制器铭牌采用脱敏 SVG 教学示意图，不含真实设备序列号；`±30°` 为教学演示区间，离散碰撞检查与工作空间点云用于教学演示，不替代实际产线离线仿真与安全放行依据。

## 更新日志（v1.1.2）

- 修复 Node.js 16+ 下 SSE `req.on('close')` 提前触发与 `/api/info` 竞态覆盖导致的在线人数显示异常（改为 `res.once('close')` + 单调 `presenceSeq` 序号 + `pagehide` 主动释放 + 10 秒心跳清理）。
- 将 `启动局域网课堂模式.bat` 重写为纯原生 CMD（GBK + CRLF，彻底移除 PowerShell 依赖），支持优先调用便携版 `服务支持/node.exe`。
- 清理服务端候选文件路径冗余，并为作业提交箱加入 500 条安全容量上限。
