# Debug Session: molecule-collab-bugs

**Status:** [OPEN]
**Created:** 2026-06-11
**Symptoms:**
1. 两用户同时旋转分子 → 原子位置跳跃/坐标 NaN
2. 新加入用户收不到历史 PDB，只能看到默认分子
3. 断开重连 → 用户 ID 重复，房间映射混乱

---

## Hypotheses (可证伪)

| # | Hypothesis | Predicted Evidence | Test Point |
|---|---|---|---|
| H1 | `setupListeners` 在重连时重复注册，导致同一事件被处理 N 次，transform 叠加/错乱 | 日志中同一个 transform 事件出现多次，带有相同 timestamp | client `socket.on('transform:update')` 次数统计 |
| H2 | 欧拉角竞态：A 发送 `rotation.x`，B 发送 `rotation.y`，服务端用最后写入者覆盖，中间状态不合法（gimbal lock → NaN） | 服务端 transform 更新日志显示：同一 100ms 窗口内有两个不同 socket.id 的写入，写入值分量不一致 | server `transform:update` handler |
| H3 | Socket.io 默认重连（reconnection:true）触发后，客户端未重新 `joinRoom`，但服务端的旧 user 条目残留 | server 日志中显示 disconnect 后 <3s 内同一个 user 重新 connect，但 room.users 有两条对应同一名用户的 socket.id | server `disconnect` + `connection` 时间差 |
| H4 | `room:state` 事件在客户端 `setupListeners` 注册**之前**到达，被丢弃 | client 日志顺序：收到 `room:state` → 然后才执行 `setupListeners()`（或 setupListeners 执行完但 room:state 已错过） | client `connect` 回调时序 |
| H5 | 大 molecule 对象序列化超过 Socket.io 单消息阈值，room:state 发送失败但无错误 | server 发送 room:state 后，molecule.atoms.length > N，客户端 molecule 字段为 null | server room:state payload 大小日志 |

---

## Phase 1: 插桩收集证据

### Instrumentation Plan
- **客户端 collab-client.ts**: 
  - 记录每个事件收到的次数和顺序
  - 记录 setupListeners 调用次数
  - 检测 transform 值是否有 NaN（在 onTransformUpdate 回调前检查）
- **服务端 socket-handler.ts**:
  - 记录 transform:update 竞态窗口检测（同房间 <16ms 两次写入）
  -  记录 disconnect → reconnect 的时间差和用户信息
  -  记录 room:state 发送时 molecule 是否为 null，以及序列化字节数

---

## Phase 2: 证据分析

*(待插桩后填写)*

| Hypothesis | Status | Evidence Ref |
|---|---|---|
| H1 | ? | |
| H2 | ? | |
| H3 | ? | |
| H4 | ? | |
| H5 | ? | |

---

## Phase 3: 修复 & 验证

*(待确认根因后填写)*

---

## Post-Fix Checklist

- [ ] 原子不再出现 NaN / 跳跃
- [ ] 新加入用户能看到历史分子
- [ ] 重连后无重复用户
- [ ] 延迟仍 < 200ms
