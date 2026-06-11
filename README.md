# 3D分子结构实时协作展示工具

基于 Three.js + WebAssembly + Socket.io 的多人实时协作分子可视化平台。

## 技术栈

- **前端**: Vite + Three.js + Socket.io-client
- **后端**: Node.js + Express + Socket.io
- **计算层**: WebAssembly (AssemblyScript) - 力场计算、旋转矩阵运算
- **数据格式**: PDB (Protein Data Bank)

## 功能特性

- 3D分子球棍模型渲染
- 多人实时协作（旋转、平移、原子高亮同步）
- WebAssembly 加速计算（力场、旋转矩阵）
- PDB 文件上传与校验
- 房间管理与用户状态同步
- 端到端延迟 < 200ms

## 快速开始

```bash
# 安装依赖
npm install

# 构建 WebAssembly 模块
npm run build:wasm

# 启动开发服务器（前后端同时启动）
npm run dev
```

## 项目结构

```
.
├── client/      # 前端应用 (Vite + Three.js)
├── server/      # 后端信令服务器 (Node.js + Socket.io)
└── wasm/        # WebAssembly 计算模块 (AssemblyScript)
```
