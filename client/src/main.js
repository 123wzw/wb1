import './styles.css';
import { MoleculeRenderer } from './molecule-renderer';
import { CollabClient } from './collab-client';
import { SessionRecorder, SessionPlayback } from './session-recorder';
const collab = new CollabClient();
let renderer = null;
let currentMolecule = null;
let currentUsers = [];
const recorder = new SessionRecorder({ transformThrottleMs: 60 });
let lastRecordingSnapshot = null;
let playback = null;
function $(id) {
    return document.getElementById(id);
}
function showToast(msg, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = msg;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 3000);
}
function updateStatusBar(connected, latency = 0, roomId, users) {
    const statusConn = $('status-connected');
    const statusLat = $('status-latency');
    const statusRoom = $('status-room');
    const statusUsers = $('status-users');
    statusConn.textContent = connected ? '● 已连接' : '○ 未连接';
    statusConn.className = `status-item ${connected ? 'ok' : 'bad'}`;
    if (latency > 0) {
        const level = latency < 80 ? 'ok' : latency < 150 ? 'warn' : 'bad';
        statusLat.textContent = `延迟: ${latency.toFixed(0)}ms`;
        statusLat.className = `status-item ${level}`;
    }
    if (roomId) {
        statusRoom.textContent = `房间: ${roomId}`;
        statusRoom.style.display = '';
    }
    else {
        statusRoom.style.display = 'none';
    }
    if (typeof users === 'number') {
        statusUsers.textContent = `用户: ${users}`;
        statusUsers.style.display = '';
    }
    else {
        statusUsers.style.display = 'none';
    }
}
function updatePerfStatus(fps, mode, atomCount, bondCount) {
    const fpsEl = document.getElementById('status-fps');
    const modeEl = document.getElementById('status-mode');
    const atomEl = document.getElementById('status-atoms');
    if (fpsEl) {
        const lvl = fps >= 45 ? 'ok' : fps >= 22 ? 'warn' : 'bad';
        fpsEl.className = `status-item ${lvl}`;
        fpsEl.textContent = `FPS: ${fps}`;
    }
    if (modeEl) {
        const lvl = mode === 'ballstick' ? 'ok' : mode === 'instanced' ? 'warn' : '';
        modeEl.className = `status-item ${lvl ? lvl : 'muted'}`;
        const label = mode === 'ballstick' ? '球棍' : mode === 'instanced' ? '实例化' : mode === 'points' ? '点云' : '自动';
        modeEl.textContent = `渲染: ${label}`;
    }
    if (atomEl) {
        atomEl.className = 'status-item';
        atomEl.textContent = `⚛ ${atomCount} / 🔗 ${bondCount}`;
    }
}
function renderUserList(users, myId) {
    const list = $('user-list');
    list.innerHTML = '';
    currentUsers = users;
    for (const u of users) {
        const item = document.createElement('div');
        item.className = 'user-item' + (u.id === myId ? ' me' : '');
        const color = document.createElement('span');
        color.className = 'user-color';
        color.style.background = u.color;
        const name = document.createElement('span');
        name.className = 'user-name';
        name.textContent = u.name + (u.isHost ? ' 👑' : '') + (u.id === myId ? ' (我)' : '');
        item.appendChild(color);
        item.appendChild(name);
        list.appendChild(item);
    }
    $('user-count').textContent = `${users.length}`;
}
function updateMoleculeInfo(mol) {
    const info = $('molecule-info');
    if (!mol) {
        info.innerHTML = '<span class="muted">暂无分子数据</span>';
        return;
    }
    const elements = new Set(mol.atoms.map(a => a.element));
    info.innerHTML = `
    <div class="mol-meta">
      <div class="mol-name">${escapeHtml(mol.name)}</div>
      <div class="mol-stats">
        <span>⚛ ${mol.atoms.length} 原子</span>
        <span>🔗 ${mol.bonds.length} 键</span>
        <span>🧪 ${Array.from(elements).join(', ')}</span>
      </div>
    </div>
  `;
}
function escapeHtml(s) {
    return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
async function initCollab() {
    try {
        await collab.connect({
            onUserJoined: (user) => {
                showToast(`${user.name} 加入了房间`, 'info');
                recorder.recordUserJoined(user);
                const users = [...currentUsers, user];
                renderUserList(users, collab.getUserId());
                updateStatusBar(true, undefined, collab.getRoomId(), users.length);
            },
            onUserLeft: (userId) => {
                const user = currentUsers.find(u => u.id === userId);
                if (user)
                    showToast(`${user.name} 离开了房间`, 'info');
                recorder.recordUserLeft(userId, user?.name);
                const users = currentUsers.filter(u => u.id !== userId);
                renderUserList(users, collab.getUserId());
                updateStatusBar(true, undefined, collab.getRoomId(), users.length);
            },
            onRoomState: (state) => {
                renderUserList(state.users, collab.getUserId());
                updateStatusBar(true, undefined, collab.getRoomId(), state.users.length);
                if (state.transform && renderer)
                    renderer.setTransform(state.transform);
                if (state.highlightedAtoms && renderer)
                    renderer.setHighlightedAtoms(state.highlightedAtoms);
                if (state.molecule) {
                    currentMolecule = state.molecule;
                    renderer?.loadMolecule(state.molecule);
                    updateMoleculeInfo(state.molecule);
                    recorder.recordMolecule(state.molecule, collab.getUserId());
                }
            },
            onTransformUpdate: (transform) => {
                renderer?.setTransform(transform);
            },
            onAtomsHighlight: (atomIds) => {
                renderer?.setHighlightedAtoms(atomIds);
                updateHighlightInfo(atomIds);
            },
            onMoleculeUpdate: (molecule) => {
                currentMolecule = molecule;
                renderer?.loadMolecule(molecule);
                updateMoleculeInfo(molecule);
                recorder.recordMolecule(molecule, collab.getUserId());
                showToast(`分子已更新: ${molecule.name}`, 'success');
            },
            onError: (msg) => {
                showToast(msg, 'error');
            },
            onLatencyUpdate: (latency) => {
                updateStatusBar(collab.isConnected(), latency, collab.getRoomId(), currentUsers.length);
            },
        });
        updateStatusBar(true);
        showToast('服务器连接成功', 'success');
        return true;
    }
    catch (err) {
        showToast('连接服务器失败: ' + err.message, 'error');
        updateStatusBar(false);
        return false;
    }
}
function updateHighlightInfo(atomIds) {
    const el = $('highlight-info');
    if (atomIds.length === 0) {
        el.style.display = 'none';
        return;
    }
    el.style.display = '';
    el.innerHTML = `<span class="muted">高亮 ${atomIds.length} 个原子:</span> #${atomIds.slice(0, 5).join(', #')}${atomIds.length > 5 ? '...' : ''}`;
}
async function joinOrCreateRoom() {
    const roomInput = $('room-input');
    const nameInput = $('name-input');
    if (!nameInput.value.trim()) {
        showToast('请输入昵称', 'error');
        return;
    }
    try {
        $('join-btn').textContent = '加入中...';
        const result = await collab.joinRoom(roomInput.value.trim() || undefined, nameInput.value.trim());
        if (result.success) {
            roomInput.value = result.roomId;
            $('room-info').style.display = '';
            $('room-id-display').textContent = result.roomId;
            $('copy-room-btn').onclick = () => {
                navigator.clipboard.writeText(result.roomId);
                showToast('房间号已复制', 'success');
            };
            if (result.isHost) {
                showToast(`已创建房间 ${result.roomId}`, 'success');
            }
            else {
                showToast(`已加入房间 ${result.roomId}`, 'success');
            }
        }
        else {
            showToast('加入房间失败', 'error');
        }
    }
    catch (err) {
        showToast(err.message || '加入失败', 'error');
    }
    finally {
        $('join-btn').textContent = '加入 / 创建房间';
    }
}
async function handleFileUpload(file) {
    if (!collab.getRoomId()) {
        showToast('请先加入房间', 'error');
        return;
    }
    if (!file.name.toLowerCase().endsWith('.pdb')) {
        showToast('仅支持 .pdb 文件', 'error');
        return;
    }
    try {
        $('upload-label').textContent = '上传中...';
        const result = await collab.uploadPDB(file);
        if (result.success) {
            showToast(`上传成功: ${result.molecule.atomCount} 个原子`, 'success');
        }
        else {
            showToast(result.error || '上传失败', 'error');
        }
    }
    catch (err) {
        showToast(err.message || '上传失败', 'error');
    }
    finally {
        $('upload-label').textContent = '上传 PDB 文件';
    }
}
async function loadSample(name) {
    if (!collab.getRoomId()) {
        showToast('请先加入房间', 'error');
        return;
    }
    try {
        await collab.loadSample(name);
    }
    catch (err) {
        showToast(err.message || '加载示例失败', 'error');
    }
}
async function init() {
    const app = $('app');
    app.innerHTML = `
    <div class="layout">
      <aside class="sidebar">
        <div class="logo">
          <span class="logo-icon">🧬</span>
          <div>
            <div class="logo-title">MolCollab</div>
            <div class="logo-sub">3D 分子协作平台</div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-title">🏠 房间</div>
          <div class="field">
            <label>昵称</label>
            <input id="name-input" class="input" placeholder="你的昵称" maxlength="20" />
          </div>
          <div class="field">
            <label>房间号 <span class="muted">(留空创建新房间)</span></label>
            <input id="room-input" class="input" placeholder="房间 ID" maxlength="8" />
          </div>
          <button id="join-btn" class="btn btn-primary">加入 / 创建房间</button>

          <div id="room-info" class="room-info" style="display:none;margin-top:12px">
            <div class="muted">当前房间:</div>
            <div class="room-id-row">
              <code id="room-id-display"></code>
              <button id="copy-room-btn" class="btn btn-xs">复制</button>
            </div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-title">📦 分子数据</div>
          <div id="molecule-info" class="molecule-info">
            <span class="muted">暂无分子数据</span>
          </div>

          <label id="upload-label" class="btn btn-upload">
            📁 上传 PDB 文件
            <input id="file-input" type="file" accept=".pdb,chemical/x-pdb" hidden />
          </label>

          <div class="panel-subtitle">示例分子</div>
          <div class="sample-grid">
            <button class="sample-btn" data-sample="caffeine">☕ 咖啡因</button>
            <button class="sample-btn" data-sample="ethanol">🍺 乙醇</button>
            <button class="sample-btn" data-sample="water">💧 水</button>
          </div>
        </div>

        <div class="panel">
          <div class="panel-title">🎮 操作</div>
          <div class="hint-list">
            <div class="hint"><kbd>左键</kbd> 旋转</div>
            <div class="hint"><kbd>右键</kbd> 平移</div>
            <div class="hint"><kbd>滚轮</kbd> 缩放</div>
            <div class="hint"><kbd>点击</kbd> 高亮原子</div>
            <div class="hint"><kbd>Shift+点击</kbd> 多选</div>
            <div class="hint"><kbd>悬停</kbd> 标注元素</div>
          </div>
          <button id="reset-view-btn" class="btn">重置视角</button>
          <button id="fit-view-btn" class="btn">适配视图</button>
        </div>

        <div class="panel">
          <div class="panel-title">⚙ 显示选项</div>
          <div class="field checkbox-field">
            <label><input id="labels-toggle" type="checkbox" checked /> 悬停显示原子标注</label>
          </div>
          <div class="field">
            <label>渲染模式</label>
            <select id="render-mode-select" class="input">
              <option value="auto">自动（推荐）</option>
              <option value="ballstick">球棍模型</option>
              <option value="instanced">实例化（中等）</option>
              <option value="points">点云（大分子）</option>
            </select>
          </div>
          <div class="field checkbox-field">
            <label><input id="dpr-toggle" type="checkbox" checked /> 交互时动态降分辨率</label>
          </div>
        </div>

        <div class="panel">
          <div class="panel-title">🎬 录制会话</div>
          <div class="row-group">
            <button id="rec-start-btn" class="btn btn-record">🔴 开始录制</button>
            <button id="rec-pause-btn" class="btn" style="display:none">⏸ 暂停</button>
            <button id="rec-stop-btn" class="btn btn-danger" style="display:none">⏹ 停止</button>
          </div>
          <div class="row-group">
            <button id="rec-marker-btn" class="btn" disabled>📍 插标记点</button>
            <button id="rec-export-btn" class="btn" disabled>💾 导出 JSON</button>
          </div>
          <div id="rec-status" class="rec-status muted">未开始</div>
          <div id="rec-stats" class="rec-stats"></div>
        </div>

        <div class="panel">
          <div class="panel-title">▶ 回放</div>
          <label class="btn btn-upload">
            📂 加载录制文件 (.json)
            <input id="playback-file" type="file" accept=".json,application/json" hidden />
          </label>
          <div id="playback-info" class="playback-info muted"></div>
          <div id="playback-controls" class="playback-controls" style="display:none;margin-top:10px">
            <div class="row-group">
              <button id="playback-play" class="btn btn-primary">▶ 播放</button>
              <button id="playback-pause" class="btn">⏸ 暂停</button>
              <button id="playback-stop" class="btn">⏹ 停止</button>
            </div>
            <div class="field" style="margin-top:8px">
              <div class="playback-progress-row">
                <span id="playback-cur" class="muted">00:00</span>
                <input id="playback-seek" type="range" min="0" max="1000" value="0" class="playback-range" />
                <span id="playback-total" class="muted">00:00</span>
              </div>
            </div>
            <div class="field" style="margin-top:8px">
              <label>速度</label>
              <select id="playback-speed" class="input">
                <option value="0.25">0.25×</option>
                <option value="0.5">0.5×</option>
                <option value="1" selected>1×</option>
                <option value="2">2×</option>
                <option value="4">4×</option>
                <option value="8">8×</option>
              </select>
            </div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-title">👥 在线用户 <span id="user-count" class="badge">0</span></div>
          <div id="user-list" class="user-list"></div>
        </div>

        <div id="highlight-info" class="highlight-info" style="display:none"></div>
      </aside>

      <main class="main">
        <div id="renderer-container" class="renderer-container"></div>
        <div class="status-bar">
          <span id="status-connected" class="status-item bad">○ 未连接</span>
          <span id="status-latency" class="status-item"></span>
          <span id="status-room" class="status-item" style="display:none"></span>
          <span id="status-users" class="status-item" style="display:none"></span>
          <span class="status-spacer"></span>
          <span id="status-fps" class="status-item ok">FPS: --</span>
          <span id="status-mode" class="status-item muted">渲染: 自动</span>
          <span id="status-atoms" class="status-item">⚛ 0 / 🔗 0</span>
          <span class="status-item muted">WebAssembly 加速</span>
        </div>
      </main>
    </div>
  `;
    const container = $('renderer-container');
    let perfAtomCount = 0, perfBondCount = 0;
    renderer = new MoleculeRenderer(container, {
        onTransformChange: (transform) => {
            if (playback?.isPlaying())
                return;
            recorder.recordTransform(transform, collab.getUserId() || 'local');
            if (collab.getRoomId())
                collab.sendTransform(transform);
        },
        onAtomPick: (atomId, multi) => {
            if (!renderer)
                return;
            const ids = renderer.getHighlightedAtoms();
            updateHighlightInfo(ids);
            recorder.recordHighlight(ids, collab.getUserId() || 'local');
            if (collab.getRoomId())
                collab.sendHighlight(ids);
        },
        onHighlightChange: (atomIds) => {
            if (playback?.isPlaying())
                return;
            updateHighlightInfo(atomIds);
        },
        onMoleculeLoaded: (mol) => {
            perfAtomCount = mol.atoms.length;
            perfBondCount = mol.bonds.length;
            currentMolecule = mol;
            updateMoleculeInfo(mol);
            updatePerfStatus(0, renderer?.getActiveRenderMode() || 'auto', perfAtomCount, perfBondCount);
        },
        onRenderModeChange: (mode) => {
            updatePerfStatus(0, mode, perfAtomCount, perfBondCount);
            const sel = document.getElementById('render-mode-select');
            if (sel && !sel.dataset.userSet)
                sel.value = mode;
        },
        onFpsUpdate: (fps) => {
            updatePerfStatus(fps, renderer?.getActiveRenderMode() || 'auto', perfAtomCount, perfBondCount);
        },
    });
    $('join-btn').addEventListener('click', joinOrCreateRoom);
    $('room-input').addEventListener('keydown', e => { if (e.key === 'Enter')
        joinOrCreateRoom(); });
    $('name-input').addEventListener('keydown', e => { if (e.key === 'Enter')
        joinOrCreateRoom(); });
    $('file-input').addEventListener('change', (e) => {
        const f = e.target.files?.[0];
        if (f)
            handleFileUpload(f);
        e.target.value = '';
    });
    document.querySelectorAll('.sample-btn').forEach(btn => {
        btn.addEventListener('click', () => loadSample(btn.dataset.sample));
    });
    $('reset-view-btn').addEventListener('click', () => {
        renderer?.resetTransform();
        if (!playback?.isPlaying() && collab.getRoomId())
            collab.sendTransform(renderer.getTransform());
    });
    $('fit-view-btn').addEventListener('click', () => renderer?.fitView());
    $('labels-toggle').addEventListener('change', (e) => {
        renderer?.setShowLabels(e.target.checked);
    });
    const renderModeSel = $('render-mode-select');
    renderModeSel.addEventListener('change', (e) => {
        const val = e.target.value;
        e.target.dataset.userSet = '1';
        renderer?.setRenderMode(val);
    });
    $('dpr-toggle').addEventListener('change', (e) => {
        renderer?.setPerformanceOptions({ dynamicPixelRatio: e.target.checked });
    });
    let recTimerId = null;
    const recStartBtn = $('rec-start-btn'), recPauseBtn = $('rec-pause-btn'), recStopBtn = $('rec-stop-btn'), recMarkerBtn = $('rec-marker-btn'), recExportBtn = $('rec-export-btn'), recStatusEl = $('rec-status'), recStatsEl = $('rec-stats');
    function fmtMs(ms) {
        const s = Math.floor(ms / 1000);
        const m = Math.floor(s / 60);
        return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    }
    function refreshRecStats() {
        const s = recorder.getSession();
        if (!s) {
            recStatsEl.textContent = '';
            return;
        }
        recStatsEl.textContent = `⏱ ${fmtMs(s.durationMs)} · ⚙ ${s.meta.transformCount} · ✦ ${s.meta.highlightCount}`;
    }
    recStartBtn.addEventListener('click', () => {
        if (!renderer)
            return;
        recorder.start({
            roomId: collab.getRoomId() || undefined,
            initialTransform: renderer.getTransform(),
            initialHighlights: renderer.getHighlightedAtoms(),
            initialMolecule: renderer.getCurrentMolecule() || undefined,
        });
        recStartBtn.style.display = 'none';
        recPauseBtn.style.display = '';
        recStopBtn.style.display = '';
        recMarkerBtn.disabled = false;
        recExportBtn.disabled = true;
        recStatusEl.textContent = '🔴 正在录制...';
        recStatusEl.className = 'rec-status rec-active';
        recTimerId = window.setInterval(() => {
            const s = recorder.getSession();
            if (s) {
                refreshRecStats();
            }
        }, 500);
    });
    recPauseBtn.addEventListener('click', () => {
        if (recorder.isPaused) {
            recorder.resume();
            recPauseBtn.textContent = '⏸ 暂停';
            recStatusEl.textContent = '🔴 正在录制...';
        }
        else {
            recorder.pause();
            recPauseBtn.textContent = '▶ 继续';
            recStatusEl.textContent = '⏸ 已暂停';
        }
    });
    recStopBtn.addEventListener('click', () => {
        if (recTimerId != null) {
            clearInterval(recTimerId);
            recTimerId = null;
        }
        const snap = recorder.finish();
        lastRecordingSnapshot = snap;
        recStartBtn.style.display = '';
        recPauseBtn.style.display = 'none';
        recStopBtn.style.display = 'none';
        recPauseBtn.textContent = '⏸ 暂停';
        recMarkerBtn.disabled = true;
        recExportBtn.disabled = !snap;
        recStatusEl.className = 'rec-status muted';
        if (snap) {
            recStatusEl.textContent = `✓ 录制完成 (${snap.entries.length} 事件，${fmtMs(snap.durationMs)})`;
            refreshRecStats();
        }
        else {
            recStatusEl.textContent = '未开始';
            recStatsEl.textContent = '';
        }
    });
    recMarkerBtn.addEventListener('click', () => {
        const label = prompt('标记点说明：', '关键点');
        if (label != null)
            recorder.recordMarker(label || '(无说明)');
    });
    recExportBtn.addEventListener('click', () => {
        if (lastRecordingSnapshot) {
            recorder.downloadAsFile(undefined, lastRecordingSnapshot);
            showToast('录制文件已导出', 'success');
        }
    });
    const playbackFile = $('playback-file');
    const playbackInfo = $('playback-info');
    const playbackControls = $('playback-controls');
    const playbackPlay = $('playback-play');
    const playbackPause = $('playback-pause');
    const playbackStop = $('playback-stop');
    const playbackSeek = $('playback-seek');
    const playbackCur = $('playback-cur');
    const playbackTotal = $('playback-total');
    const playbackSpeed = $('playback-speed');
    playbackFile.addEventListener('change', async (e) => {
        const f = e.target.files?.[0];
        if (!f)
            return;
        try {
            const session = await SessionPlayback.fromFile(f);
            if (playback)
                playback.dispose();
            const mol = session.molecules[session.initialState.molecule?.name ? Object.keys(session.molecules)[0] : Object.keys(session.molecules)[0]];
            playbackInfo.innerHTML = `
        <div style="line-height:1.6">
          <div><b>${escapeHtml(session.sessionId)}</b></div>
          <div>📅 ${new Date(session.createdAt).toLocaleString()}</div>
          <div>⏱ ${fmtMs(session.durationMs)} · 📝 ${session.entries.length} 事件</div>
          <div>👥 ${session.meta.userCount} 用户 · ⚛ ${session.meta.atomCount ?? 0} 原子</div>
        </div>`;
            playbackControls.style.display = '';
            playbackTotal.textContent = fmtMs(session.durationMs);
            playbackSeek.max = String(Math.max(1, Math.floor(session.durationMs)));
            playbackSeek.value = '0';
            playbackCur.textContent = '00:00';
            if (mol && renderer) {
                renderer.setTransform(session.initialState.transform);
                renderer.loadMolecule(mol);
            }
            else if (session.initialState.transform && renderer) {
                renderer.setTransform(session.initialState.transform);
            }
            if (session.initialState.highlightedAtoms && renderer) {
                renderer.setHighlightedAtoms(session.initialState.highlightedAtoms);
            }
            playback = new SessionPlayback(session, {
                onTransform: (t) => renderer?.setTransform(t),
                onHighlight: (ids) => { renderer?.setHighlightedAtoms(ids); updateHighlightInfo(ids); },
                onMolecule: (m) => { renderer?.loadMolecule(m); currentMolecule = m; updateMoleculeInfo(m); },
                onUserEvent: (type, user) => {
                    if (type === 'joined')
                        showToast(`[回放] ${user.name ?? user.id} 加入`, 'info');
                    else
                        showToast(`[回放] ${user.name ?? user.id} 离开`, 'info');
                },
                onTick: (cur, total, pct) => {
                    playbackCur.textContent = fmtMs(cur);
                    playbackSeek.value = String(Math.floor(cur));
                },
                onComplete: () => { showToast('回放完成', 'success'); },
            });
            showToast('录制文件加载成功', 'success');
        }
        catch (err) {
            showToast('加载录制文件失败: ' + (err.message || err), 'error');
        }
        finally {
            e.target.value = '';
        }
    });
    playbackPlay.addEventListener('click', () => playback?.play());
    playbackPause.addEventListener('click', () => playback?.pause());
    playbackStop.addEventListener('click', () => {
        playback?.stop();
        playbackSeek.value = '0';
        playbackCur.textContent = '00:00';
    });
    playbackSeek.addEventListener('input', (e) => {
        const v = parseInt(e.target.value, 10);
        if (playback)
            playback.seek(v);
    });
    playbackSpeed.addEventListener('change', (e) => {
        const v = parseFloat(e.target.value);
        if (playback)
            playback.setSpeed(v);
    });
    const savedName = localStorage.getItem('mol_username');
    if (savedName)
        $('name-input').value = savedName;
    $('name-input').addEventListener('change', e => {
        localStorage.setItem('mol_username', e.target.value);
    });
    const connected = await initCollab();
    if (connected) {
        const params = new URLSearchParams(location.search);
        const roomFromUrl = params.get('room');
        const nameFromUrl = params.get('name');
        if (roomFromUrl) {
            $('room-input').value = roomFromUrl;
            if (nameFromUrl)
                $('name-input').value = nameFromUrl;
            if (localStorage.getItem('mol_username') || nameFromUrl) {
                joinOrCreateRoom();
            }
        }
    }
}
document.addEventListener('DOMContentLoaded', init);
//# sourceMappingURL=main.js.map